// Spectrum + waterfall drawing.
// All coordinates are in CSS pixels; setupCanvas() applies a DPR transform.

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

function magnitudeColor(t) {
  // viridis-ish
  t = Math.max(0, Math.min(1, t));
  const r = Math.round(255 * Math.min(1, Math.max(0, 1.5 * t - 0.3)));
  const g = Math.round(255 * Math.min(1, Math.max(0, 1.6 * t - 0.1)));
  const b = Math.round(255 * Math.min(1, Math.max(0, 1.0 - 1.2 * Math.abs(t - 0.5))));
  return [r, g, b];
}

export function drawSpectrum(canvas, dbSpectrum, sampleRate, opts = {}) {
  const { ctx, w, h } = setupCanvas(canvas);
  const fmax = sampleRate / 2;
  ctx.fillStyle = "#0a0d12";
  ctx.fillRect(0, 0, w, h);

  // grid
  ctx.strokeStyle = "#1f262f";
  ctx.lineWidth = 1;
  ctx.font = "10px ui-monospace, monospace";
  ctx.fillStyle = "#5b6571";
  for (const f of [100, 200, 500, 1000, 2000, 5000, 10000, 20000]) {
    if (f > fmax) continue;
    const x = freqToX(f, fmax, w);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
    ctx.fillText(f >= 1000 ? f / 1000 + "k" : String(f), x + 2, h - 2);
  }
  for (let db = DB_MIN; db <= DB_MAX; db += 20) {
    const y = h - ((db - DB_MIN) / (DB_MAX - DB_MIN)) * h;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
    ctx.fillText(db + " dB", 4, y - 2);
  }

  // overlay (e.g. template's whitened spectrum) — drawn first, faintly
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

  // peaks
  if (opts.peaks) {
    ctx.fillStyle = "#a371f7";
    ctx.font = "11px ui-monospace, monospace";
    for (const p of opts.peaks) {
      const x = freqToX(p.freq, fmax, w);
      // Place label at top region; we don't know absolute dB of peak, so anchor visually.
      const y = 14;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.strokeStyle = "rgba(163,113,247,0.35)";
      ctx.stroke();
      ctx.fillText(p.freq >= 1000 ? (p.freq / 1000).toFixed(2) + "k" : Math.round(p.freq) + "", x + 3, y);
    }
  }

  // template peak markers (different style)
  if (opts.templatePeaks) {
    ctx.fillStyle = "#3fb950";
    ctx.font = "10px ui-monospace, monospace";
    for (const p of opts.templatePeaks) {
      const x = freqToX(p.freq, fmax, w);
      ctx.fillRect(x - 1, 0, 2, 6);
      ctx.fillText("▼", x - 4, 16);
    }
  }
}

// Waterfall using putImageData for the new column.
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
    // Visible context: keep no transform — we draw the device-pixel buf 1:1.
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.w = w; this.h = h; this.dpr = dpr;
    this.bw = this.canvas.width;
    this.bh = this.canvas.height;

    // Buf at device resolution so the waterfall is crisp on hi-DPI.
    this.buf.width = this.bw;
    this.buf.height = this.bh;
    this.bctx = this.buf.getContext("2d");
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

    // Shift left by `step` device pixels (so the waterfall scrolls at a
    // perceptually steady rate independent of DPR).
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
        const t = Math.max(0, Math.min(1, (db - DB_MIN) / (DB_MAX - DB_MIN)));
        const c = magnitudeColor(t);
        r = c[0]; g = c[1]; b = c[2];
      }
      for (let s = 0; s < step; s++) {
        const o = (y * step + s) * 4;
        data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = 255;
      }
    }
    this.bctx.putImageData(col, bw - step, 0);

    // 1:1 blit to visible canvas
    this.ctx.drawImage(this.buf, 0, 0);

    // overlay labels in CSS pixels (re-apply transform briefly)
    this.ctx.save();
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.ctx.font = "10px ui-monospace, monospace";
    this.ctx.fillStyle = "rgba(91,101,113,0.9)";
    for (const f of [100, 500, 1000, 5000, 10000]) {
      if (f > fmax) continue;
      const t = (Math.log10(f) - Math.log10(FMIN)) / (Math.log10(fmax) - Math.log10(FMIN));
      const y = Math.round((1 - t) * this.h);
      this.ctx.fillText(f >= 1000 ? f / 1000 + "k" : String(f), 2, y - 1);
    }
    this.ctx.restore();
  }
}
