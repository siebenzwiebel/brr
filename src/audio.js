// Mic input. Owns AudioContext + AnalyserNode + a ring-buffer tap (for hit
// audition) and exposes both the latest dB spectrum and the latest linear
// power-spectrum readout. Stays resilient to FFT-size changes mid-stream.

const RING_SECONDS = 2.5;
const SP_BUFFER = 2048; // ScriptProcessor block size

export class AudioInput {
  constructor() {
    this.ctx = null;
    this.stream = null;
    this.source = null;
    this.analyser = null;
    this.scriptNode = null;
    this.silentGain = null;
    this.freqDb = null;
    this.magLin = null;
    this.timeBuf = null;
    this.fftSize = 4096;

    this.ring = null;           // Float32Array of audio samples
    this.ringWrite = 0;         // sample index where next block writes
    this.ringFilled = 0;        // total samples written (saturates at ring length)
  }

  async start(fftSize = 4096) {
    if (this.ctx) await this.stop();
    this.fftSize = fftSize;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
    } catch (e) {
      throw normalizeMicError(e);
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) throw new Error("Web Audio API nicht verfügbar in diesem Browser.");
    this.ctx = new Ctx();
    // iOS / Safari may start the context suspended.
    if (this.ctx.state === "suspended") {
      try { await this.ctx.resume(); } catch {}
    }
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = fftSize;
    this.analyser.smoothingTimeConstant = 0.0;
    this.analyser.minDecibels = -100;
    this.analyser.maxDecibels = -10;
    this.source.connect(this.analyser);

    // Ring buffer tap for audition
    this.ring = new Float32Array(Math.ceil(this.ctx.sampleRate * RING_SECONDS));
    this.ringWrite = 0;
    this.ringFilled = 0;
    // ScriptProcessor must be connected to destination to be scheduled.
    // We use a zero-gain node to keep the audio silent.
    this.scriptNode = this.ctx.createScriptProcessor(SP_BUFFER, 1, 1);
    this.scriptNode.onaudioprocess = (e) => {
      const input = e.inputBuffer.getChannelData(0);
      const ring = this.ring;
      const n = ring.length;
      let w = this.ringWrite;
      for (let i = 0; i < input.length; i++) {
        ring[w] = input[i];
        w++;
        if (w >= n) w = 0;
      }
      this.ringWrite = w;
      this.ringFilled = Math.min(n, this.ringFilled + input.length);
    };
    this.silentGain = this.ctx.createGain();
    this.silentGain.gain.value = 0;
    this.source.connect(this.scriptNode);
    this.scriptNode.connect(this.silentGain);
    this.silentGain.connect(this.ctx.destination);

    this.allocBuffers();
  }

  allocBuffers() {
    this.freqDb = new Float32Array(this.analyser.frequencyBinCount);
    this.magLin = new Float32Array(this.analyser.frequencyBinCount);
    this.timeBuf = new Float32Array(this.analyser.fftSize);
  }

  setFftSize(fftSize) {
    this.fftSize = fftSize;
    if (!this.analyser) return;
    this.analyser.fftSize = fftSize;
    this.allocBuffers();
  }

  async stop() {
    try { this.scriptNode && (this.scriptNode.onaudioprocess = null); } catch {}
    for (const node of [this.scriptNode, this.silentGain, this.analyser, this.source]) {
      try { node && node.disconnect(); } catch {}
    }
    try { this.stream && this.stream.getTracks().forEach((t) => t.stop()); } catch {}
    try { this.ctx && (await this.ctx.close()); } catch {}
    this.ctx = this.source = this.analyser = this.scriptNode = null;
    this.silentGain = this.stream = null;
    this.ring = null;
    this.ringFilled = 0;
    this.ringWrite = 0;
  }

  get isRunning() { return !!this.analyser; }
  get sampleRate() { return this.ctx ? this.ctx.sampleRate : 48000; }
  get binCount() { return this.analyser ? this.analyser.frequencyBinCount : 0; }
  get binHz() { return this.sampleRate / this.fftSize; }

  // Returns the dB spectrum (Float32Array, length frequencyBinCount).
  // Same buffer is reused — do not retain references across frames.
  readSpectrumDb() {
    if (!this.analyser) return null;
    this.analyser.getFloatFrequencyData(this.freqDb);
    return this.freqDb;
  }

  // Returns the linear magnitude (sqrt power) derived from the dB spectrum.
  // Also same buffer reuse.
  readMagLin() {
    if (!this.analyser) return null;
    this.analyser.getFloatFrequencyData(this.freqDb);
    const out = this.magLin;
    for (let i = 0; i < this.freqDb.length; i++) {
      out[i] = Math.pow(10, this.freqDb[i] * 0.05);
    }
    return out;
  }

  // Extract the most recent `seconds` of audio from the ring as a fresh
  // Float32Array (caller may keep it).
  snapshotRing(seconds = 1.0) {
    if (!this.ring) return null;
    const n = Math.min(this.ringFilled, Math.round(this.sampleRate * seconds));
    if (n <= 0) return null;
    const ringLen = this.ring.length;
    const out = new Float32Array(n);
    // start = ringWrite - n (mod ringLen)
    let start = this.ringWrite - n;
    if (start < 0) start += ringLen;
    if (start + n <= ringLen) {
      out.set(this.ring.subarray(start, start + n));
    } else {
      const first = ringLen - start;
      out.set(this.ring.subarray(start, ringLen), 0);
      out.set(this.ring.subarray(0, n - first), first);
    }
    return out;
  }

  // Play a Float32Array of mono samples through the context.
  // Returns a Promise that resolves when playback ends.
  playSamples(samples) {
    if (!this.ctx || !samples || !samples.length) return Promise.resolve();
    const buf = this.ctx.createBuffer(1, samples.length, this.sampleRate);
    buf.copyToChannel(samples, 0);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    // play through a temp gain so silentGain stays silent
    const out = this.ctx.createGain();
    out.gain.value = 1;
    src.connect(out);
    out.connect(this.ctx.destination);
    return new Promise((res) => {
      src.onended = () => { try { src.disconnect(); out.disconnect(); } catch {} res(); };
      src.start();
    });
  }
}

function normalizeMicError(e) {
  const name = e && e.name;
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return new Error("Mikrofon-Zugriff verweigert. In den Browser-Einstellungen erlauben und neu laden.");
    case "NotFoundError":
    case "OverconstrainedError":
      return new Error("Kein Mikrofon gefunden.");
    case "NotReadableError":
      return new Error("Mikrofon ist von einer anderen Anwendung belegt.");
    default:
      return e instanceof Error ? e : new Error(String(e));
  }
}
