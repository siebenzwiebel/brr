import { AudioInput } from "./audio.js";
import { drawSpectrum, Waterfall } from "./viz.js";
import { OnsetDetector } from "./onset.js";
import { TemplateStore, pickPeaks, magToLogSpec } from "./templates.js";
import { cosineScore, peakScore } from "./match.js";

const $ = (id) => document.getElementById(id);

const audio = new AudioInput();
const onset = new OnsetDetector();
const store = new TemplateStore();

const spectrumCanvas = $("spectrumCanvas");
const waterfallCanvas = $("waterfallCanvas");
const frozenCanvas = $("frozenCanvas");
const waterfall = new Waterfall(waterfallCanvas);

let pendingRecordName = null;       // if set, next captured spectrum is saved under this name
let lastCaptured = null;            // { mag, sampleRate, peaks, logSpec }
let rafHandle = null;

// --- UI wiring -----------------------------------------------------------

$("micBtn").addEventListener("click", async () => {
  if (audio.isRunning) {
    await audio.stop();
    cancelAnimationFrame(rafHandle);
    rafHandle = null;
    onset.reset();
    setStatus("gestoppt");
    $("micBtn").textContent = "Mikrofon starten";
    $("micBtn").classList.remove("recording");
    return;
  }
  try {
    const fft = parseInt($("fftSize").value, 10);
    await audio.start(fft);
    onset.setSensitivity(parseFloat($("sensitivity").value));
    setStatus("läuft", "on");
    $("micBtn").textContent = "Mikrofon stoppen";
    $("micBtn").classList.add("recording");
    $("liveInfo").textContent =
      `${audio.sampleRate} Hz · ${audio.fftSize} pt · Δf ≈ ${audio.binHz.toFixed(1)} Hz`;
    loop();
  } catch (e) {
    console.error(e);
    setStatus("Mic-Fehler: " + e.message, "err");
  }
});

$("sensitivity").addEventListener("input", (e) => {
  onset.setSensitivity(parseFloat(e.target.value));
});

$("fftSize").addEventListener("change", (e) => {
  const v = parseInt(e.target.value, 10);
  audio.setFftSize(v);
  onset.reset();
  if (audio.isRunning) {
    $("liveInfo").textContent =
      `${audio.sampleRate} Hz · ${audio.fftSize} pt · Δf ≈ ${audio.binHz.toFixed(1)} Hz`;
  }
});

$("recordBtn").addEventListener("click", () => {
  const name = $("recName").value.trim();
  if (!name) { $("recHint").textContent = "Bitte zuerst einen Namen eingeben."; return; }
  if (!audio.isRunning) { $("recHint").textContent = "Mikrofon zuerst starten."; return; }
  pendingRecordName = name;
  $("recHint").textContent = `Warte auf Anschlag für "${name}" …`;
});

$("exportBtn").addEventListener("click", () => {
  const blob = new Blob([store.exportJson()], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `templates-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

$("importBtn").addEventListener("click", () => $("importFile").click());
$("importFile").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const text = await f.text();
    store.importJson(text);
    renderTemplates();
  } catch (err) {
    alert("Import fehlgeschlagen: " + err.message);
  }
  e.target.value = "";
});

$("clearBtn").addEventListener("click", () => {
  if (!store.userTemplates.length) return;
  if (!confirm("Alle eigenen Templates löschen?")) return;
  store.clearUser();
  renderTemplates();
});

// --- Onset capture handler ----------------------------------------------

onset.onCapture = ({ mag, sampleRate }) => {
  const peaks = pickPeaks(mag, sampleRate);
  const logSpec = magToLogSpec(mag, sampleRate);
  lastCaptured = { mag, sampleRate, peaks, logSpec };

  drawSpectrum(frozenCanvas, magToDb(mag), sampleRate, { color: "#3fb950", peaks });
  $("frozenInfo").textContent = `(${peaks.length} Peaks erkannt)`;
  $("frozenMeta").textContent = "Peaks: " + peaks.map(p => fmtHz(p.freq) + ` (${(p.amp * 100).toFixed(0)}%)`).join(", ");

  if (pendingRecordName) {
    store.add(pendingRecordName, { mag, sampleRate });
    $("recHint").textContent = `"${pendingRecordName}" gespeichert.`;
    pendingRecordName = null;
    $("recName").value = "";
    renderTemplates();
  } else {
    runMatch(peaks, logSpec);
  }
  setStatus("Anschlag erkannt", "hit");
  setTimeout(() => audio.isRunning && setStatus("läuft", "on"), 800);
};

function runMatch(peaks, logSpec) {
  const rows = [];
  for (const t of store.all()) {
    const pScore = peakScore(peaks, t.peaks);
    const cScore = cosineScore(logSpec, t.logSpec);
    rows.push({ t, pScore, cScore, combined: 0.5 * (pScore + cScore) });
  }
  rows.sort((a, b) => b.combined - a.combined);
  const tbody = $("matchTable").querySelector("tbody");
  tbody.innerHTML = "";
  rows.forEach((r, i) => {
    const tr = document.createElement("tr");
    if (i === 0) tr.classList.add("best");
    tr.innerHTML = `
      <td>${escapeHtml(r.t.name)} <span class="tag ${r.t.source === "user" ? "user" : ""}">${r.t.source}</span></td>
      <td class="score">${scoreCell(r.pScore)}</td>
      <td class="score">${scoreCell(r.cScore)}</td>`;
    tbody.appendChild(tr);
  });
}

function scoreCell(s) {
  const pct = (s * 100).toFixed(0);
  const w = Math.max(2, Math.round(s * 60));
  return `<span class="bar" style="width:${w}px"></span>${pct}%`;
}

// --- Render templates list ----------------------------------------------

function renderTemplates() {
  const ul = $("templateList");
  ul.innerHTML = "";
  for (const t of store.all()) {
    const li = document.createElement("li");
    const tag = t.source === "user" ? "user" : "default";
    const tagClass = t.source === "user" ? "tag user" : "tag";
    li.innerHTML = `
      <span class="name" title="${escapeHtml(t.name)}">${escapeHtml(t.name)}</span>
      <span class="${tagClass}">${tag}</span>
      ${t.source === "user" ? `<button class="del" data-id="${t.id}" title="löschen">×</button>` : ""}`;
    ul.appendChild(li);
  }
  ul.querySelectorAll(".del").forEach(b => {
    b.addEventListener("click", () => {
      store.remove(b.dataset.id);
      renderTemplates();
    });
  });
}
renderTemplates();

// --- Main render loop ----------------------------------------------------

function loop() {
  rafHandle = requestAnimationFrame(loop);
  const db = audio.readSpectrumDb();
  if (!db) return;
  drawSpectrum(spectrumCanvas, db, audio.sampleRate);
  waterfall.push(db, audio.sampleRate);
  onset.process(db, audio.sampleRate);
}

// --- helpers -------------------------------------------------------------

function setStatus(text, cls = "") {
  const el = $("status");
  el.textContent = text;
  el.className = "status " + cls;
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

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
}

// Initial frozen-canvas placeholder
(function initFrozen() {
  const ctx = frozenCanvas.getContext("2d");
  ctx.fillStyle = "#0a0d12";
  ctx.fillRect(0, 0, frozenCanvas.width, frozenCanvas.height);
  ctx.fillStyle = "#5b6571";
  ctx.font = "13px ui-monospace, monospace";
  ctx.fillText("Noch kein Anschlag erfasst.", 12, 24);
})();
