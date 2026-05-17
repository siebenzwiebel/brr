import { AudioInput } from "./audio.js";
import { drawSpectrum, Waterfall, setupCanvas, drawFluxMeter } from "./viz.js";
import { OnsetDetector } from "./onset.js";
import { TemplateStore, extractFeature, fileToThumbnailDataURL } from "./templates.js";
import { matchAgainstLibrary, matchLevel } from "./match.js";

const $ = (id) => document.getElementById(id);

// ---- element handles ------------------------------------------------------

const els = {
  micBtn: $("micBtn"),
  status: $("status"),
  sensitivity: $("sensitivity"),
  sensitivityVal: $("sensitivityVal"),
  fftSize: $("fftSize"),
  calibrateBtn: $("calibrateBtn"),
  liveInfo: $("liveInfo"),

  modeEnroll: $("modeEnroll"),
  modeIdentify: $("modeIdentify"),

  matchHero: $("matchHero"),
  heroLabel: $("heroLabel"),
  heroName: $("heroName"),
  heroScore: $("heroScore"),
  heroDetail: $("heroDetail"),
  heroThumb: $("heroThumb"),
  heroThumbPlaceholder: $("heroThumbPlaceholder"),
  heroClose: $("heroClose"),

  spectrumCanvas: $("spectrumCanvas"),
  fluxCanvas: $("fluxCanvas"),
  waterfallCanvas: $("waterfallCanvas"),
  frozenCanvas: $("frozenCanvas"),
  frozenInfo: $("frozenInfo"),
  frozenMeta: $("frozenMeta"),

  stagingPanel: $("stagingPanel"),
  stagingControls: $("stagingControls"),
  discPickWrap: $("discPickWrap"),
  discSelect: $("discSelect"),
  recName: $("recName"),
  saveBtn: $("saveBtn"),
  playBtn: $("playBtn"),
  discardBtn: $("discardBtn"),
  recHint: $("recHint"),

  sessionPanel: $("sessionPanel"),
  sessionList: $("sessionList"),
  sessionCount: $("sessionCount"),
  clearSessionBtn: $("clearSessionBtn"),

  matchTable: $("matchTable"),
  matchBanner: $("matchBanner"),
  matchHint: $("matchHint"),

  matchEmpty: $("matchEmpty"),

  search: $("search"),
  discList: $("discList"),
  emptyHint: $("emptyHint"),
  libCount: $("libCount"),
  exportBtn: $("exportBtn"),
  importBtn: $("importBtn"),
  importFile: $("importFile"),
  clearBtn: $("clearBtn"),
};

// ---- state ---------------------------------------------------------------

const audio = new AudioInput();
const onset = new OnsetDetector();
const store = new TemplateStore();
const waterfall = new Waterfall(els.waterfallCanvas);

let rafHandle = null;
let mode = "enroll";              // 'enroll' | 'identify'
let staged = null;                // { feature, mag, sampleRate, audio, t }
let session = [];                 // identify mode: { t, name, score, level, discId, feature, mag, sampleRate, audio }
let searchQuery = "";
let expandedDiscId = null;
let wakeLock = null;
let lastFluxState = { running: false };

// ---- mic ----------------------------------------------------------------

els.micBtn.addEventListener("click", async () => {
  if (audio.isRunning) await stopMic();
  else await startMic();
});

async function startMic() {
  setStatus("starte Mic …", "");
  try {
    const fft = parseInt(els.fftSize.value, 10);
    await audio.start(fft);
    onset.reset();
    onset.setSensitivity(parseFloat(els.sensitivity.value));
    requestWakeLock();
    setStatus("läuft", "on");
    els.micBtn.textContent = "Mikrofon stoppen";
    els.micBtn.classList.add("live");
    updateLiveInfo();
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
  releaseWakeLock();
  els.micBtn.textContent = "Mikrofon starten";
  els.micBtn.classList.remove("live");
  setStatus("gestoppt", "");
  lastFluxState = { running: false };
  drawFluxMeter(els.fluxCanvas, lastFluxState);
}

els.sensitivity.addEventListener("input", (e) => {
  const v = parseFloat(e.target.value);
  onset.setSensitivity(v);
  els.sensitivityVal.textContent = v.toFixed(1) + "σ";
});
els.sensitivityVal.textContent = parseFloat(els.sensitivity.value).toFixed(1) + "σ";

els.fftSize.addEventListener("change", (e) => {
  const v = parseInt(e.target.value, 10);
  audio.setFftSize(v);
  onset.reset();
  updateLiveInfo();
});

els.calibrateBtn.addEventListener("click", () => {
  if (!audio.isRunning) {
    setStatus("Bitte zuerst Mic starten.", "err");
    return;
  }
  onset.startCalibration(3000);
});

function updateLiveInfo() {
  if (!audio.isRunning) { els.liveInfo.textContent = ""; return; }
  els.liveInfo.textContent =
    `${audio.sampleRate} Hz · ${audio.fftSize} pt · Δf ${audio.binHz.toFixed(1)} Hz`;
}

// ---- wake lock ----------------------------------------------------------

async function requestWakeLock() {
  if (!("wakeLock" in navigator)) return;
  try {
    wakeLock = await navigator.wakeLock.request("screen");
    wakeLock.addEventListener("release", () => { wakeLock = null; });
  } catch {}
}
function releaseWakeLock() {
  if (wakeLock) { try { wakeLock.release(); } catch {} wakeLock = null; }
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && audio.isRunning && !wakeLock) {
    requestWakeLock();
  }
});

// ---- mode toggle --------------------------------------------------------

function setMode(next) {
  if (mode === next) return;
  mode = next;
  els.modeEnroll.classList.toggle("active", mode === "enroll");
  els.modeIdentify.classList.toggle("active", mode === "identify");
  els.modeEnroll.setAttribute("aria-selected", String(mode === "enroll"));
  els.modeIdentify.setAttribute("aria-selected", String(mode === "identify"));

  // Session panel visibility
  els.sessionPanel.hidden = mode !== "identify";
  // Staging controls: in identify mode we hide the save form; user can still save
  // by switching back to enroll. Keep play/discard. We just hide the disc picker
  // & save button.
  applyStagingMode();
}
els.modeEnroll.addEventListener("click", () => setMode("enroll"));
els.modeIdentify.addEventListener("click", () => setMode("identify"));

function applyStagingMode() {
  if (!staged) return;
  if (mode === "enroll") {
    els.discPickWrap.hidden = store.count === 0;
    els.recName.hidden = false;
    els.saveBtn.hidden = false;
  } else {
    els.discPickWrap.hidden = true;
    els.recName.hidden = true;
    els.saveBtn.hidden = true;
  }
}

// ---- onset capture ------------------------------------------------------

onset.onCapture = ({ mag, sampleRate }) => {
  const magCopy = new Float32Array(mag.length);
  magCopy.set(mag);
  const feature = extractFeature(magCopy, sampleRate);
  const audioSnap = audio.snapshotRing(1.2);

  staged = { feature, mag: magCopy, sampleRate, audio: audioSnap, t: Date.now() };
  renderStaged();
  const ranked = runMatch();

  // Identify-mode: push to session log
  if (mode === "identify" && ranked && ranked.length) {
    const top = ranked[0];
    session.unshift({
      t: Date.now(),
      name: top.disc.name,
      discId: top.disc.id,
      score: top.combined,
      level: matchLevel(top.combined),
      feature, mag: magCopy, sampleRate,
      audio: audioSnap,
      thumb: top.disc.photo || null,
    });
    if (session.length > 20) session.length = 20;
    renderSession();
  } else if (mode === "identify") {
    // No library: still log with "kein Match"
    session.unshift({
      t: Date.now(), name: "(noch keine Scheibe in der Bibliothek)",
      score: 0, level: "weak",
      feature, mag: magCopy, sampleRate, audio: audioSnap,
    });
    renderSession();
  }

  setStatus("Anschlag erkannt", "hit");
  els.stagingPanel.classList.remove("fresh");
  // re-trigger animation
  void els.stagingPanel.offsetWidth;
  els.stagingPanel.classList.add("fresh");

  setTimeout(() => audio.isRunning && setStatus("läuft", "on"), 900);

  // Scroll match into view on mobile
  if (window.innerWidth <= 1100 && mode === "identify") {
    els.matchHero.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
};

// ---- staging render -----------------------------------------------------

function renderStaged() {
  if (!staged) {
    els.frozenInfo.textContent = "noch nichts erfasst";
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
  els.frozenInfo.textContent = `${f.peaks.length} Peaks · ${audio.fftSize}-pt FFT`;
  els.frozenMeta.textContent = "Peaks: " + f.peaks
    .map((p) => `${fmtHz(p.freq)} (${(p.ampLin * 100).toFixed(0)}%, +${p.dbProm.toFixed(0)} dB)`)
    .join("  ·  ");
  els.stagingControls.hidden = false;
  els.recHint.textContent = "";
  populateDiscSelect();
  applyStagingMode();
  if (mode === "enroll" && !els.recName.hidden) {
    if (!els.recName.value) els.recName.focus();
  }
}

function drawFrozenEmpty() {
  const { ctx, w, h } = setupCanvas(els.frozenCanvas);
  ctx.fillStyle = "#0a0d12";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "rgba(230,237,243,0.45)";
  ctx.textAlign = "center";
  ctx.font = "24px ui-monospace, monospace";
  ctx.fillText("♪", w / 2, h / 2 - 8);
  ctx.font = "12px -apple-system, system-ui, sans-serif";
  ctx.fillText("Schlag eine Scheibe an,", w / 2, h / 2 + 18);
  ctx.fillStyle = "rgba(230,237,243,0.3)";
  ctx.fillText("der Anschlag erscheint hier.", w / 2, h / 2 + 36);
  ctx.textAlign = "start";
}

function drawIdleSpectrum() {
  // Show only a grid so the empty state doesn't look broken.
  const sr = audio.isRunning ? audio.sampleRate : 48000;
  const len = audio.isRunning ? audio.binCount : 2048;
  const empty = new Float32Array(len).fill(-110);
  drawSpectrum(els.spectrumCanvas, empty, sr);
}

function drawIdleWaterfall() {
  const sr = audio.isRunning ? audio.sampleRate : 48000;
  const len = audio.isRunning ? audio.binCount : 2048;
  const empty = new Float32Array(len).fill(-110);
  // Push the empty column a few times so the entire visible waterfall
  // is initialised with the dark color and the axis labels show.
  waterfall.push(empty, sr);
}

// ---- save flow ----------------------------------------------------------

function populateDiscSelect() {
  const sel = els.discSelect;
  const current = sel.value;
  sel.innerHTML = "";
  const newOpt = document.createElement("option");
  newOpt.value = "__new__";
  newOpt.textContent = "+ Neue Scheibe";
  sel.appendChild(newOpt);
  for (const d of store.all()) {
    const opt = document.createElement("option");
    opt.value = d.id;
    opt.textContent = `${d.name}  (${d.takes.length} Take${d.takes.length === 1 ? "" : "s"})`;
    sel.appendChild(opt);
  }
  // Try to keep selection if still valid
  if (current && [...sel.options].some((o) => o.value === current)) {
    sel.value = current;
  } else {
    sel.value = "__new__";
  }
  // Toggle name field
  toggleNameByDisc();
}

els.discSelect.addEventListener("change", toggleNameByDisc);
function toggleNameByDisc() {
  const isNew = els.discSelect.value === "__new__";
  els.recName.style.display = isNew ? "" : "none";
  if (!isNew) {
    const d = store.findById(els.discSelect.value);
    els.recHint.textContent = d ? `Wird als zusätzlicher Take zu "${d.name}" gespeichert.` : "";
  } else {
    els.recHint.textContent = "";
  }
}

els.saveBtn.addEventListener("click", () => {
  if (!staged) return;
  const sel = els.discSelect.value;
  try {
    if (sel === "__new__") {
      const name = els.recName.value.trim();
      if (!name) {
        els.recHint.textContent = "Bitte einen Namen für die Scheibe eingeben.";
        els.recName.focus();
        return;
      }
      const d = store.addDiscWithTake(name, staged.feature);
      els.recHint.textContent = `"${d.name}" angelegt.`;
      els.recName.value = "";
    } else {
      const d = store.findById(sel);
      if (!d) throw new Error("Scheibe nicht gefunden.");
      store.addTakeToDisc(d.id, staged.feature);
      els.recHint.textContent = `Take zu "${d.name}" hinzugefügt (jetzt ${d.takes.length}).`;
    }
    renderDiscList();
    populateDiscSelect();
    runMatch();
  } catch (e) {
    els.recHint.textContent = e.message || String(e);
  }
});

els.discardBtn.addEventListener("click", () => {
  staged = null;
  renderStaged();
  if (mode === "enroll") clearMatch();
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

// ---- match --------------------------------------------------------------

function runMatch() {
  if (!staged) { clearMatch(); return null; }
  const ranked = matchAgainstLibrary(staged.feature, store.all());
  renderMatchTable(ranked);
  renderHero(ranked);
  return ranked;
}

function renderMatchTable(ranked) {
  const tbody = els.matchTable.querySelector("tbody");
  tbody.innerHTML = "";
  if (!ranked.length) {
    els.matchHint.textContent = "Bibliothek leer";
    els.matchTable.hidden = true;
    els.matchEmpty.hidden = false;
    els.matchEmpty.textContent = "Bibliothek leer. Im Einlernen-Modus speichern, dann wird hier verglichen.";
    return;
  }
  els.matchTable.hidden = false;
  els.matchEmpty.hidden = true;
  const top = ranked[0];
  const topLevel = matchLevel(top.combined);
  els.matchHint.textContent = `${ranked.length} Scheibe${ranked.length === 1 ? "" : "n"}`;

  // Banner
  if (topLevel === "weak") {
    showBanner("Kein guter Treffer. Wenn das eine neue Scheibe ist: zum 'Einlernen'-Modus wechseln und speichern.", "weak");
  } else if (topLevel === "good") {
    showBanner(`Treffer: ${top.disc.name} (${pct(top.combined)})`, "good");
  } else {
    showBanner(`Wahrscheinlichster Treffer: ${top.disc.name} (${pct(top.combined)})`, "");
  }

  const shown = ranked.slice(0, 6);
  shown.forEach((r, i) => {
    const tr = document.createElement("tr");
    if (i === 0 && topLevel !== "weak") tr.classList.add("best");
    if (r.combined < 0.45) tr.classList.add("weak");

    const nameCell = document.createElement("td");
    const nm = document.createElement("span");
    nm.textContent = r.disc.name;
    nameCell.appendChild(nm);
    if (r.disc.takes.length > 1) {
      const badge = document.createElement("span");
      badge.className = "takes-badge";
      badge.style.marginLeft = "6px";
      badge.textContent = `${r.disc.takes.length}×`;
      nameCell.appendChild(badge);
    }
    const combCell = document.createElement("td");
    combCell.className = "num";
    combCell.innerHTML = scoreCell(r.combined);
    const pCell = document.createElement("td");
    pCell.className = "num";
    pCell.textContent = pct(r.peak);
    const cCell = document.createElement("td");
    cCell.className = "num";
    cCell.textContent = pct(r.cos);
    tr.append(nameCell, combCell, pCell, cCell);
    tbody.appendChild(tr);
  });

  // Overlay best template's peak markers when reasonable
  if (top && matchLevel(top.combined) !== "weak" && staged) {
    const dbDisplay = magToDb(staged.mag);
    drawSpectrum(els.frozenCanvas, dbDisplay, staged.sampleRate, {
      color: "#3fb950",
      peaks: staged.feature.peaks,
      templatePeaks: top.bestTake.peaks,
    });
  }
}

function clearMatch() {
  els.matchTable.querySelector("tbody").innerHTML = "";
  els.matchHint.textContent = "";
  els.matchBanner.hidden = true;
  els.matchHero.hidden = true;
  els.matchTable.hidden = true;
  els.matchEmpty.hidden = false;
  els.matchEmpty.textContent = "Noch kein Anschlag. Mikrofon starten und Scheibe anschlagen.";
}

function showBanner(text, level) {
  els.matchBanner.textContent = text;
  els.matchBanner.className = "match-banner " + (level || "");
  els.matchBanner.hidden = false;
}

function renderHero(ranked) {
  if (!ranked || !ranked.length) { els.matchHero.hidden = true; return; }
  const top = ranked[0];
  const level = matchLevel(top.combined);
  els.matchHero.className = "match-hero " + level;
  els.heroLabel.textContent = level === "good" ? "Treffer" : level === "ok" ? "Wahrscheinlich" : "Kein guter Treffer";
  els.heroName.textContent = top.disc.name;
  els.heroScore.textContent = pct(top.combined);
  els.heroDetail.textContent = `Peaks ${pct(top.peak)} · Spektrum ${pct(top.cos)}${top.disc.takes.length > 1 ? ` · ${top.disc.takes.length} Takes` : ""}`;
  if (top.disc.photo) {
    els.heroThumb.src = top.disc.photo;
    els.heroThumb.hidden = false;
    els.heroThumbPlaceholder.hidden = true;
  } else {
    els.heroThumb.hidden = true;
    els.heroThumbPlaceholder.hidden = false;
  }
  els.matchHero.hidden = false;
}

els.heroClose.addEventListener("click", () => {
  els.matchHero.hidden = true;
});

function scoreCell(s) {
  const pctNum = (s * 100).toFixed(0);
  const color = s >= 0.7 ? "var(--good)" : s < 0.45 ? "var(--warn)" : "var(--accent)";
  const w = Math.min(100, Math.max(2, s * 100));
  return `<span class="score-bar" style="--bar-w:${w}%; --bar-color:${color}"></span>${pctNum}%`;
}

function pct(s) { return (s * 100).toFixed(0) + "%"; }

// ---- session log --------------------------------------------------------

function renderSession() {
  const ul = els.sessionList;
  ul.innerHTML = "";
  els.sessionCount.textContent = `${session.length} Anschlag${session.length === 1 ? "" : "e"}`;
  for (const s of session) {
    const li = document.createElement("li");
    li.tabIndex = 0;
    const time = document.createElement("span");
    time.className = "session-time";
    time.textContent = fmtTime(s.t);
    const name = document.createElement("span");
    name.className = "session-name";
    name.textContent = s.name;
    const score = document.createElement("span");
    score.className = "session-score " + (s.level === "good" ? "good" : s.level === "weak" ? "weak" : "");
    score.textContent = pct(s.score);
    li.append(time, name, score);
    li.addEventListener("click", () => restoreSession(s));
    li.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); restoreSession(s); }
    });
    ul.appendChild(li);
  }
}

function restoreSession(s) {
  staged = { feature: s.feature, mag: s.mag, sampleRate: s.sampleRate, audio: s.audio, t: s.t };
  renderStaged();
  runMatch();
}

els.clearSessionBtn.addEventListener("click", () => {
  session = [];
  renderSession();
});

// ---- library ------------------------------------------------------------

els.search.addEventListener("input", (e) => {
  searchQuery = e.target.value;
  renderDiscList();
});

function renderDiscList() {
  const ul = els.discList;
  ul.innerHTML = "";
  const filtered = store.search(searchQuery);
  els.libCount.textContent = store.count
    ? `${store.count} Scheibe${store.count === 1 ? "" : "n"} · ${store.takeCount} Take${store.takeCount === 1 ? "" : "s"}`
    : "";
  els.emptyHint.hidden = store.count > 0;
  els.exportBtn.disabled = store.count === 0;
  els.clearBtn.disabled = store.count === 0;

  for (const d of filtered) {
    ul.appendChild(buildDiscItem(d));
  }
}

function buildDiscItem(d) {
  const li = document.createElement("li");
  li.className = "disc";
  if (expandedDiscId === d.id) li.classList.add("open");

  // Row
  const row = document.createElement("button");
  row.type = "button";
  row.className = "disc-row";
  row.setAttribute("aria-expanded", String(expandedDiscId === d.id));

  if (d.photo) {
    const img = document.createElement("img");
    img.className = "thumb";
    img.src = d.photo;
    img.alt = "";
    row.appendChild(img);
  } else {
    const ph = document.createElement("div");
    ph.className = "thumb placeholder";
    ph.textContent = "♪";
    row.appendChild(ph);
  }

  const name = document.createElement("span");
  name.className = "disc-name";
  name.textContent = d.name;
  row.appendChild(name);

  const takes = document.createElement("span");
  takes.className = "takes-badge";
  takes.textContent = d.takes.length + "×";
  row.appendChild(takes);

  const chev = document.createElement("span");
  chev.className = "chevron";
  chev.textContent = "⌄";
  row.appendChild(chev);

  row.addEventListener("click", () => {
    expandedDiscId = expandedDiscId === d.id ? null : d.id;
    renderDiscList();
  });
  li.appendChild(row);

  // Detail
  if (expandedDiscId === d.id) {
    li.appendChild(buildDiscDetail(d));
  }
  return li;
}

function buildDiscDetail(d) {
  const wrap = document.createElement("div");
  wrap.className = "disc-detail";

  // Rename
  const rename = document.createElement("input");
  rename.type = "text";
  rename.className = "rename";
  rename.value = d.name;
  rename.maxLength = 80;
  rename.addEventListener("change", () => {
    const v = rename.value.trim();
    if (v && v !== d.name) {
      store.rename(d.id, v);
      renderDiscList();
      runMatch();
    }
  });
  wrap.appendChild(rename);

  // Photo row
  const photoRow = document.createElement("div");
  photoRow.className = "photo-row";
  if (d.photo) {
    const img = document.createElement("img");
    img.className = "thumb";
    img.src = d.photo;
    img.alt = "";
    photoRow.appendChild(img);
  } else {
    const ph = document.createElement("div");
    ph.className = "thumb placeholder";
    ph.textContent = "♪";
    photoRow.appendChild(ph);
  }
  const photoActions = document.createElement("div");
  photoActions.className = "actions";
  const photoBtn = document.createElement("button");
  photoBtn.type = "button";
  photoBtn.className = "small";
  photoBtn.textContent = d.photo ? "Foto ersetzen" : "Foto hinzufügen";
  const photoFile = document.createElement("input");
  photoFile.type = "file";
  photoFile.accept = "image/*";
  photoFile.hidden = true;
  photoFile.addEventListener("change", async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try {
      const dataUrl = await fileToThumbnailDataURL(f);
      store.setPhoto(d.id, dataUrl);
      renderDiscList();
      runMatch();
    } catch (err) {
      alert("Foto konnte nicht verarbeitet werden: " + err.message);
    } finally {
      e.target.value = "";
    }
  });
  photoBtn.addEventListener("click", () => photoFile.click());
  photoActions.appendChild(photoBtn);
  if (d.photo) {
    const photoDel = document.createElement("button");
    photoDel.type = "button";
    photoDel.className = "small ghost";
    photoDel.textContent = "Foto entfernen";
    photoDel.addEventListener("click", () => {
      store.setPhoto(d.id, null);
      renderDiscList();
    });
    photoActions.appendChild(photoDel);
  }
  photoActions.appendChild(photoFile);
  photoRow.appendChild(photoActions);
  wrap.appendChild(photoRow);

  // Notes
  const notes = document.createElement("textarea");
  notes.className = "notes";
  notes.placeholder = "Notizen (z.B. Material, Maße, Anschlagspunkt)";
  notes.value = d.notes || "";
  notes.maxLength = 1000;
  notes.addEventListener("change", () => store.setNotes(d.id, notes.value));
  wrap.appendChild(notes);

  // Takes list
  if (d.takes.length) {
    const tlist = document.createElement("ul");
    tlist.className = "takes-list";
    for (const t of d.takes) {
      const tli = document.createElement("li");
      const meta = document.createElement("span");
      meta.textContent = fmtDate(t.createdAt) + " · " + t.peaks.length + "p · " + (t.sampleRate / 1000).toFixed(1) + "k";
      const del = document.createElement("button");
      del.type = "button";
      del.className = "del-icon";
      del.title = "Take löschen";
      del.textContent = "×";
      del.addEventListener("click", () => {
        if (d.takes.length === 1) {
          if (!confirm(`Das ist der einzige Take von "${d.name}". Scheibe komplett löschen?`)) return;
        }
        store.removeTake(d.id, t.id);
        if (store.findById(d.id)) renderDiscList();
        else { expandedDiscId = null; renderDiscList(); }
        runMatch();
      });
      tli.append(meta, del);
      tlist.appendChild(tli);
    }
    wrap.appendChild(tlist);
  }

  // Delete disc
  const delDisc = document.createElement("button");
  delDisc.type = "button";
  delDisc.className = "danger small del-disc-btn";
  delDisc.textContent = "Scheibe löschen";
  delDisc.addEventListener("click", () => {
    if (!confirm(`"${d.name}" mit ${d.takes.length} Take${d.takes.length === 1 ? "" : "s"} löschen?`)) return;
    store.removeDisc(d.id);
    expandedDiscId = null;
    renderDiscList();
    runMatch();
  });
  wrap.appendChild(delDisc);

  return wrap;
}

// ---- import / export ---------------------------------------------------

els.exportBtn.addEventListener("click", () => {
  const blob = new Blob([store.exportJson()], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `scheiben-${new Date().toISOString().slice(0, 10)}.json`;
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
    renderDiscList();
    runMatch();
    alert(`${res.added} Scheibe${res.added === 1 ? "" : "n"} importiert.`);
  } catch (err) {
    alert("Import fehlgeschlagen: " + err.message);
  } finally {
    e.target.value = "";
  }
});

els.clearBtn.addEventListener("click", () => {
  if (!store.count) return;
  if (!confirm(`Alle ${store.count} Scheiben (${store.takeCount} Takes) löschen?`)) return;
  store.clearAll();
  expandedDiscId = null;
  renderDiscList();
  runMatch();
});

// ---- main render loop --------------------------------------------------

function loop() {
  rafHandle = requestAnimationFrame(loop);
  const mag = audio.readMagLin();
  if (!mag) return;
  const db = audio.freqDb;
  drawSpectrum(els.spectrumCanvas, db, audio.sampleRate);
  waterfall.push(db, audio.sampleRate);

  const r = onset.process(mag, audio.sampleRate);
  lastFluxState = {
    running: true,
    flux: r.flux,
    baseline: r.baseline,
    std: r.std,
    threshold: onset.threshold,
    calibrating: r.calibrating,
  };
  drawFluxMeter(els.fluxCanvas, lastFluxState);

  if (r.calibrating) {
    setStatus("Kalibriere …", "calibrating");
  } else if (r.capturing) {
    setStatus("erfasse Anschlag …", "capturing");
  }
}

// ---- helpers -----------------------------------------------------------

function setStatus(text, cls) {
  els.status.textContent = text;
  els.status.className = "status " + (cls || "");
}
function fmtHz(f) { return f >= 1000 ? (f / 1000).toFixed(2) + " kHz" : Math.round(f) + " Hz"; }
function fmtTime(ms) {
  const d = new Date(ms);
  return d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}
function fmtDate(iso) {
  try { return new Date(iso).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }); }
  catch { return iso; }
}
function magToDb(mag) {
  const out = new Float32Array(mag.length);
  for (let i = 0; i < mag.length; i++) out[i] = 20 * Math.log10(Math.max(1e-9, mag[i]));
  return out;
}

// ---- resize ------------------------------------------------------------

let resizeRaf = 0;
window.addEventListener("resize", () => {
  if (resizeRaf) return;
  resizeRaf = requestAnimationFrame(() => {
    resizeRaf = 0;
    waterfall.resize();
    if (staged) renderStaged();
    else drawFrozenEmpty();
    drawFluxMeter(els.fluxCanvas, lastFluxState);
  });
});

// ---- boot --------------------------------------------------------------

renderDiscList();
clearMatch();
drawFrozenEmpty();
drawIdleSpectrum();
drawIdleWaterfall();
drawFluxMeter(els.fluxCanvas, lastFluxState);
applyStagingMode();
