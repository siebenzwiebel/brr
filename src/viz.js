// Spectrum, waterfall, flux-meter drawing.
// All drawing coords are CSS pixels; setupCanvas() applies a DPR transform.

const FMIN = 50;
const DB_MIN = -100;
const DB_MAX = -10;

export function setupCanvas(canvas) {
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  const sz = canvas._sz;
  if (!sz || sz.w !== w || sz.h !== h || sz.dpr !== dpr) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas._sz = { w, h, dpr };
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h, dpr };
}

function freqToX(freq, fmax, width) {
  const lmin = Math.log10(FMIN);
  const lmax = Math.log10(fmax);
  const lf = Math.log10(Math.max(freq, FMIN));
  return ((lf - lmin) / (lmax - lmin)) * width;
}

// Approximate Matplotlib "viridis": dark purple -> teal -> green -> yellow.
// Hand-picked 6 anchors, linearly interpolated.
const VIRIDIS = [
  [68, 1, 84],
  [59, 82, 139],
  [33, 144, 141],
  [93, 201, 99],
  [253, 231, 37],
];
function magnitudeColor(t) {
  t = Math.max(0, Math.min(1, t));
  const idx = t * (VIRIDIS.length - 1);
  const i0 = Math.floor(idx);
  const i1 = Math.min(VIRIDIS.length - 1, i0 + 1);
  const f = idx - i0;
  const c0 = VIRIDIS[i0], c1 = VIRIDIS[i1];
  return [
    Math.round(c0[0] + f * (c1[0] - c0[0])),
    Math.round(c0[1] + f * (c1[1] - c0[1])),
    Math.round(c0[2] + f * (c1[2] - c0[2])),
  ];
}

export function drawSpectrum(canvas, dbSpectrum, sampleRate, opts = {}) {
  const { ctx, w, h } = setupCanvas(canvas);
  const fmax = sampleRate / 2;
  ctx.fillStyle = "#0a0d12";
  ctx.fillRect(0, 0, w, h);

  // grid (slightly higher contrast than before, plus a stronger 1k line)
  ctx.lineWidth = 1;
  ctx.font = "10px ui-monospace, monospace";
  for (const f of [100, 200, 500, 1000, 2000, 5000, 10000, 20000]) {
    if (f > fmax) continue;
    const x = freqToX(f, fmax, w);
    ctx.strokeStyle = f === 1000 ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.06)";
    ctx.beginPath();
    ctx.moveTo(x, 0); ctx.lineTo(x, h);
    ctx.stroke();
    ctx.fillStyle = "rgba(230,237,243,0.5)";
    ctx.fillText(f >= 1000 ? f / 1000 + "k" : String(f), x + 2, h - 2);
  }
  ctx.strokeStyle = "rgba(255,255,255,0.06)";
  for (let db = DB_MIN; db <= DB_MAX; db += 20) {
    const y = h - ((db - DB_MIN) / (DB_MAX - DB_MIN)) * h;
    ctx.beginPath();
    ctx.moveTo(0, y); ctx.lineTo(w, y);
    ctx.stroke();
    // skip the bottom-most label — overlaps the freq labels at h-2
    if (db === DB_MIN) continue;
    ctx.fillStyle = "rgba(230,237,243,0.45)";
    ctx.fillText(db + " dB", 4, y - 2);
  }

  // overlay
  if (opts.overlayDb) {
    const ov = opts.overlayDb;
    const binHz = fmax / ov.length;
    ctx.strokeStyle = opts.overlayColor || "rgba(255,255,255,0.25)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    let started = false;
    for (let i = 1; i < ov.length; i++) {
      const f = i * binHz;
      if (f < FMIN) continue;
      const x = freqToX(f, fmax, w);
      const db = ov[i];
      const y = h - ((db - DB_MIN) / (DB_MAX - DB_MIN)) * h;
      if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // main spectrum
  if (dbSpectrum && dbSpectrum.length) {
    const binHz = fmax / dbSpectrum.length;
    ctx.strokeStyle = opts.color || "#58a6ff";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    let started = false;
    for (let i = 1; i < dbSpectrum.length; i++) {
      const f = i * binHz;
      if (f < FMIN) continue;
      const x = freqToX(f, fmax, w);
      const db = dbSpectrum[i];
      const y = h - ((db - DB_MIN) / (DB_MAX - DB_MIN)) * h;
      if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // captured peaks
  if (opts.peaks) {
    ctx.font = "11px ui-monospace, monospace";
    for (const p of opts.peaks) {
      const x = freqToX(p.freq, fmax, w);
      ctx.strokeStyle = "rgba(163,113,247,0.40)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, 0); ctx.lineTo(x, h);
      ctx.stroke();
      ctx.fillStyle = "rgba(230,237,243,0.95)";
      ctx.fillText(p.freq >= 1000 ? (p.freq / 1000).toFixed(2) + "k" : Math.round(p.freq) + "", x + 3, 14);
    }
  }

  // template peak markers (top tick)
  if (opts.templatePeaks) {
    ctx.fillStyle = "#3fb950";
    ctx.font = "10px ui-monospace, monospace";
    for (const p of opts.templatePeaks) {
      const x = freqToX(p.freq, fmax, w);
      ctx.fillRect(x - 1, 0, 2, 6);
      ctx.fillText("▼", x - 4, 17);
    }
  }
}

export class Waterfall {
  constructor(canvas) {
    this.canvas = canvas;
    this.buf = document.createElement("canvas");
    this.resize();
  }
  resize() {
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx = this.canvas.getContext("2d");
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.w = w; this.h = h; this.dpr = dpr;
    this.bw = this.canvas.width;
    this.bh = this.canvas.height;

    this.buf.width = this.bw;
    this.buf.height = this.bh;
    this.bctx = this.buf.getContext("2d", { willReadFrequently: true });
    this.bctx.fillStyle = "#0a0d12";
    this.bctx.fillRect(0, 0, this.bw, this.bh);

    this.cachedBinIdx = null;
    this.cachedFmax = 0;
    this.cachedLen = 0;
  }
  ensureCache(bh, fmax, specLen) {
    if (this.cachedBinIdx && this.cachedFmax === fmax && this.cachedLen === specLen) return;
    const lmin = Math.log10(FMIN);
    const lmax = Math.log10(fmax);
    const binHz = fmax / specLen;
    const idx = new Int32Array(bh);
    for (let y = 0; y < bh; y++) {
      const t = 1 - y / bh;
      const freq = Math.pow(10, lmin + t * (lmax - lmin));
      const i = Math.round(freq / binHz);
      idx[y] = (i > 0 && i < specLen) ? i : -1;
    }
    this.cachedBinIdx = idx;
    this.cachedFmax = fmax;
    this.cachedLen = specLen;
  }
  push(dbSpectrum, sampleRate) {
    if (!dbSpectrum) return;
    const bw = this.bw, bh = this.bh;
    const fmax = sampleRate / 2;
    this.ensureCache(bh, fmax, dbSpectrum.length);

    const step = Math.max(1, Math.round(this.dpr));
    const srcW = bw - step;
    if (srcW > 0) {
      const img = this.bctx.getImageData(step, 0, srcW, bh);
      this.bctx.putImageData(img, 0, 0);
    }

    const col = this.bctx.createImageData(step, bh);
    const data = col.data;
    const idx = this.cachedBinIdx;
    for (let y = 0; y < bh; y++) {
      const i = idx[y];
      let r = 10, g = 13, b = 18;
      if (i >= 0) {
        const db = dbSpectrum[i];
        if (db > DB_MIN) {
          const t = Math.max(0, Math.min(1, (db - DB_MIN) / (DB_MAX - DB_MIN)));
          const c = magnitudeColor(t);
          r = c[0]; g = c[1]; b = c[2];
        }
      }
      for (let s = 0; s < step; s++) {
        const o = (y * step + s) * 4;
        data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = 255;
      }
    }
    this.bctx.putImageData(col, bw - step, 0);

    this.ctx.drawImage(this.buf, 0, 0);

    this.ctx.save();
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.ctx.font = "10px ui-monospace, monospace";
    this.ctx.fillStyle = "rgba(230,237,243,0.6)";
    for (const f of [100, 500, 1000, 5000, 10000]) {
      if (f > fmax) continue;
      const t = (Math.log10(f) - Math.log10(FMIN)) / (Math.log10(fmax) - Math.log10(FMIN));
      const y = Math.round((1 - t) * this.h);
      this.ctx.fillText(f >= 1000 ? f / 1000 + "k" : String(f), 2, y - 1);
    }
    this.ctx.restore();
  }
}

// Tiny flux meter: shows current flux as a bar, baseline as a marker, and the
// score threshold as a vertical line. score is a multiplier of std above mean.
export function drawFluxMeter(canvas, state) {
  const { ctx, w, h } = setupCanvas(canvas);
  ctx.fillStyle = "#0a0d12";
  ctx.fillRect(0, 0, w, h);

  if (!state || !state.running) {
    ctx.fillStyle = "rgba(230,237,243,0.4)";
    ctx.font = "11px ui-monospace, monospace";
    ctx.fillText("Mic aus", 8, h / 2 + 4);
    return;
  }

  const { flux, baseline, std, threshold, calibrating } = state;

  // The x-axis range: from 0 to mean + (threshold+2)*std, so the threshold sits
  // toward the right and bursts have room to extend beyond.
  const xMax = Math.max(baseline + (threshold + 2) * std, baseline * 4, 1e-3);
  const fx = Math.min(w - 2, Math.max(2, (flux / xMax) * w));
  const bx = Math.min(w - 2, Math.max(2, (baseline / xMax) * w));
  const tx = Math.min(w - 2, Math.max(2, ((baseline + threshold * std) / xMax) * w));

  // bar background
  ctx.fillStyle = "rgba(255,255,255,0.05)";
  ctx.fillRect(0, h / 2 - 6, w, 12);

  // fill up to current flux
  const fillColor = calibrating
    ? "rgba(210, 153, 34, 0.85)"
    : flux > baseline + threshold * std
      ? "rgba(248, 81, 73, 0.9)"
      : "rgba(88, 166, 255, 0.7)";
  ctx.fillStyle = fillColor;
  ctx.fillRect(0, h / 2 - 6, fx, 12);

  // baseline tick
  ctx.fillStyle = "rgba(230,237,243,0.7)";
  ctx.fillRect(bx, h / 2 - 9, 1, 18);

  // threshold line
  ctx.strokeStyle = "rgba(248, 81, 73, 0.9)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(tx, h / 2 - 10);
  ctx.lineTo(tx, h / 2 + 10);
  ctx.stroke();

  // labels
  ctx.fillStyle = "rgba(230,237,243,0.7)";
  ctx.font = "10px ui-monospace, monospace";
  const label = calibrating
    ? "Kalibrierung läuft …"
    : `Flux ${flux.toFixed(3)} · Baseline ${baseline.toFixed(3)} · ±${std.toFixed(3)} · Schwelle ${threshold.toFixed(1)}σ`;
  ctx.fillText(label, 8, h - 4);
}
