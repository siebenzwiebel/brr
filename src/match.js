// Matching:
//   - cosineScore(a, b): cosine over whitened log-magnitude vectors, with a
//     small ±SHIFT_BINS cross-correlation so a uniform pitch shift between
//     captures (e.g. mount tension changes) doesn't kill the match.
//   - peakScore(): symmetric nearest-neighbour match in log-frequency (cents),
//     weighted by amplitude. The amplitude term uses log10 amplitudes so it's
//     robust to a single dominant resonance dwarfing the others.

const SHIFT_BINS = 3;     // ±3 log-bins ≈ ±100 cents at LOGN=256 over 80–14000 Hz
const TOL_CENTS = 80;

export function cosineScore(a, b) {
  if (!a || !b || !a.length || !b.length) return 0;
  const n = Math.min(a.length, b.length);
  let best = 0;
  for (let s = -SHIFT_BINS; s <= SHIFT_BINS; s++) {
    let dot = 0;
    const iStart = Math.max(0, -s);
    const iEnd = Math.min(n, n - s);
    for (let i = iStart; i < iEnd; i++) dot += a[i] * b[i + s];
    if (dot > best) best = dot;
  }
  return Math.max(0, Math.min(1, best));
}

export function peakScore(capturedPeaks, templatePeaks) {
  if (!capturedPeaks.length || !templatePeaks.length) return 0;
  const a = peakDirScore(capturedPeaks, templatePeaks);
  const b = peakDirScore(templatePeaks, capturedPeaks);
  return 0.5 * (a + b);
}

function peakDirScore(srcPeaks, dstPeaks) {
  let num = 0, den = 0;
  for (const sp of srcPeaks) {
    const best = nearestPeak(sp.freq, dstPeaks);
    const cents = 1200 * Math.abs(Math.log2(sp.freq / best.freq));
    const fit = Math.max(0, 1 - cents / TOL_CENTS);
    // log amplitudes (in dB-ish): smaller penalty for amplitude mismatch since
    // it varies a lot between strikes.
    const la = 20 * Math.log10(Math.max(sp.ampLin || 1e-4, 1e-4));
    const lb = 20 * Math.log10(Math.max(best.ampLin || 1e-4, 1e-4));
    const ampPenalty = Math.min(1, Math.abs(la - lb) / 20); // 20 dB diff -> full penalty
    const ampFit = 1 - 0.5 * ampPenalty;                    // weighted at 50%
    const w = (sp.ampLin || 0) + 1e-3;                       // floor avoids div-by-zero
    num += w * fit * ampFit;
    den += w;
  }
  return den > 0 ? num / den : 0;
}

function nearestPeak(freq, peaks) {
  let best = peaks[0], bestD = Infinity;
  for (const p of peaks) {
    const d = Math.abs(Math.log2(p.freq / freq));
    if (d < bestD) { bestD = d; best = p; }
  }
  return best;
}
