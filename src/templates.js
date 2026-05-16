// Template store + feature extraction.
//
// A "feature pack" extracted from a captured linear magnitude spectrum
// (sqrt power) is sample-rate-independent:
//
//   peaks:    [{ freq, ampLin, dbProm }]  top-K resonance peaks
//   whitened: Float32Array(LOGN)          log10-mag resampled on a log-freq grid,
//                                          minus local rolling median, L2-normalized.
//                                          THIS is what the cosine match uses.
//
// Templates additionally carry { id, name, source, createdAt, version }.

export const FMIN = 80;
export const FMAX_HARD = 14000;     // soft upper limit; clipped to Nyquist if lower
export const LOGN = 256;
export const PEAK_K = 8;
export const WHITEN_RADIUS = 18;    // log-bin radius for rolling median (~½ octave at LOGN=256)
export const MIN_PEAK_PROM_DB = 7;  // peak must rise this much above local median
export const MIN_PEAK_SPACING_CENTS = 40;

const STORAGE_KEY = "brr.templates.v2";
const FORMAT_VERSION = 2;

export class TemplateStore {
  constructor() {
    this.userTemplates = this.loadUser();
  }

  loadUser() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      const out = [];
      for (const t of arr) {
        try {
          out.push(normalizeTemplate(t));
        } catch (e) {
          console.warn("Skipping invalid template:", e.message, t);
        }
      }
      return out;
    } catch (e) {
      console.warn("Template load failed:", e);
      return [];
    }
  }

  saveUser() {
    try {
      const serializable = this.userTemplates.map(serializeTemplate);
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        version: FORMAT_VERSION,
        templates: serializable,
      }));
      return { ok: true };
    } catch (e) {
      const msg = e && e.name === "QuotaExceededError"
        ? "Speicher voll. Exportiere &amp; lösche alte Templates."
        : "Speichern fehlgeschlagen: " + (e.message || e);
      return { ok: false, error: msg };
    }
  }

  all() { return this.userTemplates; }
  get count() { return this.userTemplates.length; }

  add(name, feature, extras = {}) {
    const id = "u-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
    const t = {
      id,
      name: String(name).slice(0, 80),
      source: "user",
      version: FORMAT_VERSION,
      createdAt: new Date().toISOString(),
      sampleRate: feature.sampleRate || 0,
      peaks: feature.peaks,
      whitened: feature.whitened,
      ...extras,
    };
    this.userTemplates.push(t);
    const save = this.saveUser();
    if (!save.ok) {
      this.userTemplates.pop();
      throw new Error(save.error);
    }
    return t;
  }

  remove(id) {
    const before = this.userTemplates.length;
    this.userTemplates = this.userTemplates.filter((t) => t.id !== id);
    if (this.userTemplates.length !== before) this.saveUser();
  }

  rename(id, name) {
    const t = this.userTemplates.find((x) => x.id === id);
    if (!t) return false;
    t.name = String(name).slice(0, 80);
    this.saveUser();
    return true;
  }

  clearUser() {
    this.userTemplates = [];
    this.saveUser();
  }

  exportJson() {
    return JSON.stringify(
      { version: FORMAT_VERSION, templates: this.userTemplates.map(serializeTemplate) },
      null,
      2
    );
  }

  // Returns { added, skipped, errors[] }
  importJson(text) {
    let parsed;
    try { parsed = JSON.parse(text); } catch (e) { throw new Error("Keine gültige JSON-Datei."); }
    const arr = Array.isArray(parsed) ? parsed : (parsed && parsed.templates) || [];
    if (!Array.isArray(arr)) throw new Error("JSON enthält keine Templates.");
    let added = 0, skipped = 0;
    const errors = [];
    for (const t of arr) {
      try {
        const n = normalizeTemplate(t);
        n.id = "u-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
        this.userTemplates.push(n);
        added++;
      } catch (e) {
        skipped++;
        errors.push(e.message);
      }
    }
    const save = this.saveUser();
    if (!save.ok) {
      // roll back the just-added ones
      this.userTemplates.length -= added;
      throw new Error(save.error);
    }
    return { added, skipped, errors };
  }
}

// -- (de)serialization --------------------------------------------------

function serializeTemplate(t) {
  return {
    id: t.id,
    name: t.name,
    source: "user",
    version: FORMAT_VERSION,
    createdAt: t.createdAt,
    sampleRate: t.sampleRate,
    peaks: t.peaks.map((p) => ({ freq: +p.freq, ampLin: +p.ampLin, dbProm: +p.dbProm })),
    whitened: Array.from(t.whitened),
  };
}

function normalizeTemplate(raw) {
  if (!raw || typeof raw !== "object") throw new Error("Eintrag ist kein Objekt.");
  const name = typeof raw.name === "string" ? raw.name.slice(0, 80) : "";
  if (!name) throw new Error("Name fehlt.");
  const peaksRaw = Array.isArray(raw.peaks) ? raw.peaks : [];
  const peaks = [];
  for (const p of peaksRaw) {
    const freq = Number(p && p.freq);
    const ampLin = Number(p && (p.ampLin ?? p.amp));
    const dbProm = Number((p && p.dbProm) ?? 0);
    if (!isFinite(freq) || freq < 10 || freq > 30000) continue;
    if (!isFinite(ampLin) || ampLin < 0) continue;
    peaks.push({ freq, ampLin, dbProm: isFinite(dbProm) ? dbProm : 0 });
  }
  if (peaks.length === 0) throw new Error("Keine gültigen Peaks.");

  const whitenedRaw = raw.whitened || raw.logSpec;
  if (!Array.isArray(whitenedRaw) && !ArrayBuffer.isView(whitenedRaw)) {
    throw new Error("'whitened' fehlt oder ungültig.");
  }
  if (whitenedRaw.length !== LOGN) throw new Error(`'whitened' muss Länge ${LOGN} haben (war ${whitenedRaw.length}).`);
  const whitened = new Float32Array(LOGN);
  let sumsq = 0;
  for (let i = 0; i < LOGN; i++) {
    const v = Number(whitenedRaw[i]);
    if (!isFinite(v)) throw new Error("'whitened' enthält ungültige Zahl.");
    whitened[i] = v;
    sumsq += v * v;
  }
  // Tolerate slight off-normalization, but reject zero vectors.
  if (sumsq < 1e-12) throw new Error("'whitened' ist Nullvektor.");

  return {
    id: typeof raw.id === "string" ? raw.id.slice(0, 64) : "",
    name,
    source: "user",
    version: FORMAT_VERSION,
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
    sampleRate: Number(raw.sampleRate) > 0 ? Number(raw.sampleRate) : 0,
    peaks,
    whitened,
  };
}

// -- feature extraction --------------------------------------------------

// Build the full feature pack from a linear magnitude spectrum (sqrt power).
export function extractFeature(mag, sampleRate) {
  const fmax = Math.min(FMAX_HARD, sampleRate / 2 * 0.95);
  const logMag = resampleLogMag(mag, sampleRate, fmax);
  const whitened = whitenAndNormalize(logMag);
  const peaks = pickPeaks(logMag, fmax);
  return { peaks, whitened, sampleRate, fmax };
}

// Resample 20*log10(mag) onto LOGN bins between FMIN and fmax.
// Returns Float32Array of dB values.
function resampleLogMag(mag, sampleRate, fmax) {
  const out = new Float32Array(LOGN);
  const binHz = (sampleRate / 2) / mag.length;
  const lmin = Math.log10(FMIN);
  const lmax = Math.log10(fmax);
  for (let i = 0; i < LOGN; i++) {
    const f = Math.pow(10, lmin + (i / (LOGN - 1)) * (lmax - lmin));
    const bin = f / binHz;
    const i0 = Math.floor(bin);
    const i1 = Math.min(mag.length - 1, i0 + 1);
    const frac = bin - i0;
    const v = (1 - frac) * (mag[Math.max(0, i0)] || 0) + frac * (mag[i1] || 0);
    out[i] = 20 * Math.log10(Math.max(v, 1e-9));
  }
  return out;
}

// Subtract a rolling median (envelope), then L2-normalize so cosine works directly.
function whitenAndNormalize(dbVec) {
  const n = dbVec.length;
  const out = new Float32Array(n);
  // Rolling median over WHITEN_RADIUS log-bins.
  const buf = [];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - WHITEN_RADIUS);
    const b = Math.min(n, i + WHITEN_RADIUS + 1);
    buf.length = 0;
    for (let j = a; j < b; j++) buf.push(dbVec[j]);
    buf.sort((x, y) => x - y);
    const med = buf[buf.length >> 1];
    out[i] = dbVec[i] - med;
  }
  // Clip negatives to zero so silence/below-floor adds nothing.
  let sumsq = 0;
  for (let i = 0; i < n; i++) {
    if (out[i] < 0) out[i] = 0;
    sumsq += out[i] * out[i];
  }
  const norm = Math.sqrt(sumsq) || 1;
  for (let i = 0; i < n; i++) out[i] /= norm;
  return out;
}

// Peak picking on the dB log-resampled spectrum.
// - Local rolling median = floor estimate.
// - Reject peaks with prominence below MIN_PEAK_PROM_DB.
// - Enforce minimum spacing MIN_PEAK_SPACING_CENTS.
function pickPeaks(logMagDb, fmax) {
  const n = logMagDb.length;
  // local median (cheap, same window size as whitener)
  const med = new Float32Array(n);
  const buf = [];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - WHITEN_RADIUS);
    const b = Math.min(n, i + WHITEN_RADIUS + 1);
    buf.length = 0;
    for (let j = a; j < b; j++) buf.push(logMagDb[j]);
    buf.sort((x, y) => x - y);
    med[i] = buf[buf.length >> 1];
  }
  // candidate peaks
  const cands = [];
  for (let i = 1; i < n - 1; i++) {
    const v = logMagDb[i];
    if (v <= logMagDb[i - 1] || v < logMagDb[i + 1]) continue;
    const prom = v - med[i];
    if (prom < MIN_PEAK_PROM_DB) continue;
    // Parabolic interpolation in log-bin space.
    const a = logMagDb[i - 1], b = logMagDb[i], c = logMagDb[i + 1];
    const denom = (a - 2 * b + c);
    const delta = denom !== 0 ? 0.5 * (a - c) / denom : 0;
    const fracBin = i + Math.max(-0.5, Math.min(0.5, delta));
    const freq = logBinToFreq(fracBin, n, fmax);
    cands.push({ freq, dbProm: prom, dbVal: v });
  }
  // Sort by prominence desc and pick top with min cents spacing.
  cands.sort((p, q) => q.dbProm - p.dbProm);
  const accepted = [];
  for (const c of cands) {
    let ok = true;
    for (const k of accepted) {
      const cents = 1200 * Math.abs(Math.log2(c.freq / k.freq));
      if (cents < MIN_PEAK_SPACING_CENTS) { ok = false; break; }
    }
    if (ok) accepted.push(c);
    if (accepted.length >= PEAK_K) break;
  }
  // Amplitude as fraction of total accepted energy (lin), so it sums to ~1.
  // Convert from dB to linear for the energy sum.
  let sumLin = 0;
  for (const p of accepted) sumLin += Math.pow(10, p.dbVal / 20);
  for (const p of accepted) {
    p.ampLin = sumLin > 0 ? Math.pow(10, p.dbVal / 20) / sumLin : 0;
    delete p.dbVal;
  }
  accepted.sort((p, q) => p.freq - q.freq);
  return accepted;
}

function logBinToFreq(fracBin, n, fmax) {
  const lmin = Math.log10(FMIN);
  const lmax = Math.log10(fmax);
  const t = fracBin / (n - 1);
  return Math.pow(10, lmin + t * (lmax - lmin));
}
