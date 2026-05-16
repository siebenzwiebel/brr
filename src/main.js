import { AudioInput } from "./audio.js";
import { drawSpectrum, Waterfall, setupCanvas } from "./viz.js";
import { OnsetDetector } from "./onset.js";
import { TemplateStore, extractFeature } from "./templates.js";
import { cosineScore, peakScore } from "./match.js";

const $ = (id) => document.getElementById(id);

// Element handles
const els = {
  micBtn: $("micBtn"),
  status: $("status"),
  sensitivity: $("sensitivity"),
  fftSize: $("fftSize"),
  liveInfo: $("liveInfo"),
  spectrumCanvas: $("spectrumCanvas"),
  waterfallCanvas: $("waterfallCanvas"),
  frozenCanvas: $("frozenCanvas"),
  frozenInfo: $("frozenInfo"),
  frozenMeta: $("frozenMeta"),
  stagingPanel: $("stagingPanel"),
  stagingControls: $("stagingControls"),
  recName: $("recName"),
  saveBtn: $("saveBtn"),
  playBtn: $("playBtn"),
  discardBtn: $("discardBtn"),
  recHint: $("recHint"),
  matchTable: $("matchTable"),
  matchBanner: $("matchBanner"),
  matchHint: $("matchHint"),
  templateList: $("templateList"),
  emptyHint: $("emptyHint"),
  libCount: $("libCount"),
  exportBtn: $("exportBtn"),
  importBtn: $("importBtn"),
  importFile: $("importFile"),
  clearBtn: $("clearBtn"),
};

const audio = new AudioInput();
const onset = new OnsetDetector();
const store = new TemplateStore();
const waterfall = new Waterfall(els.waterfallCanvas);

let rafHandle = null;
let staged = null; // { feature, mag, sampleRate, audio (Float32Array|null), t }
let lastRender = 0;

// ---- UI: mic toggle ----

els.micBtn.addEventListener("click", async () => {
  if (audio.isRunning) {
    await stopMic();
  } else {
    await startMic();
  }
});

async function startMic() {
  setStatus("Mic wird gestartet…", "");
  try {
    const fft = parseInt(els.fftSize.value, 10);
    await audio.start(fft);
    onset.reset();
    onset.setSensitivity(parseFloat(els.sensitivity.value));
    setStatus("läuft", "on");
    els.micBtn.textContent = "Mikrofon stoppen";
    els.micBtn.classList.add("live");
    els.liveInfo.textContent =
      `${audio.sampleRate} Hz · ${audio.fftSize} pt · Δf ≈ ${audio.binHz.toFixed(1)} Hz`;
    loop();
  } catch (e) {
    console.error(e);
    setStatus(e.message || "Mic-Fehler", "err");
    els.micBtn.textContent = "Mikrofon starten";
    els.micBtn.classList.remove("live");
  }
}

async function stopMic() {
  if (rafHandle) { cancelAnimationFrame(rafHandle); rafHandle = null; }
  await audio.stop();
  onset.reset();
  els.micBtn.textContent = "Mikrofon starten";
  els.micBtn.classList.remove("live");
  setStatus("gestoppt", "");
}

els.sensitivity.addEventListener("input", (e) => {
  onset.setSensitivity(parseFloat(e.target.value));
});

els.fftSize.addEventListener("change", (e) => {
  const v = parseInt(e.target.value, 10);
  audio.setFftSize(v);
  onset.reset();
  if (audio.isRunning) {
    els.liveInfo.textContent =
      `${audio.sampleRate} Hz · ${audio.fftSize} pt · Δf ≈ ${audio.binHz.toFixed(1)} Hz`;
  }
});

// ---- Onset capture handler ----

onset.onCapture = ({ mag, sampleRate }) => {
  // mag is owned by the detector; copy now since we'll keep it for re-render.
  const magCopy = new Float32Array(mag.length);
  magCopy.set(mag);

  const feature = extractFeature(magCopy, sampleRate);
  const audioSnap = audio.snapshotRing(1.2);

  staged = { feature, mag: magCopy, sampleRate, audio: audioSnap, t: Date.now() };
  renderStaged();
  runMatchAgainstLibrary();

  setStatus("Anschlag erkannt", "hit");
  // flash the staging panel
  els.stagingPanel.classList.add("fresh");
  setTimeout(() => els.stagingPanel.classList.remove("fresh"), 600);
  setTimeout(() => audio.isRunning && setStatus("läuft", "on"), 900);
};

function renderStaged() {
  if (!staged) {
    els.frozenInfo.textContent = "(noch nichts erfasst)";
    els.frozenMeta.textContent = "";
    els.stagingControls.hidden = true;
    drawFrozenEmpty();
    return;
  }
  const f = staged.feature;
  const dbDisplay = magToDb(staged.mag);
  drawSpectrum(els.frozenCanvas, dbDisplay, staged.sampleRate, {
    color: "#3fb950",
    peaks: f.peaks,
  });
  els.frozenInfo.textContent = `(${f.peaks.length} Peaks · ${audio.fftSize}-pt FFT)`;
  els.frozenMeta.textContent = "Peaks: " + f.peaks
    .map((p) => `${fmtHz(p.freq)} (${(p.ampLin * 100).toFixed(0)}%, +${p.dbProm.toFixed(0)} dB)`)
    .join("  ·  ");
  els.stagingControls.hidden = false;
  els.recHint.textContent = "";
  // Don't clobber an already-typed name — only refocus if empty.
  if (!els.recName.value) els.recName.focus();
}

els.saveBtn.addEventListener("click", () => {
  if (!staged) return;
  const name = els.recName.value.trim();
  if (!name) { els.recHint.textContent = "Bitte einen Namen eingeben."; els.recName.focus(); return; }
  // Warn on duplicate names (don't block — user might want versions).
  const dup = store.all().some((t) => t.name === name);
  try {
    const t = store.add(name, staged.feature);
    renderTemplates();
    runMatchAgainstLibrary(); // refresh match against the new template
    els.recHint.textContent = dup
      ? `"${name}" gespeichert (Name existiert mehrfach).`
      : `"${name}" gespeichert.`;
    els.recName.value = "";
  } catch (e) {
    els.recHint.textContent = e.message || String(e);
  }
});

els.discardBtn.addEventListener("click", () => {
  staged = null;
  renderStaged();
  clearMatch();
});

els.playBtn.addEventListener("click", async () => {
  if (!staged || !staged.audio) {
    els.recHint.textContent = "Kein Audio-Snapshot verfügbar.";
    return;
  }
  els.playBtn.disabled = true;
  try { await audio.playSamples(staged.audio); } catch (e) { console.warn(e); }
  els.playBtn.disabled = false;
});

els.recName.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); els.saveBtn.click(); }
});

// ---- Match table ----

function runMatchAgainstLibrary() {
  if (!staged) return clearMatch();
  const all = store.all();
  if (!all.length) {
    els.matchTable.querySelector("tbody").innerHTML = "";
    els.matchHint.textContent = "(Bibliothek leer)";
    showMatchBanner("Keine Templates in der Bibliothek. Diesen Anschlag benennen und speichern, um anzufangen.", "warn");
    return;
  }
  const rows = all.map((t) => {
    const p = peakScore(staged.feature.peaks, t.peaks);
    const c = cosineScore(staged.feature.whitened, t.whitened);
    return { t, p, c, combined: 0.6 * c + 0.4 * p };
  });
  rows.sort((a, b) => b.combined - a.combined);
  const best = rows[0];
  const bestLevel = matchLevel(best.combined);

  const tbody = els.matchTable.querySelector("tbody");
  tbody.innerHTML = "";
  rows.forEach((r, i) => {
    const tr = document.createElement("tr");
    if (i === 0 && bestLevel !== "weak") tr.classList.add("best");
    if (r.combined < 0.45) tr.classList.add("weak");
    const nameCell = document.createElement("td");
    nameCell.textContent = r.t.name;
    const peakCell = document.createElement("td");
    peakCell.className = "score";
    peakCell.innerHTML = scoreCell(r.p);
    const cosCell = document.createElement("td");
    cosCell.className = "score";
    cosCell.innerHTML = scoreCell(r.c);
    tr.append(nameCell, peakCell, cosCell);
    tbody.appendChild(tr);
  });
  els.matchHint.textContent = `${all.length} Template${all.length === 1 ? "" : "s"}`;

  if (bestLevel === "weak") {
    showMatchBanner("Kein guter Treffer. Eventuell neuer Anschlag — als neues Template speichern.", "warn");
  } else if (bestLevel === "good") {
    showMatchBanner(`Treffer: ${best.t.name} (${(best.combined * 100).toFixed(0)}%)`, "good");
  } else {
    showMatchBanner(`Wahrscheinlichster Treffer: ${best.t.name} (${(best.combined * 100).toFixed(0)}%)`, "");
  }

  // Overlay best template's peak markers onto frozen canvas
  if (staged && bestLevel !== "weak") {
    const dbDisplay = magToDb(staged.mag);
    drawSpectrum(els.frozenCanvas, dbDisplay, staged.sampleRate, {
      color: "#3fb950",
      peaks: staged.feature.peaks,
      templatePeaks: best.t.peaks,
    });
  }
}

function clearMatch() {
  els.matchTable.querySelector("tbody").innerHTML = "";
  els.matchHint.textContent = "";
  els.matchBanner.hidden = true;
}

function matchLevel(score) {
  if (score >= 0.7) return "good";
  if (score >= 0.45) return "ok";
  return "weak";
}

function showMatchBanner(text, level) {
  els.matchBanner.textContent = text;
  els.matchBanner.className = "match-banner " + (level || "");
  els.matchBanner.hidden = false;
}

function scoreCell(s) {
  const pct = (s * 100).toFixed(0);
  const w = Math.max(2, Math.round(s * 80));
  let cls = "bar";
  if (s >= 0.7) cls += " good";
  else if (s < 0.45) cls += " weak";
  return `<span class="${cls}" style="width:${w}px"></span>${pct}%`;
}

// ---- Template list ----

function renderTemplates() {
  const ul = els.templateList;
  ul.innerHTML = "";
  const all = store.all();
  els.libCount.textContent = `(${all.length})`;
  els.emptyHint.hidden = all.length > 0;
  els.exportBtn.disabled = all.length === 0;
  els.clearBtn.disabled = all.length === 0;

  for (const t of all) {
    const li = document.createElement("li");
    const nameSpan = document.createElement("span");
    nameSpan.className = "name";
    nameSpan.title = t.name;
    nameSpan.textContent = t.name;
    const metaSpan = document.createElement("span");
    metaSpan.className = "meta-line";
    metaSpan.textContent = `${t.peaks.length}p`;
    const del = document.createElement("button");
    del.className = "del";
    del.type = "button";
    del.title = "löschen";
    del.textContent = "×";
    del.addEventListener("click", () => {
      store.remove(t.id);
      renderTemplates();
      runMatchAgainstLibrary();
    });
    li.append(nameSpan, metaSpan, del);
    ul.appendChild(li);
  }
}

els.exportBtn.addEventListener("click", () => {
  const blob = new Blob([store.exportJson()], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `scheiben-templates-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
});

els.importBtn.addEventListener("click", () => els.importFile.click());
els.importFile.addEventListener("change", async (e) => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  try {
    const text = await f.text();
    const res = store.importJson(text);
    renderTemplates();
    runMatchAgainstLibrary();
    const parts = [`${res.added} importiert`];
    if (res.skipped) parts.push(`${res.skipped} übersprungen`);
    alert(parts.join(", "));
  } catch (err) {
    alert("Import fehlgeschlagen: " + err.message);
  } finally {
    e.target.value = "";
  }
});

els.clearBtn.addEventListener("click", () => {
  if (!store.count) return;
  if (!confirm(`Alle ${store.count} Templates löschen?`)) return;
  store.clearUser();
  renderTemplates();
  runMatchAgainstLibrary();
});

// ---- Render loop ----

function loop() {
  rafHandle = requestAnimationFrame(loop);
  const mag = audio.readMagLin();
  if (!mag) return;
  // Live spectrum: convert to dB display (re-using the existing scratch path)
  const db = audio.freqDb; // freqDb populated by readMagLin
  drawSpectrum(els.spectrumCanvas, db, audio.sampleRate);
  waterfall.push(db, audio.sampleRate);

  const r = onset.process(mag, audio.sampleRate);
  if (r.capturing) {
    setStatus("erfasse Anschlag…", "capturing");
  }
}

// ---- helpers ----

function setStatus(text, cls) {
  els.status.textContent = text;
  els.status.className = "status " + (cls || "");
}

function fmtHz(f) {
  if (f >= 1000) return (f / 1000).toFixed(2) + " kHz";
  return Math.round(f) + " Hz";
}

function magToDb(mag) {
  const out = new Float32Array(mag.length);
  for (let i = 0; i < mag.length; i++) {
    out[i] = 20 * Math.log10(Math.max(1e-9, mag[i]));
  }
  return out;
}

function drawFrozenEmpty() {
  const { ctx, w, h } = setupCanvas(els.frozenCanvas);
  ctx.fillStyle = "#0a0d12";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#5b6571";
  ctx.font = "13px ui-monospace, monospace";
  ctx.fillText("Noch kein Anschlag erfasst.", 12, 24);
}

// ---- resize ----

let resizeRaf = 0;
window.addEventListener("resize", () => {
  if (resizeRaf) return;
  resizeRaf = requestAnimationFrame(() => {
    resizeRaf = 0;
    waterfall.resize();
    if (staged) renderStaged();
    else drawFrozenEmpty();
  });
});

// ---- boot ----

renderTemplates();
clearMatch();
drawFrozenEmpty();
