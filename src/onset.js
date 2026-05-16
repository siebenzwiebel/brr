// Percussive-onset detector.
//
// Pipeline:
//   - Compute spectral flux on sqrt(power) magnitudes (linear, robust to dB clipping).
//   - Maintain a Welford running mean/std on flux history.
//   - When flux > mean + threshold*std AND absolute energy > floor:
//       enter a "search window" of WIN_FRAMES frames.
//       During the window, keep the frame with the highest flux.
//   - At the end of the window, emit `onCapture({ mag, sampleRate, t })`.
//
// Reset clears everything including the cached low-bin index.

const HISTORY = 60;
const MIN_FRAMES = 12;
const WIN_FRAMES = 5;          // frames to search for the peak after a trigger
const REFRACTORY_MS = 320;

export class OnsetDetector {
  constructor() {
    this.prevMag = null;
    this.history = [];
    this.welN = 0; this.welMean = 0; this.welM2 = 0;
    this.lastHitT = 0;
    this.threshold = 3.5;
    this.minBin = 0;
    this.lastSampleRate = 0;
    this.lastLen = 0;

    // Search-window state
    this.searching = 0;
    this.bestFlux = 0;
    this.bestMag = null;
    this.bestSampleRate = 0;

    // Caller-supplied
    this.onCapture = null;
  }

  setSensitivity(v) { this.threshold = v; }

  reset() {
    this.prevMag = null;
    this.history = [];
    this.welN = 0; this.welMean = 0; this.welM2 = 0;
    this.lastHitT = 0;
    this.minBin = 0;
    this.lastSampleRate = 0;
    this.lastLen = 0;
    this.searching = 0;
    this.bestFlux = 0;
    this.bestMag = null;
  }

  // Process one frame of linear magnitude (sqrt power).
  // Returns { flux, score, capturing, energy }.
  process(mag, sampleRate) {
    if (!mag) return { flux: 0, score: 0, capturing: false, energy: 0 };
    const len = mag.length;

    // Re-derive min-bin if geometry changed.
    if (len !== this.lastLen || sampleRate !== this.lastSampleRate) {
      const binHz = (sampleRate / 2) / len;
      this.minBin = Math.max(1, Math.round(80 / binHz));
      this.lastLen = len;
      this.lastSampleRate = sampleRate;
      this.prevMag = null;
      this.bestMag = null;
      this.searching = 0;
      this.history = [];
      this.welN = 0; this.welMean = 0; this.welM2 = 0;
    }

    // Half-wave-rectified spectral flux on linear magnitude.
    // Energy = sum of squared magnitudes in band (acts as a silence gate).
    let flux = 0;
    let energy = 0;
    if (this.prevMag && this.prevMag.length === len) {
      for (let i = this.minBin; i < len; i++) {
        const m = mag[i];
        energy += m * m;
        const d = m - this.prevMag[i];
        if (d > 0) flux += d;
      }
    } else {
      for (let i = this.minBin; i < len; i++) energy += mag[i] * mag[i];
    }
    if (!this.prevMag || this.prevMag.length !== len) this.prevMag = new Float32Array(len);
    this.prevMag.set(mag);

    // Welford running mean/std on flux (only count "quiet" frames into baseline).
    // We update unconditionally — the rare hit is a small contribution at HISTORY=60.
    this.welN++;
    const delta = flux - this.welMean;
    this.welMean += delta / this.welN;
    this.welM2 += delta * (flux - this.welMean);
    if (this.welN > HISTORY) {
      // Pop oldest from welford by decrementing N and pulling toward current mean.
      // (Exact removal requires the popped value, so use the history queue for that.)
      const popped = this.history.shift();
      const d2 = popped - this.welMean;
      this.welMean -= d2 / (this.welN - 1);
      this.welM2 -= d2 * (popped - this.welMean);
      this.welN--;
    }
    this.history.push(flux);

    const std = this.welN > 1 ? Math.sqrt(Math.max(0, this.welM2 / (this.welN - 1))) : 1;
    const score = std > 1e-9 ? (flux - this.welMean) / std : 0;

    // Silence gate: require absolute energy somewhat above the running baseline of energy.
    // Cheap approximation: require energy > 4 * welMean^2 baseline-ish. We instead just
    // require energy > a tiny epsilon. The flux baseline + std already handles "what's
    // normal", so over-gating on energy is unnecessary.
    const energyOk = energy > 1e-7;

    // Are we already searching for the peak?
    if (this.searching > 0) {
      if (flux > this.bestFlux) {
        this.bestFlux = flux;
        // Copy mag now (the analyser buffer is reused next frame)
        if (!this.bestMag || this.bestMag.length !== len) this.bestMag = new Float32Array(len);
        this.bestMag.set(mag);
        this.bestSampleRate = sampleRate;
      }
      this.searching--;
      if (this.searching === 0) {
        const out = { mag: this.bestMag, sampleRate: this.bestSampleRate, t: performance.now() };
        this.bestMag = null;
        if (this.onCapture) this.onCapture(out);
      }
      return { flux, score, capturing: true, energy };
    }

    // Trigger?
    const now = performance.now();
    if (
      this.welN >= MIN_FRAMES &&
      energyOk &&
      score > this.threshold &&
      now - this.lastHitT > REFRACTORY_MS
    ) {
      this.lastHitT = now;
      this.searching = WIN_FRAMES;
      this.bestFlux = flux;
      this.bestMag = new Float32Array(len);
      this.bestMag.set(mag);
      this.bestSampleRate = sampleRate;
      return { flux, score, capturing: true, energy };
    }

    return { flux, score, capturing: false, energy };
  }
}
