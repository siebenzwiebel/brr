// Onset detection via spectral flux.
// Watches positive-difference flux on the dB spectrum, normalizes by recent stats,
// and fires once when the normalized score crosses the (sensitivity) threshold.
// After a hit the detector enters a refractory state and captures the post-onset
// magnitude (linear, normalized) by averaging the next AVG_FRAMES frames.

const HISTORY = 50;        // ~0.85s at 60fps -- adaptive baseline window
const MIN_FRAMES = 12;     // need this many frames before allowing a trigger
const REFRACTORY_MS = 350;
const AVG_FRAMES = 4;      // frames after onset averaged into the captured spectrum

export class OnsetDetector {
  constructor() {
    this.prevDb = null;
    this.history = [];     // recent flux values
    this.lastHitT = 0;
    this.threshold = 2.5;  // sensitivity in std-devs above mean
    this.capturing = 0;    // remaining frames to accumulate
    this.captureAcc = null;
    this.captureSampleRate = 0;
    this.onCapture = null;
    this.minBin = 0;
  }

  setSensitivity(v) { this.threshold = v; }

  reset() {
    this.prevDb = null;
    this.history = [];
    this.capturing = 0;
    this.captureAcc = null;
  }

  // Called every frame with the latest dB spectrum.
  // sampleRate needed only for the capture handoff.
  process(db, sampleRate) {
    if (!db) return null;

    // Capture phase: accumulate linear magnitudes from current frame
    if (this.capturing > 0) {
      const lin = dbToLin(db);
      if (!this.captureAcc) this.captureAcc = new Float32Array(lin.length);
      for (let i = 0; i < lin.length; i++) this.captureAcc[i] += lin[i];
      this.capturing--;
      if (this.capturing === 0) {
        const out = this.captureAcc;
        for (let i = 0; i < out.length; i++) out[i] /= AVG_FRAMES;
        this.captureAcc = null;
        if (this.onCapture) this.onCapture({ mag: out, sampleRate: this.captureSampleRate });
      }
    }

    // Compute spectral flux on dB diff (positive-half-wave rectified)
    let flux = 0;
    if (this.prevDb && this.prevDb.length === db.length) {
      // Ignore very low bins (DC/rumble) starting at ~50 Hz
      if (!this.minBin) {
        const binHz = (sampleRate / 2) / db.length;
        this.minBin = Math.max(1, Math.round(50 / binHz));
      }
      for (let i = this.minBin; i < db.length; i++) {
        const d = db[i] - this.prevDb[i];
        if (d > 0) flux += d;
      }
    }
    if (!this.prevDb || this.prevDb.length !== db.length) this.prevDb = new Float32Array(db.length);
    this.prevDb.set(db);

    this.history.push(flux);
    if (this.history.length > HISTORY) this.history.shift();

    if (this.history.length < MIN_FRAMES) return { flux, score: 0, hit: false };

    // Baseline excluding the top 10% to avoid hits suppressing themselves
    const sorted = [...this.history].sort((a, b) => a - b);
    const baseN = Math.floor(sorted.length * 0.9);
    let mean = 0;
    for (let i = 0; i < baseN; i++) mean += sorted[i];
    mean /= baseN;
    let varSum = 0;
    for (let i = 0; i < baseN; i++) {
      const d = sorted[i] - mean;
      varSum += d * d;
    }
    const std = Math.sqrt(varSum / Math.max(1, baseN)) || 1;
    const score = (flux - mean) / std;

    const now = performance.now();
    let hit = false;
    if (score > this.threshold && now - this.lastHitT > REFRACTORY_MS && this.capturing === 0) {
      hit = true;
      this.lastHitT = now;
      this.capturing = AVG_FRAMES;
      this.captureAcc = null;
      this.captureSampleRate = sampleRate;
    }
    return { flux, score, hit };
  }
}

function dbToLin(db) {
  const out = new Float32Array(db.length);
  for (let i = 0; i < db.length; i++) out[i] = Math.pow(10, db[i] / 20);
  return out;
}
