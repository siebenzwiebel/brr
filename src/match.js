// Matching:
//   - cosineScore(a, b) on whitened log-spectra, with ±SHIFT_BINS cross-correlation.
//   - peakScore(a, b) symmetric NN-distance in cents, log-amp tolerance.
//   - matchAgainstLibrary(feature, discs): runs both against every take of every
//     disc, takes the *best* take score per disc, returns a sorted result list.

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
    const la = 20 * Math.log10(Math.max(sp.ampLin || 1e-4, 1e-4));
    const lb = 20 * Math.log10(Math.max(best.ampLin || 1e-4, 1e-4));
    const ampPenalty = Math.min(1, Math.abs(la - lb) / 20);
    const ampFit = 1 - 0.5 * ampPenalty;
    const w = (sp.ampLin || 0) + 1e-3;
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

// Returns array of:
//   { disc, bestTake, peak, cos, combined, perTake: [{ takeId, peak, cos, combined }] }
// Sorted descending by combined.
export function matchAgainstLibrary(feature, discs) {
  const results = [];
  for (const d of discs) {
    let bestTake = null;
    let bestPeak = 0, bestCos = 0, bestCombined = -1;
    const perTake = [];
    for (const t of d.takes) {
      const p = peakScore(feature.peaks, t.peaks);
      const c = cosineScore(feature.whitened, t.whitened);
      const comb = 0.6 * c + 0.4 * p;
      perTake.push({ takeId: t.id, peak: p, cos: c, combined: comb });
      if (comb > bestCombined) {
        bestCombined = comb;
        bestPeak = p; bestCos = c;
        bestTake = t;
      }
    }
    results.push({
      disc: d,
      bestTake,
      peak: bestPeak,
      cos: bestCos,
      combined: Math.max(0, bestCombined),
      perTake,
    });
  }
  results.sort((a, b) => b.combined - a.combined);
  return results;
}

export function matchLevel(score) {
  if (score >= 0.7) return "good";
  if (score >= 0.45) return "ok";
  return "weak";
}
