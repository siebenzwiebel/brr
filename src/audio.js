// Microphone -> AnalyserNode wrapper.
// Returns mag spectrum (Float32, dB) and time-domain buffer on demand.

export class AudioInput {
  constructor() {
    this.ctx = null;
    this.stream = null;
    this.source = null;
    this.analyser = null;
    this.freqDb = null;
    this.timeBuf = null;
    this.fftSize = 4096;
  }

  async start(fftSize = 4096) {
    if (this.ctx) await this.stop();
    this.fftSize = fftSize;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = fftSize;
    this.analyser.smoothingTimeConstant = 0.0;
    this.analyser.minDecibels = -110;
    this.analyser.maxDecibels = -10;
    this.source.connect(this.analyser);
    this.freqDb = new Float32Array(this.analyser.frequencyBinCount);
    this.timeBuf = new Float32Array(this.analyser.fftSize);
  }

  setFftSize(fftSize) {
    if (!this.analyser) { this.fftSize = fftSize; return; }
    this.analyser.fftSize = fftSize;
    this.fftSize = fftSize;
    this.freqDb = new Float32Array(this.analyser.frequencyBinCount);
    this.timeBuf = new Float32Array(this.analyser.fftSize);
  }

  async stop() {
    try { this.source && this.source.disconnect(); } catch {}
    try { this.stream && this.stream.getTracks().forEach(t => t.stop()); } catch {}
    try { this.ctx && await this.ctx.close(); } catch {}
    this.ctx = this.source = this.stream = this.analyser = null;
  }

  get isRunning() { return !!this.analyser; }
  get sampleRate() { return this.ctx ? this.ctx.sampleRate : 48000; }
  get binCount() { return this.analyser ? this.analyser.frequencyBinCount : 0; }
  get binHz() { return this.sampleRate / this.fftSize; }

  readSpectrumDb() {
    if (!this.analyser) return null;
    this.analyser.getFloatFrequencyData(this.freqDb);
    return this.freqDb;
  }

  readTime() {
    if (!this.analyser) return null;
    this.analyser.getFloatTimeDomainData(this.timeBuf);
    return this.timeBuf;
  }
}
