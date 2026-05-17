// Template store + feature extraction.
//
// Data model v3:
//   {
//     version: 3,
//     discs: [
//       {
//         id, name, classTag, notes, photo (data-URL|null), createdAt,
//         takes: [
//           { id, createdAt, sampleRate, peaks, whitened }
//         ]
//       }
//     ]
//   }
//
// Migration: a v2 payload (flat array of templates) becomes one disc per
// template with a single take.

export const FMIN = 80;
export const FMAX_HARD = 14000;
export const LOGN = 256;
export const PEAK_K = 8;
export const WHITEN_RADIUS = 18;
export const MIN_PEAK_PROM_DB = 7;
export const MIN_PEAK_SPACING_CENTS = 40;

const STORAGE_KEY = "brr.discs.v3";
const FORMAT_VERSION = 3;

export class TemplateStore {
  constructor() {
    this.discs = this.load();
  }

  load() {
    try {
      // Try v3 first
      const raw3 = localStorage.getItem(STORAGE_KEY);
      if (raw3) {
        const obj = JSON.parse(raw3);
        if (obj && obj.version === 3 && Array.isArray(obj.discs)) {
          return obj.discs.map(normalizeDisc).filter(Boolean);
        }
      }
      // Migrate from v2
      const raw2 = localStorage.getItem("brr.templates.v2");
      if (raw2) {
        const obj = JSON.parse(raw2);
        const arr = Array.isArray(obj) ? obj : (obj && obj.templates) || [];
        const migrated = arr.map(migrateV2Template).filter(Boolean);
        if (migrated.length) {
          this.discs = migrated;
          this.save();
          return migrated;
        }
      }
      return [];
    } catch (e) {
      console.warn("Template load failed:", e);
      return [];
    }
  }

  save() {
    try {
      const payload = {
        version: FORMAT_VERSION,
        discs: this.discs.map(serializeDisc),
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      return { ok: true };
    } catch (e) {
      const msg = e && e.name === "QuotaExceededError"
        ? "Speicher voll. Bibliothek exportieren und Einträge oder Fotos löschen."
        : "Speichern fehlgeschlagen: " + (e.message || e);
      return { ok: false, error: msg };
    }
  }

  all() { return this.discs; }
  get count() { return this.discs.length; }
  get takeCount() { return this.discs.reduce((s, d) => s + d.takes.length, 0); }

  findById(id) { return this.discs.find((d) => d.id === id) || null; }

  addDiscWithTake(name, feature, extras = {}) {
    const disc = {
      id: newId("d"),
      name: String(name).slice(0, 80),
      classTag: extras.classTag ? String(extras.classTag).slice(0, 40) : "",
      notes: extras.notes ? String(extras.notes).slice(0, 1000) : "",
      photo: extras.photo || null,
      createdAt: new Date().toISOString(),
      takes: [makeTake(feature)],
    };
    this.discs.push(disc);
    const r = this.save();
    if (!r.ok) { this.discs.pop(); throw new Error(r.error); }
    return disc;
  }

  addTakeToDisc(discId, feature) {
    const d = this.findById(discId);
    if (!d) throw new Error("Scheibe nicht gefunden.");
    const take = makeTake(feature);
    d.takes.push(take);
    const r = this.save();
    if (!r.ok) { d.takes.pop(); throw new Error(r.error); }
    return take;
  }

  removeDisc(id) {
    const before = this.discs.length;
    this.discs = this.discs.filter((d) => d.id !== id);
    if (this.discs.length !== before) this.save();
  }

  removeTake(discId, takeId) {
    const d = this.findById(discId);
    if (!d) return;
    const before = d.takes.length;
    d.takes = d.takes.filter((t) => t.id !== takeId);
    // If a disc has no takes left, drop the disc entirely.
    if (d.takes.length === 0) {
      this.discs = this.discs.filter((x) => x.id !== discId);
    }
    if (d.takes.length !== before) this.save();
  }

  rename(id, name) {
    const d = this.findById(id);
    if (!d) return false;
    d.name = String(name).slice(0, 80);
    this.save();
    return true;
  }

  setPhoto(id, dataUrl) {
    const d = this.findById(id);
    if (!d) return false;
    d.photo = dataUrl || null;
    const r = this.save();
    if (!r.ok) {
      // Roll back photo on quota fail.
      d.photo = null;
      throw new Error(r.error);
    }
    return true;
  }

  setNotes(id, notes) {
    const d = this.findById(id);
    if (!d) return false;
    d.notes = String(notes).slice(0, 1000);
    this.save();
    return true;
  }

  clearAll() {
    this.discs = [];
    this.save();
  }

  exportJson() {
    return JSON.stringify(
      { version: FORMAT_VERSION, discs: this.discs.map(serializeDisc) },
      null, 2
    );
  }

  importJson(text) {
    let parsed;
    try { parsed = JSON.parse(text); } catch { throw new Error("Keine gültige JSON-Datei."); }
    let imported = [];
    if (parsed && parsed.version === 3 && Array.isArray(parsed.discs)) {
      imported = parsed.discs.map(normalizeDisc).filter(Boolean);
    } else if (parsed && parsed.version === 2 && Array.isArray(parsed.templates)) {
      imported = parsed.templates.map(migrateV2Template).filter(Boolean);
    } else if (Array.isArray(parsed)) {
      // raw v2 array
      imported = parsed.map(migrateV2Template).filter(Boolean);
    } else {
      throw new Error("Format wird nicht erkannt.");
    }
    if (!imported.length) throw new Error("Keine gültigen Einträge im Import.");
    // Regenerate IDs to avoid collisions.
    for (const d of imported) {
      d.id = newId("d");
      for (const t of d.takes) t.id = newId("t");
      this.discs.push(d);
    }
    const r = this.save();
    if (!r.ok) {
      this.discs.length -= imported.length;
      throw new Error(r.error);
    }
    return { added: imported.length };
  }

  search(query) {
    const q = (query || "").trim().toLowerCase();
    if (!q) return this.discs;
    return this.discs.filter((d) =>
      d.name.toLowerCase().includes(q) ||
      (d.classTag && d.classTag.toLowerCase().includes(q))
    );
  }
}

// ---- (de)serialization & validation ---------------------------------------

function newId(prefix) {
  return prefix + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
}

function makeTake(feature) {
  return {
    id: newId("t"),
    createdAt: new Date().toISOString(),
    sampleRate: feature.sampleRate || 0,
    peaks: feature.peaks,
    whitened: feature.whitened,
  };
}

function serializeDisc(d) {
  return {
    id: d.id,
    name: d.name,
    classTag: d.classTag || "",
    notes: d.notes || "",
    photo: d.photo || null,
    createdAt: d.createdAt,
    takes: d.takes.map((t) => ({
      id: t.id,
      createdAt: t.createdAt,
      sampleRate: t.sampleRate,
      peaks: t.peaks.map((p) => ({ freq: +p.freq, ampLin: +p.ampLin, dbProm: +p.dbProm })),
      whitened: Array.from(t.whitened),
    })),
  };
}

function normalizeDisc(raw) {
  try {
    if (!raw || typeof raw !== "object") return null;
    const name = typeof raw.name === "string" ? raw.name.slice(0, 80) : "";
    if (!name) return null;
    const takesRaw = Array.isArray(raw.takes) ? raw.takes : [];
    const takes = [];
    for (const t of takesRaw) {
      const take = normalizeTake(t);
      if (take) takes.push(take);
    }
    if (!takes.length) return null;
    return {
      id: typeof raw.id === "string" ? raw.id.slice(0, 64) : newId("d"),
      name,
      classTag: typeof raw.classTag === "string" ? raw.classTag.slice(0, 40) : "",
      notes: typeof raw.notes === "string" ? raw.notes.slice(0, 1000) : "",
      photo: typeof raw.photo === "string" && raw.photo.startsWith("data:image/") ? raw.photo : null,
      createdAt: typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
      takes,
    };
  } catch (e) {
    console.warn("normalizeDisc:", e.message);
    return null;
  }
}

function normalizeTake(raw) {
  try {
    if (!raw || typeof raw !== "object") return null;
    const peaksRaw = Array.isArray(raw.peaks) ? raw.peaks : [];
    const peaks = [];
    for (const p of peaksRaw) {
      const freq = Number(p && p.freq);
      const ampLin = Number(p && (p.ampLin ?? p.amp));
      const dbProm = Number((p && p.dbProm) ?? 0);
      if (!isFinite(freq) || freq < 10 || freq > 30000) continue;
      if (!isFinite(ampLin) || ampLin < 0) continue;
      peaks.push({ freq, ampLin, dbProm: isFinite(dbProm) ? dbProm : 0 });
    }
    if (!peaks.length) return null;
    const wRaw = raw.whitened;
    if ((!Array.isArray(wRaw) && !ArrayBuffer.isView(wRaw)) || wRaw.length !== LOGN) return null;
    const whitened = new Float32Array(LOGN);
    let sumsq = 0;
    for (let i = 0; i < LOGN; i++) {
      const v = Number(wRaw[i]);
      if (!isFinite(v)) return null;
      whitened[i] = v;
      sumsq += v * v;
    }
    if (sumsq < 1e-12) return null;
    return {
      id: typeof raw.id === "string" ? raw.id.slice(0, 64) : newId("t"),
      createdAt: typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
      sampleRate: Number(raw.sampleRate) > 0 ? Number(raw.sampleRate) : 0,
      peaks,
      whitened,
    };
  } catch (e) {
    return null;
  }
}

function migrateV2Template(t) {
  if (!t || typeof t !== "object") return null;
  // v2 templates carried { name, peaks, whitened (or logSpec) }.
  const whitened = t.whitened || t.logSpec;
  const take = normalizeTake({ ...t, whitened });
  if (!take) return null;
  return {
    id: newId("d"),
    name: typeof t.name === "string" ? t.name.slice(0, 80) : "Unbenannt",
    classTag: "",
    notes: "",
    photo: null,
    createdAt: typeof t.createdAt === "string" ? t.createdAt : new Date().toISOString(),
    takes: [take],
  };
}

// ---- feature extraction ---------------------------------------------------

export function extractFeature(mag, sampleRate) {
  const fmax = Math.min(FMAX_HARD, sampleRate / 2 * 0.95);
  const logMag = resampleLogMag(mag, sampleRate, fmax);
  const whitened = whitenAndNormalize(logMag);
  const peaks = pickPeaks(logMag, fmax);
  return { peaks, whitened, sampleRate, fmax };
}

function resampleLogMag(mag, sampleRate, fmax) {
  const out = new Float32Array(LOGN);
  const binHz = (sampleRate / 2) / mag.length;
  const lmin = Math.log10(FMIN);
  const lmax = Math.log10(fmax);
  for (let i = 0; i < LOGN; i++) {
    const f = Math.pow(10, lmin + (i / (LOGN - 1)) * (lmax - lmin));
    const bin = f / binHz;
    const i0 = Math.floor(bin);
    const i1 = Math.min(mag.length - 1, i0 + 1);
    const frac = bin - i0;
    const v = (1 - frac) * (mag[Math.max(0, i0)] || 0) + frac * (mag[i1] || 0);
    out[i] = 20 * Math.log10(Math.max(v, 1e-9));
  }
  return out;
}

function whitenAndNormalize(dbVec) {
  const n = dbVec.length;
  const out = new Float32Array(n);
  const buf = [];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - WHITEN_RADIUS);
    const b = Math.min(n, i + WHITEN_RADIUS + 1);
    buf.length = 0;
    for (let j = a; j < b; j++) buf.push(dbVec[j]);
    buf.sort((x, y) => x - y);
    out[i] = dbVec[i] - buf[buf.length >> 1];
  }
  let sumsq = 0;
  for (let i = 0; i < n; i++) {
    if (out[i] < 0) out[i] = 0;
    sumsq += out[i] * out[i];
  }
  const norm = Math.sqrt(sumsq) || 1;
  for (let i = 0; i < n; i++) out[i] /= norm;
  return out;
}

function pickPeaks(logMagDb, fmax) {
  const n = logMagDb.length;
  const med = new Float32Array(n);
  const buf = [];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - WHITEN_RADIUS);
    const b = Math.min(n, i + WHITEN_RADIUS + 1);
    buf.length = 0;
    for (let j = a; j < b; j++) buf.push(logMagDb[j]);
    buf.sort((x, y) => x - y);
    med[i] = buf[buf.length >> 1];
  }
  const cands = [];
  for (let i = 1; i < n - 1; i++) {
    const v = logMagDb[i];
    if (v <= logMagDb[i - 1] || v < logMagDb[i + 1]) continue;
    const prom = v - med[i];
    if (prom < MIN_PEAK_PROM_DB) continue;
    const a = logMagDb[i - 1], b = logMagDb[i], c = logMagDb[i + 1];
    const denom = (a - 2 * b + c);
    const delta = denom !== 0 ? 0.5 * (a - c) / denom : 0;
    const fracBin = i + Math.max(-0.5, Math.min(0.5, delta));
    const freq = logBinToFreq(fracBin, n, fmax);
    cands.push({ freq, dbProm: prom, dbVal: v });
  }
  cands.sort((p, q) => q.dbProm - p.dbProm);
  const accepted = [];
  for (const c of cands) {
    let ok = true;
    for (const k of accepted) {
      const cents = 1200 * Math.abs(Math.log2(c.freq / k.freq));
      if (cents < MIN_PEAK_SPACING_CENTS) { ok = false; break; }
    }
    if (ok) accepted.push(c);
    if (accepted.length >= PEAK_K) break;
  }
  let sumLin = 0;
  for (const p of accepted) sumLin += Math.pow(10, p.dbVal / 20);
  for (const p of accepted) {
    p.ampLin = sumLin > 0 ? Math.pow(10, p.dbVal / 20) / sumLin : 0;
    delete p.dbVal;
  }
  accepted.sort((p, q) => p.freq - q.freq);
  return accepted;
}

function logBinToFreq(fracBin, n, fmax) {
  const lmin = Math.log10(FMIN);
  const lmax = Math.log10(fmax);
  const t = fracBin / (n - 1);
  return Math.pow(10, lmin + t * (lmax - lmin));
}

// ---- photo helpers --------------------------------------------------------

// Resize image file to <= MAX dimensions, return JPEG data-URL.
export async function fileToThumbnailDataURL(file, maxDim = 256, quality = 0.82) {
  if (!file) return null;
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const ratio = Math.min(1, maxDim / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * ratio));
    const h = Math.max(1, Math.round(img.height * ratio));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL("image/jpeg", quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function loadImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = (e) => rej(new Error("Bild konnte nicht geladen werden."));
    img.src = src;
  });
}
