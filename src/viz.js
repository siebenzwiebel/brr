// Visualization helpers: spectrum plot + scrolling spectrogram.
// Frequency axis is log-scaled between FMIN and the Nyquist.

const FMIN = 50;
const DB_MIN = -100;
const DB_MAX = -10;

function freqToX(freq, fmax, width) {
  const lmin = Math.log10(FMIN);
  const lmax = Math.log10(fmax);
  const lf = Math.log10(Math.max(freq, FMIN));
  return ((lf - lmin) / (lmax - lmin)) * width;
}

function xToFreq(x, fmax, width) {
  const lmin = Math.log10(FMIN);
  const lmax = Math.log10(fmax);
  return Math.pow(10, lmin + (x / width) * (lmax - lmin));
}

function magnitudeColor(dbNorm) {
  // dbNorm in [0,1] -> viridis-ish gradient
  const t = Math.max(0, Math.min(1, dbNorm));
  const r = Math.round(255 * Math.min(1, Math.max(0, 1.5 * t - 0.3)));
  const g = Math.round(255 * Math.min(1, Math.max(0, 1.6 * t - 0.1)));
  const b = Math.round(255 * Math.min(1, Math.max(0, 1.0 - 1.2 * Math.abs(t - 0.5))));
  return `rgb(${r},${g},${b})`;
}

export function drawSpectrum(canvas, dbSpectrum, sampleRate, opts = {}) {
  const ctx = canvas.getContext("2d");
  const w = canvas.width, h = canvas.height;
  const fmax = sampleRate / 2;
  ctx.fillStyle = "#0a0d12";
  ctx.fillRect(0, 0, w, h);

  // Grid: vertical at decade multiples, horizontal at every 20 dB
  ctx.strokeStyle = "#1f262f";
  ctx.lineWidth = 1;
  ctx.font = "10px ui-monospace, monospace";
  ctx.fillStyle = "#5b6571";
  const labelFreqs = [100, 200, 500, 1000, 2000, 5000, 10000, 20000];
  for (const f of labelFreqs) {
    if (f > fmax) continue;
    const x = freqToX(f, fmax, w);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
    const label = f >= 1000 ? (f / 1000) + "k" : String(f);
    ctx.fillText(label, x + 2, h - 2);
  }
  for (let db = DB_MIN; db <= DB_MAX; db += 20) {
    const y = h - ((db - DB_MIN) / (DB_MAX - DB_MIN)) * h;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
    ctx.fillText(db + " dB", 4, y - 2);
  }

  // Draw spectrum line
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
      if (!started) { ctx.moveTo(x, y); started = true; }
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Peaks
  if (opts.peaks) {
    ctx.fillStyle = "#a371f7";
    ctx.strokeStyle = "#a371f7";
    ctx.font = "11px ui-monospace, monospace";
    for (const p of opts.peaks) {
      const x = freqToX(p.freq, fmax, w);
      const y = h - ((p.db - DB_MIN) / (DB_MAX - DB_MIN)) * h;
      ctx.beginPath();
      ctx.arc(x, y, 3.5, 0, Math.PI * 2);
      ctx.fill();
      const label = p.freq >= 1000 ? (p.freq / 1000).toFixed(2) + "k" : Math.round(p.freq);
      ctx.fillText(label, x + 5, y - 4);
    }
  }
}

export class Waterfall {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    // off-screen buffer for scrolling
    this.buf = document.createElement("canvas");
    this.buf.width = canvas.width;
    this.buf.height = canvas.height;
    this.bctx = this.buf.getContext("2d");
    this.bctx.fillStyle = "#0a0d12";
    this.bctx.fillRect(0, 0, this.buf.width, this.buf.height);
  }

  push(dbSpectrum, sampleRate) {
    if (!dbSpectrum) return;
    const w = this.buf.width, h = this.buf.height;
    // shift left by 1px
    this.bctx.drawImage(this.buf, -1, 0);
    // clear last column
    this.bctx.fillStyle = "#0a0d12";
    this.bctx.fillRect(w - 1, 0, 1, h);
    const fmax = sampleRate / 2;
    const binHz = fmax / dbSpectrum.length;
    // For each pixel row on the right column compute corresponding freq (log-scaled, top=high)
    for (let y = 0; y < h; y++) {
      const freq = xToFreqRow(y, h, fmax);
      const i = Math.round(freq / binHz);
      if (i <= 0 || i >= dbSpectrum.length) continue;
      const db = dbSpectrum[i];
      const t = Math.max(0, Math.min(1, (db - DB_MIN) / (DB_MAX - DB_MIN)));
      this.bctx.fillStyle = magnitudeColor(t);
      this.bctx.fillRect(w - 1, y, 1, 1);
    }
    // blit to visible canvas
    this.ctx.drawImage(this.buf, 0, 0);

    // overlay grid labels on top (cheap, full repaint of small text)
    this.ctx.font = "10px ui-monospace, monospace";
    this.ctx.fillStyle = "rgba(91,101,113,0.9)";
    const labelFreqs = [100, 500, 1000, 5000, 10000];
    for (const f of labelFreqs) {
      if (f > fmax) continue;
      const y = freqToYRow(f, h, fmax);
      const label = f >= 1000 ? (f / 1000) + "k" : String(f);
      this.ctx.fillText(label, 2, y - 1);
    }
  }

  reset() {
    this.bctx.fillStyle = "#0a0d12";
    this.bctx.fillRect(0, 0, this.buf.width, this.buf.height);
    this.ctx.drawImage(this.buf, 0, 0);
  }
}

// Row->freq mapping: y=0 at top = high frequency, y=h at bottom = FMIN
function xToFreqRow(y, h, fmax) {
  const lmin = Math.log10(FMIN);
  const lmax = Math.log10(fmax);
  const t = 1 - y / h;
  return Math.pow(10, lmin + t * (lmax - lmin));
}
function freqToYRow(f, h, fmax) {
  const lmin = Math.log10(FMIN);
  const lmax = Math.log10(fmax);
  const t = (Math.log10(Math.max(f, FMIN)) - lmin) / (lmax - lmin);
  return Math.round((1 - t) * h);
}
