// Template store: defaults + user-recorded entries persisted in localStorage.
//
// A template is sample-rate-agnostic:
//   { id, name, source: "default"|"user", createdAt,
//     peaks: [{ freq, amp }],            // top-K resonance peaks (linear, normalized)
//     logSpec: Float32Array of LOGN     // resampled magnitude on log-freq grid (FMIN..FMAX), normalized
//   }
// Captured spectra from the mic are converted to the same representation before matching.

export const FMIN = 80;
export const FMAX = 12000;
export const LOGN = 256;
export const PEAK_K = 8;

const STORAGE_KEY = "brr.templates.v1";

const DEFAULTS_RAW = [
  { name: "Kreis (Demo)",  peaksHz: [1240, 2480, 3720, 4960] },
  { name: "Quadrat (Demo)", peaksHz: [880, 2150, 3400, 4700] },
  { name: "Stern (Demo)",  peaksHz: [1100, 1850, 3100, 4500, 6200] },
  { name: "Dreieck (Demo)", peaksHz: [1530, 2900, 5100] },
];

export class TemplateStore {
  constructor() {
    this.defaults = DEFAULTS_RAW.map((d, i) => makeSyntheticTemplate(`def-${i}`, d.name, d.peaksHz));
    this.userTemplates = this.loadUser();
  }

  loadUser() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return arr.map(t => ({ ...t, logSpec: Float32Array.from(t.logSpec) }));
    } catch (e) {
      console.warn("template load failed", e);
      return [];
    }
  }

  saveUser() {
    const serializable = this.userTemplates.map(t => ({ ...t, logSpec: Array.from(t.logSpec) }));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(serializable));
  }

  all() { return [...this.defaults, ...this.userTemplates]; }

  add(name, captured) {
    const t = templateFromCapture(`u-${Date.now()}`, name, captured);
    this.userTemplates.push(t);
    this.saveUser();
    return t;
  }

  remove(id) {
    this.userTemplates = this.userTemplates.filter(t => t.id !== id);
    this.saveUser();
  }

  clearUser() {
    this.userTemplates = [];
    this.saveUser();
  }

  exportJson() {
    return JSON.stringify(this.userTemplates.map(t => ({ ...t, logSpec: Array.from(t.logSpec) })), null, 2);
  }

  importJson(text) {
    const arr = JSON.parse(text);
    if (!Array.isArray(arr)) throw new Error("Invalid template JSON");
    for (const t of arr) {
      if (!t.name || !t.peaks || !t.logSpec) continue;
      this.userTemplates.push({ ...t, source: "user", logSpec: Float32Array.from(t.logSpec) });
    }
    this.saveUser();
  }
}

// -- conversions ----------------------------------------------------------

// Linear magnitude (FFT bins, length N at given sampleRate) -> log-freq grid.
// Output is L2-normalized so cosine similarity works directly.
export function magToLogSpec(mag, sampleRate) {
  const out = new Float32Array(LOGN);
  const binHz = (sampleRate / 2) / mag.length;
  const lmin = Math.log10(FMIN);
  const lmax = Math.log10(FMAX);
  for (let i = 0; i < LOGN; i++) {
    const f = Math.pow(10, lmin + (i / (LOGN - 1)) * (lmax - lmin));
    const bin = f / binHz;
    const i0 = Math.floor(bin);
    const i1 = Math.min(mag.length - 1, i0 + 1);
    const frac = bin - i0;
    const v = (1 - frac) * (mag[i0] || 0) + frac * (mag[i1] || 0);
    out[i] = v;
  }
  return l2norm(out);
}

function l2norm(a) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * a[i];
  const n = Math.sqrt(s) || 1;
  for (let i = 0; i < a.length; i++) a[i] /= n;
  return a;
}

// Pick top-K local maxima in linear magnitude.
export function pickPeaks(mag, sampleRate, k = PEAK_K) {
  const binHz = (sampleRate / 2) / mag.length;
  const minBin = Math.max(2, Math.ceil(FMIN / binHz));
  const maxBin = Math.min(mag.length - 2, Math.floor(FMAX / binHz));

  // crude noise floor: median of magnitudes in band
  const band = mag.slice(minBin, maxBin);
  const sorted = [...band].sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.5)] || 0;
  const floorBoost = 1.8;

  const candidates = [];
  for (let i = minBin; i <= maxBin; i++) {
    const v = mag[i];
    if (v < floor * floorBoost) continue;
    if (v <= mag[i - 1] || v <= mag[i + 1]) continue;
    // parabolic interpolation for sub-bin accuracy
    const a = mag[i - 1], b = mag[i], c = mag[i + 1];
    const denom = (a - 2 * b + c);
    const delta = denom !== 0 ? 0.5 * (a - c) / denom : 0;
    const peakBin = i + Math.max(-0.5, Math.min(0.5, delta));
    candidates.push({ freq: peakBin * binHz, amp: v });
  }
  candidates.sort((p, q) => q.amp - p.amp);
  const top = candidates.slice(0, k);
  const maxAmp = top.length ? top[0].amp : 1;
  for (const p of top) p.amp = p.amp / maxAmp; // normalize 0..1
  // return sorted by frequency for nicer display/matching
  top.sort((p, q) => p.freq - q.freq);
  return top;
}

// Build a synthetic linear-magnitude spectrum from peak frequencies (gaussians).
// Used to seed the default templates.
function synthMag(peaksHz, sampleRate = 48000, fftBins = 4096) {
  const N = fftBins / 2;
  const binHz = (sampleRate / 2) / N;
  const mag = new Float32Array(N);
  for (let i = 1; i < N; i++) {
    const f = i * binHz;
    let v = 0;
    for (const pf of peaksHz) {
      const sigma = Math.max(15, pf * 0.012);
      const d = (f - pf) / sigma;
      v += Math.exp(-0.5 * d * d);
    }
    // small pink-ish noise floor
    mag[i] = v + 0.005 * (300 / (f + 300));
  }
  return { mag, sampleRate };
}

function templateFromCapture(id, name, captured) {
  const { mag, sampleRate } = captured;
  return {
    id,
    name,
    source: "user",
    createdAt: new Date().toISOString(),
    sampleRate,
    peaks: pickPeaks(mag, sampleRate),
    logSpec: magToLogSpec(mag, sampleRate),
  };
}

function makeSyntheticTemplate(id, name, peaksHz) {
  const { mag, sampleRate } = synthMag(peaksHz);
  return {
    id,
    name,
    source: "default",
    createdAt: null,
    sampleRate,
    peaks: pickPeaks(mag, sampleRate),
    logSpec: magToLogSpec(mag, sampleRate),
  };
}
