// Two scoring methods:
//   - peakScore(): compare the captured top peaks against a template's top peaks
//     using nearest-neighbour distance in log-Hz space, weighted by amplitude.
//     Returns 0..1 where 1 = perfect peak alignment.
//   - cosineScore(): cosine similarity of the L2-normalized log-spectra.
//     Returns 0..1.

export function cosineScore(a, b) {
  // both are already L2-normalized -> cosine is just dot product
  const n = Math.min(a.length, b.length);
  let s = 0;
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return Math.max(0, Math.min(1, s));
}

// Tolerance in cents (musical cents = log2*1200). 100 cents == 1 semitone.
// 50 cents tolerance maps to ~3% in frequency.
const TOL_CENTS = 80;

export function peakScore(capturedPeaks, templatePeaks) {
  if (!capturedPeaks.length || !templatePeaks.length) return 0;
  // Symmetric: weight by amplitude on both sides
  const a = peakDirScore(capturedPeaks, templatePeaks);
  const b = peakDirScore(templatePeaks, capturedPeaks);
  return 0.5 * (a + b);
}

function peakDirScore(srcPeaks, dstPeaks) {
  let num = 0, den = 0;
  for (const sp of srcPeaks) {
    const best = nearestPeak(sp.freq, dstPeaks);
    const cents = 1200 * Math.abs(Math.log2(sp.freq / best.freq));
    const fit = Math.max(0, 1 - cents / TOL_CENTS); // linear falloff to 0 at TOL_CENTS
    // amplitude similarity (so a tiny peak doesn't perfectly count as huge peak)
    const ampFit = 1 - Math.abs(sp.amp - best.amp) * 0.5;
    const w = sp.amp;
    num += w * fit * Math.max(0, ampFit);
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
