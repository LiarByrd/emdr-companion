/* EMDR Companion, main app shell, console, status hub, audio wiring */

const { useState, useRef, useEffect, useCallback } = React;

const SOURCE_LABEL = { youtube: "YouTube", spotify: "Spotify", audio: "Music", link: "Link", bed: "Ambient" };

// Story customization: the journey ships as a worked example, but every stage's
// name and meaning is editable and persisted, so it can be repurposed for anyone.
const STORY_CUSTOM_KEY = "emdr.story.custom.v1";
function loadStoryCustom() { try { return JSON.parse(localStorage.getItem(STORY_CUSTOM_KEY)) || {}; } catch (e) { return {}; } }
function saveStoryCustom(map) { try { localStorage.setItem(STORY_CUSTOM_KEY, JSON.stringify(map)); } catch (e) {} }
(function applyStoryCustom() {
  const c = loadStoryCustom();
  (window.MOODS_STORY || []).forEach((m) => {
    if (m._label0 == null) { m._label0 = m.label; m._subtitle0 = m.subtitle; m._desc0 = (m.desc || []).slice(); }
    const o = c[m.id];
    if (o) { if (o.label) m.label = o.label; if (o.subtitle != null) m.subtitle = o.subtitle; if (o.desc != null) m.desc = o.desc; }
  });
})();

// Default assignments per mode. Story = the journey tracks; Emotions = synth beds.
const STORY_DEFAULTS = Object.fromEntries(
  (window.MOODS_STORY || []).map((m) => [m.id, {
    type: "file",
    url: (window.__AUDIO && window.__AUDIO[m.id]) || m.track.file,
    name: m.track.name, artist: m.track.artist, source: "audio",
  }])
);
const EMOTION_DEFAULTS = Object.fromEntries(
  Object.entries(window.BEDS || {}).map(([id, b]) => [id, { type: "bed", bed: id, name: b.name, source: "bed" }])
);
const DEFAULTS = { story: STORY_DEFAULTS, emotions: EMOTION_DEFAULTS };
const STORE_KEY = { story: "emdr.assign.story.v1", emotions: "emdr.assign.emotions.v1" };

// Persist per-mode choices (best-effort). Uploaded blob URLs can't survive reload, so skip them.
function loadAssignments(mode) {
  const base = DEFAULTS[mode] || {};
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY[mode]));
    if (s && typeof s === "object") return { ...base, ...s };
  } catch (e) {}
  return { ...base };
}
function persistAssignments(mode, assignments) {
  try {
    const out = {};
    for (const [id, a] of Object.entries(assignments)) {
      if (a && a.type === "file" && a.url && a.url.startsWith("blob:")) continue;
      out[id] = a;
    }
    localStorage.setItem(STORE_KEY[mode], JSON.stringify(out));
  } catch (e) {}
}

// Pace / width presets. The journey runs gentle by default but can swing wide.
const PRESETS = [
  { id: "settle", label: "Settle", rate: 0.4, width: 0.8 },
  { id: "gentle", label: "Gentle", rate: 0.6, width: 0.92 },
  { id: "wide",   label: "Wide",   rate: 0.9, width: 1.0 },
];

// Match a dropped/picked file to a journey stage by filename keywords.
const FILE_MATCH = [
  ["chanting", ["fortuna", "orff", "chant"]],
  ["majestic", ["arrival", "birds", "cinematic", "majestic"]],
  ["sad", ["elegy", "cassidy", "gerrard"]],
  ["longing", ["dawn", "marianelli", "longing"]],
  ["lyric", ["ludlow", "horner", "lyric"]],
  ["jumping", ["clubbed", "dougan", "jump"]],
  ["joyful", ["walking", "dream", "hutchings", "joyful"]],
  ["warm", ["awake", "tycho", "warm"]],
];
function matchStage(filename) {
  const n = (filename || "").toLowerCase();
  for (const [id, keys] of FILE_MATCH) if (keys.some((k) => n.includes(k))) return id;
  return null;
}
const isFileProtocol = (typeof location !== "undefined" && location.protocol === "file:");

// Gather files from a drop, traversing dropped folders (webkitGetAsEntry) so a whole
// folder can be dropped. Falls back to the flat file list where entries aren't supported.
async function gatherDropFiles(dataTransfer) {
  const items = dataTransfer && dataTransfer.items;
  if (!items || !items.length || !(items[0].webkitGetAsEntry || items[0].getAsEntry)) {
    return dataTransfer ? dataTransfer.files : [];
  }
  const entries = [];
  for (let i = 0; i < items.length; i++) {
    const entry = items[i].webkitGetAsEntry ? items[i].webkitGetAsEntry() : null;
    if (entry) entries.push(entry);
  }
  const out = [];
  const readDir = (dirReader) => new Promise((res) => {
    const all = [];
    const step = () => dirReader.readEntries((batch) => {
      if (!batch.length) { res(all); return; }
      all.push(...batch); step();
    }, () => res(all));
    step();
  });
  const walk = async (entry) => {
    if (entry.isFile) {
      await new Promise((res) => entry.file((f) => { out.push(f); res(); }, () => res()));
    } else if (entry.isDirectory) {
      const kids = await readDir(entry.createReader());
      for (const k of kids) await walk(k);
    }
  };
  for (const e of entries) await walk(e);
  return out.length ? out : (dataTransfer ? dataTransfer.files : []);
}

// --- Local persistence of loaded audio via IndexedDB (survives reload & mode switch, offline) ---
const IDB_NAME = "emdr-companion", IDB_STORE = "tracks", IDB_LIB = "library";
function idbOpen() {
  return new Promise((res, rej) => {
    try {
      const r = indexedDB.open(IDB_NAME, 2);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
        if (!db.objectStoreNames.contains(IDB_LIB)) db.createObjectStore(IDB_LIB);
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    } catch (e) { rej(e); }
  });
}
// Library store: every loaded track lives here once, keyed by its own id.
async function idbLibPut(item) { // { id, name, blob }
  try { const db = await idbOpen(); const tx = db.transaction(IDB_LIB, "readwrite"); tx.objectStore(IDB_LIB).put(item, item.id);
    return await new Promise((res) => { tx.oncomplete = () => res(true); tx.onerror = () => res(false); }); } catch (e) { return false; }
}
async function idbLibAll() {
  try { const db = await idbOpen(); const tx = db.transaction(IDB_LIB, "readonly"); const st = tx.objectStore(IDB_LIB);
    return await new Promise((res) => { const rq = st.getAll(); rq.onsuccess = () => res(rq.result || []); rq.onerror = () => res([]); }); } catch (e) { return []; }
}
async function idbLibDelete(id) {
  try { const db = await idbOpen(); const tx = db.transaction(IDB_LIB, "readwrite"); tx.objectStore(IDB_LIB).delete(id);
    return await new Promise((res) => { tx.oncomplete = () => res(true); tx.onerror = () => res(false); }); } catch (e) { return false; }
}
// Which library track is assigned to each slot, per mode (stored as ids, blobs resolve from the library).
function loadAssignMap(mode) { try { return JSON.parse(localStorage.getItem("emdr.assignMap." + mode + ".v1")) || {}; } catch (e) { return {}; } }
function saveAssignMap(mode, map) { try { localStorage.setItem("emdr.assignMap." + mode + ".v1", JSON.stringify(map)); } catch (e) {} }
// A slot may hold several library tracks with one active. Normalises legacy single-id values.
function normSlot(v) {
  if (!v) return null;
  if (typeof v === "string") return { ids: [v], active: v };
  const ids = Array.isArray(v.ids) ? v.ids.slice() : [];
  return { ids, active: (v.active && ids.includes(v.active)) ? v.active : (ids[0] || null) };
}
async function idbSaveTracks(map) { // map: { stageId: { blob, name } }
  try {
    const db = await idbOpen();
    const tx = db.transaction(IDB_STORE, "readwrite");
    const st = tx.objectStore(IDB_STORE);
    for (const [id, v] of Object.entries(map)) st.put(v, id);
    return await new Promise((res) => { tx.oncomplete = () => res(true); tx.onerror = () => res(false); });
  } catch (e) { return false; }
}
async function idbLoadTracks() {
  try {
    const db = await idbOpen();
    const tx = db.transaction(IDB_STORE, "readonly");
    const st = tx.objectStore(IDB_STORE);
    const keys = await new Promise((res) => { const rq = st.getAllKeys(); rq.onsuccess = () => res(rq.result); rq.onerror = () => res([]); });
    const vals = await new Promise((res) => { const rq = st.getAll(); rq.onsuccess = () => res(rq.result); rq.onerror = () => res([]); });
    const out = {};
    keys.forEach((k, i) => { out[k] = vals[i]; });
    return out;
  } catch (e) { return {}; }
}
async function idbClearTracks() {
  try {
    const db = await idbOpen();
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).clear();
    return await new Promise((res) => { tx.oncomplete = () => res(true); tx.onerror = () => res(false); });
  } catch (e) { return false; }
}

// Minimal in-browser ZIP reader (STORED + DEFLATE via native DecompressionStream).
// Returns audio entries as File objects. Works offline.
async function unzipAudio(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const dv = new DataView(buf.buffer);
  let i = buf.length - 22;
  for (; i >= 0; i--) { if (dv.getUint32(i, true) === 0x06054b50) break; }
  if (i < 0) return [];
  const cdOffset = dv.getUint32(i + 16, true);
  const cdCount = dv.getUint16(i + 10, true);
  const out = [];
  let p = cdOffset;
  for (let n = 0; n < cdCount; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const compSize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const localOffset = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (/\/$/.test(name)) continue;
    if (!/\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(name)) continue;
    const lhNameLen = dv.getUint16(localOffset + 26, true);
    const lhExtraLen = dv.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lhNameLen + lhExtraLen;
    const comp = buf.subarray(dataStart, dataStart + compSize);
    let bytes;
    if (method === 0) bytes = comp;
    else if (method === 8 && typeof DecompressionStream !== "undefined") {
      const ds = new DecompressionStream("deflate-raw");
      const blob = await new Response(new Blob([comp]).stream().pipeThrough(ds)).blob();
      bytes = new Uint8Array(await blob.arrayBuffer());
    } else continue;
    out.push(new File([bytes], name.split("/").pop(), { type: "audio/mpeg" }));
  }
  return out;
}

function fmtTime(s) {
  const m = Math.floor(s / 60), ss = s % 60;
  return `${m}:${String(ss).padStart(2, "0")}`;
}

const TWEAK_DEFAULTS = /*EDITMODE-BEGIN*/{
  "theme": "dark",
  "motion": "breathing",
  "readout": "hz",
  "orbColor": "match"
}/*EDITMODE-END*/;

// Orb colour presets. "match" follows the active emotion's hue; the rest are fixed.
const ORB_COLORS = {
  white: { hue: 255, c: 0.012 },
  blue:  { hue: 250, c: 0.085 },
  teal:  { hue: 195, c: 0.085 },
  amber: { hue: 78,  c: 0.10 },
  mauve: { hue: 320, c: 0.08 },
};
const ORB_COLOR_OPTIONS = [
  { value: "match", label: "Match wheel" },
  { value: "white", label: "Soft white" },
  { value: "blue",  label: "Calm blue" },
  { value: "teal",  label: "Teal" },
  { value: "amber", label: "Warm amber" },
  { value: "mauve", label: "Mauve" },
];

function App() {
  const [t, setTweak] = useTweaks(TWEAK_DEFAULTS);

  const engineRef = useRef(null);
  if (!engineRef.current && window.BilateralEngine) { engineRef.current = new window.BilateralEngine(); window.__engine = engineRef.current; }
  const engine = engineRef.current;
  const orbRef = useRef(null);
  const fsOrbRef = useRef(null);
  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);
  const modeStateRef = useRef({});      // in-session assignments per mode
  const storyAssignRef = useRef(null);  // last known story assignments (incl. loaded blobs)
  const [filesLoaded, setFilesLoaded] = useState(false);
  const [matching, setMatching] = useState(false);
  const [bpm, setBpm] = useState(null);
  // sequence (advanced playlist)
  const [seqOpen, setSeqOpen] = useState(false);
  const [sequence, setSequence] = useState(() => { try { const a = JSON.parse(localStorage.getItem("emdr.sequence.v1")) || []; return a.map(window.normalizeStep).filter(Boolean); } catch (e) { return []; } });
  const [seqRunning, setSeqRunning] = useState(false);
  const [seqIndex, setSeqIndex] = useState(0);
  const [savedSeqs, setSavedSeqs] = useState(() => { try { return JSON.parse(localStorage.getItem("emdr.sequences.saved.v1")) || []; } catch (e) { return []; } });
  const [library, setLibrary] = useState([]);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [storyEditorOpen, setStoryEditorOpen] = useState(false);
  const [orbGlow, setOrbGlow] = useState(() => { const v = parseFloat(localStorage.getItem("emdr.orbGlow")); return isNaN(v) ? 1 : v; });
  const [orbMove, setOrbMove] = useState(() => localStorage.getItem("emdr.orbMove") || "slide");
  const [orbSettingsOpen, setOrbSettingsOpen] = useState(false);
  const [draggingLib, setDraggingLib] = useState(null);
  const [startHint, setStartHint] = useState(null);
  useEffect(() => { try { localStorage.setItem("emdr.orbGlow", String(orbGlow)); } catch (e) {} }, [orbGlow]);
  useEffect(() => { try { localStorage.setItem("emdr.orbMove", orbMove); } catch (e) {} }, [orbMove]);
  const dispPosRef = useRef(0);
  const saveNamedSequence = useCallback((name) => {
    const nm = (name || "").trim() || `Sequence ${new Date().toLocaleDateString()}`;
    setSavedSeqs((prev) => {
      const steps = sequence.map((s) => ({ ...s }));
      const existing = prev.findIndex((x) => x.name.toLowerCase() === nm.toLowerCase());
      const entry = { id: existing >= 0 ? prev[existing].id : Math.random().toString(36).slice(2, 9), name: nm, steps };
      const next = existing >= 0 ? prev.map((x, i) => (i === existing ? entry : x)) : [...prev, entry];
      try { localStorage.setItem("emdr.sequences.saved.v1", JSON.stringify(next)); } catch (e) {}
      return next;
    });
  }, [sequence]);
  const loadNamedSequence = useCallback((id) => {
    const found = savedSeqs.find((x) => x.id === id);
    if (found) setSequence(found.steps.map(window.normalizeStep).filter(Boolean));
  }, [savedSeqs]);
  const deleteNamedSequence = useCallback((id) => {
    setSavedSeqs((prev) => { const next = prev.filter((x) => x.id !== id); try { localStorage.setItem("emdr.sequences.saved.v1", JSON.stringify(next)); } catch (e) {} return next; });
  }, []);
  const [durations, setDurations] = useState({}); // stageId -> seconds (from loaded tracks)
  const [exporting, setExporting] = useState(null);
  const secondsRef = useRef(0);
  const setsRef = useRef(0);
  const stepStartRef = useRef({ sec: 0, sets: 0 });
  // live mirrors of the params so the sequence tween reads fresh values
  const rateRef = useRef(0.6); const widthRef = useRef(0.92); const volRef = useRef(0.8);
  const tweenRaf = useRef(null);
  const [dragOver, setDragOver] = useState(false);

  const [mode, setMode] = useState(() => { try { return localStorage.getItem("emdr.mode") || "story"; } catch (e) { return "story"; } });
  const [customTick, setCustomTick] = useState(0);
  const MOODS = mode === "story" ? (window.MOODS_STORY || []).map((m) => m) : (window.MOODS_EMOTIONS || []);
  const [assignments, setAssignments] = useState(() => loadAssignments(mode));
  const [activeId, setActiveId] = useState(null);
  const [running, setRunning] = useState(false);
  const [rate, setRate] = useState(0.6);
  const [width, setWidth] = useState(0.92);
  const [source, setSource] = useState("music"); // 'music' | 'tone', only one pans
  const [toneVol, setToneVol] = useState(0.5);
  const [toneFreq, setToneFreq] = useState(() => { const v = parseFloat(localStorage.getItem("emdr.toneFreq")); return isNaN(v) ? 174.61 : v; });
  const [musicLevel, setMusicLevel] = useState(0.7);
  const [masterVol, setMasterVol] = useState(0.8);
  const [modalMood, setModalMood] = useState(null);
  const [specOpen, setSpecOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [sets, setSets] = useState(0);
  const [fs, setFs] = useState(false);
  const [fsIdle, setFsIdle] = useState(false);
  const [progress, setProgress] = useState({ cur: 0, dur: 0 });
  const fsIdleTimer = useRef(null);

  // theme
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", t.theme);
    document.documentElement.setAttribute("data-motion", t.motion);
  }, [t.theme, t.motion]);

  // restore the LIBRARY + slot assignments from IndexedDB/localStorage on first mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const items = await idbLibAll();
      if (cancelled || !items.length) return;
      const lib = items.map((v) => ({ id: v.id, name: v.name, url: URL.createObjectURL(v.blob), suggested: v.suggested || matchStage(v.name) }));
      const byId = {}; lib.forEach((x) => { byId[x.id] = x; });
      setLibrary(lib);
      setFilesLoaded(true);
      // resolve each mode's slot map (active track) into assignment entries
      ["story", "emotions"].forEach((sm) => {
        const map = loadAssignMap(sm);
        const base = loadAssignments(sm);
        const resolved = { ...base };
        for (const [slot, v] of Object.entries(map)) {
          const cur = normSlot(v);
          const it = cur && cur.active ? byId[cur.active] : null;
          if (it) resolved[slot] = { type: "file", url: it.url, name: it.name, source: "audio", libId: cur.active, candidates: cur.ids.slice() };
        }
        modeStateRef.current[sm] = resolved;
        if (sm === "story") storyAssignRef.current = resolved;
        setMode((cur) => { if (cur === sm) setAssignments(resolved); return cur; });
      });
    })();
    return () => { cancelled = true; };
  }, []);
  // engine callbacks (set-count + progress only; the orb is driven separately below)
  useEffect(() => {
    if (!engine) return;
    engine.onSet = () => setSets((s) => s + 1);
    engine.onProgress = (cur, dur) => setProgress({ cur, dur });
  }, [engine]);

  // Drive the orb from its OWN animation loop that reads the live pan signal every
  // frame, so the orb's left-right motion ALWAYS matches the audio pace exactly,
  // independent of the engine's internal loop. Centred when not playing.
  useEffect(() => {
    if (!engine) return;
    const centre = () => {
      if (orbRef.current) { orbRef.current.setAttribute("transform", "translate(300 300)"); orbRef.current.style.setProperty("--amp", "0"); }
      if (fsOrbRef.current) { fsOrbRef.current.style.transform = "translate(-50%, -50%)"; fsOrbRef.current.style.setProperty("--amp", "0"); }
    };
    if (!running) { centre(); dispPosRef.current = 0; return; }
    const buf = engine.panAnalyser ? new Float32Array(engine.panAnalyser.fftSize) : null;
    let raf;
    const tick = () => {
      let pos = 0;
      if (engine.panAnalyser && buf) {
        engine.panAnalyser.getFloatTimeDomainData(buf);
        const measured = buf[buf.length - 1];           // most recent pan sample
        pos = engine.panScale ? measured / engine.panScale : measured; // -> [-width, width]
      }
      const w = engine.width || 0;
      let shown = pos;
      if (orbMove === "blink") {
        // snap to whichever side the cue is on (discrete L/R alternation, no sliding)
        shown = Math.abs(pos) < 0.04 ? dispPosRef.current : Math.sign(pos) * w;
        dispPosRef.current = shown;
      } else {
        // light smoothing so the glide reads silky, not stepped (keeps the same frequency)
        dispPosRef.current += (pos - dispPosRef.current) * 0.45;
        shown = dispPosRef.current;
      }
      const amp = w > 0 ? Math.min(1, Math.abs(shown) / w) : 0;
      if (orbRef.current) {
        orbRef.current.setAttribute("transform", `translate(${300 + shown * 130} 300)`);
        orbRef.current.style.setProperty("--amp", amp.toFixed(3));
      }
      if (fsOrbRef.current) {
        const half = Math.max(40, window.innerWidth / 2 - 90);
        fsOrbRef.current.style.transform = `translate(-50%, -50%) translateX(${shown * half}px)`;
        fsOrbRef.current.style.setProperty("--amp", amp.toFixed(3));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [engine, running, orbMove]);

  // apply glow level to both orbs
  useEffect(() => {
    document.documentElement.style.setProperty("--orb-glow", String(orbGlow));
  }, [orbGlow]);

  // keep refs in sync for the sequencer runtime (avoids stale closures)
  useEffect(() => { secondsRef.current = seconds; }, [seconds]);
  useEffect(() => { setsRef.current = sets; }, [sets]);
  useEffect(() => { try { localStorage.setItem("emdr.sequence.v1", JSON.stringify(sequence)); } catch (e) {} }, [sequence]);

  // push params to engine
  useEffect(() => { engine && engine.setRate(rate); }, [rate, engine]);
  useEffect(() => { engine && engine.setWidth(width); }, [width, engine]);
  useEffect(() => { engine && engine.setToneVolume(toneVol); }, [toneVol, engine]);
  useEffect(() => { engine && engine.setToneFreq(toneFreq); try { localStorage.setItem("emdr.toneFreq", String(toneFreq)); } catch (e) {} }, [toneFreq, engine]);
  useEffect(() => { engine && engine.setBedLevel(musicLevel); }, [musicLevel, engine]);
  useEffect(() => { engine && engine.setMasterVolume(masterVol); }, [masterVol, engine]);

  // session timer
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [running]);

  // persist the per-mode track choices
  useEffect(() => { persistAssignments(mode, assignments); }, [mode, assignments]);

  // keep param refs mirrored for the sequence tween
  useEffect(() => { rateRef.current = rate; }, [rate]);
  useEffect(() => { widthRef.current = width; }, [width]);
  useEffect(() => { volRef.current = masterVol; }, [masterVol]);

  // fullscreen focus mode
  const pokeFs = useCallback(() => {
    setFsIdle(false);
    if (fsIdleTimer.current) clearTimeout(fsIdleTimer.current);
    fsIdleTimer.current = setTimeout(() => setFsIdle(true), 2800);
  }, []);
  const enterFs = useCallback(async () => {
    setFs(true);
    pokeFs();
    const el = document.documentElement;
    const req = el.requestFullscreen || el.webkitRequestFullscreen || el.mozRequestFullScreen || el.msRequestFullscreen;
    try { if (req) await req.call(el, { navigationUI: "hide" }); } catch (e) {
      try { if (req) await req.call(el); } catch (e2) {}
    }
  }, [pokeFs]);
  const exitFs = useCallback(async () => {
    setFs(false);
    const ex = document.exitFullscreen || document.webkitExitFullscreen || document.mozCancelFullScreen || document.msExitFullscreen;
    try { if ((document.fullscreenElement || document.webkitFullscreenElement) && ex) await ex.call(document); } catch (e) {}
  }, []);
  useEffect(() => {
    let wasFull = false;
    const h = () => {
      const isFull = !!document.fullscreenElement;
      if (wasFull && !isFull) setFs(false); // only close when leaving real fullscreen
      wasFull = isFull;
    };
    document.addEventListener("fullscreenchange", h);
    return () => document.removeEventListener("fullscreenchange", h);
  }, []);
  useEffect(() => {
    if (!fs) return;
    const onKey = (e) => { if (e.key === "Escape") exitFs(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fs, exitFs]);

  useEffect(() => {
    if (fs) { pokeFs(); }
    else { setFsIdle(false); if (fsIdleTimer.current) clearTimeout(fsIdleTimer.current); }
  }, [fs, pokeFs]);

  const activeMood = MOODS.find((m) => m.id === activeId);
  const activeAnchor = activeId ? assignments[activeId] : null;
  const activePlayable = activeAnchor && (activeAnchor.type === "bed" || activeAnchor.type === "file");
  // Pure tone is generic, not linked to any emotion. Music needs a playable anchor;
  // a link-only state falls back to the tone.
  const effSource = source === "tone" ? "tone"
                  : (activeAnchor && !activePlayable) ? "tone" : "music";
  const isTone = source === "tone";
  const wheelActiveId = isTone ? null : activeId;
  const canStart = isTone || !!activeId;
  const activePreset = PRESETS.find((p) => Math.abs(p.rate - rate) < 1e-6 && Math.abs(p.width - width) < 1e-6);

  // keep the engine's source in sync with the UI + what's actually playable
  useEffect(() => { engine && engine.setSource(effSource); }, [effSource, engine]);

  // orb colour, "match" follows the active emotion, otherwise a fixed preset
  useEffect(() => {
    const root = document.documentElement;
    let hue, c;
    if (t.orbColor === "match") {
      hue = (!isTone && activeMood) ? activeMood.hue : 250;
      c = (!isTone && activeMood) ? 0.07 : 0.04;
    } else {
      const o = ORB_COLORS[t.orbColor] || ORB_COLORS.white;
      hue = o.hue; c = o.c;
    }
    root.style.setProperty("--orb-hue", hue);
    root.style.setProperty("--orb-c", c);
  }, [t.orbColor, activeMood, isTone]);

  const applyPreset = (p) => { setRate(p.rate); setWidth(p.width); };

  // Match the pace to the music's tempo. Detects BPM, then sets a calm pace of one
  // full L<->R sweep per two beats (halved/doubled to stay in the gentle 0.25-2.0 Hz band).
  const matchTempo = async () => {
    const a = activeId ? assignments[activeId] : null;
    const src = a && a.type === "file" ? a.url : null;
    if (!src || matching) return;
    setMatching(true); setBpm(null);
    const detected = await engine.detectBPM(src);
    setMatching(false);
    if (!detected) { setBpm("?"); return; }
    setBpm(detected);
    let hz = detected / 120;
    while (hz > 1.1) hz /= 2;
    while (hz < 0.25) hz *= 2;
    setRate(Math.min(2, Math.max(0.25, +hz.toFixed(2))));
  };

  // ---- sequence runtime ----
  // Smoothly glide pace/width/volume to a step's settings (so the console sliders
  // slide to the new values instead of jumping) over the crossfade duration.
  const tweenParams = useCallback((to, dur) => {
    if (tweenRaf.current) cancelAnimationFrame(tweenRaf.current);
    const from = { rate: rateRef.current, width: widthRef.current, vol: volRef.current };
    const t0 = performance.now();
    const ms = Math.max(150, (dur || 0) * 1000);
    const stepFn = () => {
      const k = Math.min(1, (performance.now() - t0) / ms);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; // easeInOutQuad
      const r = from.rate + (to.rate - from.rate) * e;
      const w = from.width + (to.width - from.width) * e;
      const v = from.vol + (to.vol - from.vol) * e;
      rateRef.current = r; widthRef.current = w; volRef.current = v;
      setRate(r); setWidth(w); setMasterVol(v);
      engine.setRate(r); engine.setWidth(w); engine.setMasterVolume(v);
      if (k < 1) tweenRaf.current = requestAnimationFrame(stepFn);
    };
    tweenRaf.current = requestAnimationFrame(stepFn);
  }, [engine]);

  const setParamsNow = useCallback((step) => {
    if (tweenRaf.current) cancelAnimationFrame(tweenRaf.current);
    rateRef.current = step.rate; widthRef.current = step.width; volRef.current = step.vol;
    setRate(step.rate); setWidth(step.width); setMasterVol(step.vol);
    engine.setRate(step.rate); engine.setWidth(step.width); engine.setMasterVolume(step.vol);
  }, [engine]);

  const applyStep = useCallback((step, story, fadeSec) => {
    const a = story[step.stage];
    setActiveId(step.stage); setSource("music");
    if (fadeSec && fadeSec > 0) tweenParams({ rate: step.rate, width: step.width, vol: step.vol }, fadeSec);
    else setParamsNow(step);
    if (a && a.type === "file" && fadeSec && fadeSec > 0 && engine.mediaEl) {
      // crossfade from the current track into this one (live sequence transition)
      engine.crossfadeTo(a.url, "__seq", step.start || 0, fadeSec);
      return;
    }
    engine.clearMedia(); engine.clearBed();
    if (a && a.type === "file") {
      engine.loadMedia(a.url, "__seq");
      const startAt = step.start || 0;
      const seek = () => { if (engine.mediaEl) { try { engine.mediaEl.currentTime = startAt; } catch (e) {} } };
      if (engine.mediaEl) {
        if (engine.mediaEl.readyState >= 1) seek();
        else engine.mediaEl.addEventListener("loadedmetadata", seek, { once: true });
      }
    } else if (a && a.type === "bed") engine.loadBed(window.BEDS[a.bed]);
  }, [engine, tweenParams, setParamsNow]);

  const startSequence = useCallback(async () => {
    if (!sequence.length) return;
    setSeqOpen(false);
    const story = modeStateRef.current.story || storyAssignRef.current || loadAssignments("story");
    if (mode !== "story") { setMode("story"); setAssignments(story); try { localStorage.setItem("emdr.mode", "story"); } catch (e) {} }
    setSeconds(0); setSets(0); secondsRef.current = 0; setsRef.current = 0;
    stepStartRef.current = { sec: 0, sets: 0 };
    setSeqIndex(0); setSeqRunning(true);
    applyStep(sequence[0], story);
    await engine.start();
    setRunning(true);
  }, [sequence, engine, mode, applyStep]);

  const stopSequence = useCallback(() => {
    if (tweenRaf.current) cancelAnimationFrame(tweenRaf.current);
    setSeqRunning(false);
    engine.stop(); setRunning(false);
  }, [engine]);

  // advance to the next step when the current one reaches its length
  useEffect(() => {
    if (!seqRunning) return;
    const step = sequence[seqIndex];
    if (!step) return;
    const dSec = seconds - stepStartRef.current.sec;
    const done = dSec >= Math.max(3, (step.end - step.start));
    if (!done) return;
    if (seqIndex + 1 < sequence.length) {
      const ni = seqIndex + 1;
      stepStartRef.current = { sec: seconds, sets: sets };
      setSeqIndex(ni);
      const story = modeStateRef.current.story || storyAssignRef.current || loadAssignments("story");
      const fadeSec = Math.max(step.fade || 0, sequence[ni].fade || 0);
      applyStep(sequence[ni], story, fadeSec);
    } else {
      stopSequence();
    }
  }, [seconds, sets, seqRunning, seqIndex, sequence, applyStep, stopSequence]);

  // measure track durations (for the trim sliders) once tracks are available
  useEffect(() => {
    if (!seqOpen) return;
    const story = modeStateRef.current.story || storyAssignRef.current || loadAssignments("story");
    const need = {};
    sequence.forEach((s) => { const a = story[s.stage]; if (a && a.type === "file" && durations[s.stage] == null) need[s.stage] = a.url; });
    const ids = Object.keys(need);
    if (!ids.length) return;
    let cancelled = false;
    ids.forEach((id) => {
      const el = new Audio(); el.preload = "metadata"; el.src = need[id];
      el.addEventListener("loadedmetadata", () => { if (!cancelled && isFinite(el.duration)) setDurations((d) => ({ ...d, [id]: Math.floor(el.duration) })); });
    });
    return () => { cancelled = true; };
  }, [sequence, seqOpen, assignments]);

  // export the sequence as panned WAV(s) — offline render
  const exportSequence = useCallback(async (mode) => {
    if (!sequence.length || exporting || !window.EMDRRender) return;
    const story = modeStateRef.current.story || storyAssignRef.current || loadAssignments("story");
    const R = window.EMDRRender;
    const stages = window.MOODS_STORY || [];
    try {
      const rendered = [];
      for (let i = 0; i < sequence.length; i++) {
        const s = sequence[i];
        const a = story[s.stage];
        if (!a || a.type !== "file") continue;
        setExporting(`rendering ${i + 1}/${sequence.length}…`);
        await new Promise((r) => setTimeout(r, 16));
        const buf = await R.decode(a.url);
        const seg = await R.renderSegment(buf, { rate: s.rate, width: s.width, vol: s.vol, seconds: Math.max(3, s.end - s.start), startAt: s.start || 0, fade: s.fade });
        rendered.push({ step: s, buf: seg });
      }
      if (!rendered.length) { setExporting("load tracks first"); setTimeout(() => setExporting(null), 2600); return; }
      if (mode === "playlist") {
        setExporting("gluing…");
        await new Promise((r) => setTimeout(r, 16));
        R.download(R.encodeWAV(R.concat(rendered.map((r) => r.buf))), "EMDR bilateral playlist.wav");
      } else {
        setExporting("zipping…");
        await new Promise((r) => setTimeout(r, 16));
        const entries = rendered.map((r, i) => {
          const m = stages.find((x) => x.id === r.step.stage);
          const nm = `${String(i + 1).padStart(2, "0")} ${m ? m.label : r.step.stage} - ${m ? m.track.name : ""}`.trim();
          return { name: `${nm} (bilateral).wav`, blob: R.encodeWAV(r.buf) };
        });
        R.download(await R.zip(entries), "EMDR bilateral clips.zip");
      }
      setExporting("done ✓");
      setTimeout(() => setExporting(null), 2200);
    } catch (e) {
      setExporting("export failed");
      setTimeout(() => setExporting(null), 2600);
    }
  }, [sequence, exporting]);
  const stepRate = (d) => setRate((r) => Math.min(2, Math.max(0.25, +(r + d).toFixed(2))));
  const stepWidth = (d) => setWidth((w) => Math.min(1, Math.max(0, +(w + d).toFixed(2))));
  const paceText = t.readout === "bpm" ? `${Math.round(rate * 60)}/min` : `${rate.toFixed(2)} Hz`;

  const seqStep = sequence[seqIndex];
  let seqElapsedLabel = "";
  if (seqRunning && seqStep) {
    const d = Math.max(0, seconds - stepStartRef.current.sec);
    seqElapsedLabel = `${fmtTime(d)} / ${fmtTime(Math.max(0, seqStep.end - seqStep.start))}`;
  }

  // Add audio files to the LIBRARY (not auto-assigned). Files persist in IDB; the user
  // then assigns library tracks to story stages or emotions from the Library panel.
  const loadFiles = useCallback(async (fileList) => {
    const raw = Array.from(fileList || []);
    const expanded = [];
    for (const f of raw) {
      if (/\.zip$/i.test(f.name) || f.type === "application/zip" || f.type === "application/x-zip-compressed") {
        try { expanded.push(...await unzipAudio(f)); } catch (e) {}
      } else expanded.push(f);
    }
    const files = expanded.filter((f) => /^audio\//.test(f.type) || /\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(f.name));
    if (!files.length) return;
    const story = window.MOODS_STORY || [];
    const added = files.map((f) => {
      const id = "lib_" + Math.random().toString(36).slice(2, 9);
      const sug = matchStage(f.name);
      const nm = f.name.replace(/\.(mp3|wav|ogg|m4a|aac|flac)$/i, "");
      idbLibPut({ id, name: nm, blob: f });
      return { id, name: nm, url: URL.createObjectURL(f), suggested: sug };
    });
    setLibrary((prev) => [...prev, ...added]);
    setFilesLoaded(true);
    setLibraryOpen(true);
  }, []);

  // --- multi-track slots: each slot can hold several library tracks; one is "active". ---
  const libIndex = useCallback(() => { const b = {}; library.forEach((x) => { b[x.id] = x; }); return b; }, [library]);
  const applySlot = useCallback((slotMode, slotId) => {
    const map = loadAssignMap(slotMode);
    const cur = normSlot(map[slotId]);
    const byId = libIndex();
    let entry = null;
    if (cur && cur.active && byId[cur.active]) {
      const it = byId[cur.active];
      entry = { type: "file", url: it.url, name: it.name, source: "audio", libId: cur.active, candidates: cur.ids.slice() };
    }
    const base = modeStateRef.current[slotMode] || (slotMode === mode ? assignments : loadAssignments(slotMode));
    const n = { ...base };
    if (entry) n[slotId] = entry; else delete n[slotId];
    modeStateRef.current[slotMode] = n; if (slotMode === "story") storyAssignRef.current = n;
    if (slotMode === mode) setAssignments(n);
    setLibrary((p) => p.slice());
  }, [library, mode, assignments, libIndex]);

  // Add a library track to a slot's list (does NOT replace; keeps existing). Sets active if first.
  const assignFromLibrary = useCallback((slotMode, slotId, libId) => {
    const map = loadAssignMap(slotMode);
    const cur = normSlot(map[slotId]) || { ids: [], active: null };
    if (!cur.ids.includes(libId)) cur.ids.push(libId);
    if (!cur.active) cur.active = libId;
    map[slotId] = cur; saveAssignMap(slotMode, map);
    applySlot(slotMode, slotId);
  }, [applySlot]);

  // Choose which assigned track is the active (playing/showing) one for a slot.
  const setActiveTrack = useCallback((slotMode, slotId, libId) => {
    const map = loadAssignMap(slotMode);
    const cur = normSlot(map[slotId]); if (!cur || !cur.ids.includes(libId)) return;
    cur.active = libId; map[slotId] = cur; saveAssignMap(slotMode, map);
    applySlot(slotMode, slotId);
  }, [applySlot]);

  // Remove one track from a slot (keeps the others).
  const unassignSlot = useCallback((slotMode, slotId, libId) => {
    const map = loadAssignMap(slotMode);
    const cur = normSlot(map[slotId]); if (!cur) return;
    if (libId) cur.ids = cur.ids.filter((x) => x !== libId); else cur.ids = [];
    if (!cur.ids.includes(cur.active)) cur.active = cur.ids[0] || null;
    if (cur.ids.length) map[slotId] = cur; else delete map[slotId];
    saveAssignMap(slotMode, map);
    applySlot(slotMode, slotId);
  }, [applySlot]);

  const removeFromLibrary = useCallback((libId) => {
    idbLibDelete(libId);
    setLibrary((prev) => prev.filter((x) => x.id !== libId));
    // remove this track from every slot it appears in (keeping other tracks)
    ["story", "emotions"].forEach((sm) => {
      const map = loadAssignMap(sm); let changed = false;
      for (const k of Object.keys(map)) {
        const cur = normSlot(map[k]); if (!cur) continue;
        if (cur.ids.includes(libId)) {
          cur.ids = cur.ids.filter((x) => x !== libId);
          if (!cur.ids.includes(cur.active)) cur.active = cur.ids[0] || null;
          if (cur.ids.length) map[k] = cur; else delete map[k];
          changed = true;
        }
      }
      if (changed) {
        saveAssignMap(sm, map);
        const byId = {}; const remaining = library.filter((x) => x.id !== libId); remaining.forEach((x) => { byId[x.id] = x; });
        const base = modeStateRef.current[sm] || loadAssignments(sm);
        const n = { ...base };
        for (const k of Object.keys(map)) {
          const cur = normSlot(map[k]); const it = cur && cur.active ? byId[cur.active] : null;
          if (it) n[k] = { type: "file", url: it.url, name: it.name, source: "audio", libId: cur.active, candidates: cur.ids.slice() };
          else if (n[k] && n[k].libId) delete n[k];
        }
        // also drop slots no longer in the map
        for (const k of Object.keys(n)) if (n[k] && n[k].libId && !map[k]) delete n[k];
        modeStateRef.current[sm] = n; if (sm === "story") storyAssignRef.current = n;
        if (sm === mode) setAssignments(n);
      }
    });
  }, [mode, library]);

  // switch between Story (journey tracks) and Emotions (resource wheel + synth beds).
  // Remember each mode's assignments in-session so loaded blobs aren't lost on switch.
  const switchMode = (m) => {
    if (m === mode) return;
    if (running) { engine.stop(); setRunning(false); }
    engine.clearMedia(); engine.clearBed();
    setActiveId(null); setSource("music");
    setProgress({ cur: 0, dur: 0 });
    modeStateRef.current[mode] = assignments;
    if (mode === "story") storyAssignRef.current = assignments;
    const target = modeStateRef.current[m] || (m === "story" ? storyAssignRef.current : null) || loadAssignments(m);
    setMode(m);
    setAssignments(target);
    try { localStorage.setItem("emdr.mode", m); } catch (e) {}
  };

  // Clicking an emotion always means "play this state's music".
  const startWith = useCallback(async (id) => {
    const a = assignments[id];
    setSource("music");
    setActiveId(id);
    engine.clearMedia();
    engine.clearBed();
    const playable = a && (a.type === "bed" || a.type === "file");
    engine.setSource(playable ? "music" : "tone");
    if (a && a.type === "file") await engine.loadMedia(a.url, id);
    else if (a && a.type === "bed") engine.loadBed(window.BEDS[a.bed]);
    if (!running) {
      setSeconds(0); setSets(0);
      await engine.start();
      setRunning(true);
    } else {
      engine._applyMusic();
    }
  }, [assignments, running, engine]);

  // Start with the current source (pure tone needs no emotion).
  const beginSession = useCallback(async () => {
    engine.clearMedia();
    engine.clearBed();
    if (source === "music" && activeId) {
      const a = assignments[activeId];
      const playable = a && (a.type === "bed" || a.type === "file");
      engine.setSource(playable ? "music" : "tone");
      if (a && a.type === "file") await engine.loadMedia(a.url, activeId);
      else if (a && a.type === "bed") engine.loadBed(window.BEDS[a.bed]);
    } else {
      engine.setSource("tone");
    }
    setSeconds(0); setSets(0);
    await engine.start();
    setRunning(true);
  }, [assignments, activeId, source, engine]);

  const selectMood = (id) => {
    if (seqRunning) return; // sequence drives selection while it runs
    if (!assignments[id]) { setModalMood(id); return; }
    startWith(id);
  };

  const togglePlay = () => {
    if (running) { engine.stop(); setRunning(false); }
    else if (canStart) { beginSession(); }
  };

  // Explain WHY start is unavailable instead of a dead button.
  const blockReason = () => {
    if (canStart) return null;
    if (!isTone && !activeId) return "Pick an emotion or stage first — or switch to Pure tone, which needs no music.";
    return "Add music to this one in the Library, or switch to Pure tone.";
  };
  const tryStart = () => {
    if (running) { engine.stop(); setRunning(false); return; }
    const r = blockReason();
    if (r) { setStartHint(r); if (window.__hintT) clearTimeout(window.__hintT); window.__hintT = setTimeout(() => setStartHint(null), 4000); return; }
    beginSession();
  };

  const saveAnchor = (data) => {
    const id = modalMood;
    setAssignments((p) => ({ ...p, [id]: data }));
    setModalMood(null);
    if (id === activeId) {
      engine.clearMedia(); engine.clearBed();
      if (data.type === "file") engine.loadMedia(data.url, id);
      else if (data.type === "bed") engine.loadBed(window.BEDS[data.bed]);
    }
  };
  const clearAnchor = () => {
    const id = modalMood;
    setAssignments((p) => { const n = { ...p }; delete n[id]; return n; });
    if (id === activeId) { engine.clearMedia(); engine.clearBed(); }
    setModalMood(null);
  };

  const modalMoodObj = MOODS.find((m) => m.id === modalMood);

  // edit a story stage's name / meaning (persisted; journey stays as the default example)
  const editStage = useCallback((id, patch) => {
    const m = (window.MOODS_STORY || []).find((x) => x.id === id);
    if (!m) return;
    const c = loadStoryCustom();
    c[id] = c[id] || {};
    if (patch.label != null) { m.label = patch.label.trim() || m._label0; c[id].label = patch.label.trim(); }
    if (patch.subtitle != null) { m.subtitle = patch.subtitle; c[id].subtitle = patch.subtitle; }
    if (patch.desc != null) { m.desc = patch.desc; c[id].desc = patch.desc; }
    saveStoryCustom(c);
    setCustomTick((t) => t + 1);
  }, []);
  const resetStage = useCallback((id) => {
    const m = (window.MOODS_STORY || []).find((x) => x.id === id);
    if (!m) return;
    m.label = m._label0; m.subtitle = m._subtitle0; m.desc = (m._desc0 || []).slice();
    const c = loadStoryCustom(); delete c[id]; saveStoryCustom(c);
    setCustomTick((t) => t + 1);
  }, []);
  const resetAllStages = useCallback(() => {
    (window.MOODS_STORY || []).forEach((m) => { m.label = m._label0; m.subtitle = m._subtitle0; m.desc = (m._desc0 || []).slice(); });
    saveStoryCustom({});
    setCustomTick((t) => t + 1);
  }, []);
  // assignment placements for the library (which slot each track sits in)
  // which library tracks each slot holds (membership across all ids), for the library chips/ticks
  const assignedMap = (() => {
    const build = (sm, moods) => {
      const map = loadAssignMap(sm);
      const out = [];
      (moods || []).forEach((m) => {
        const cur = normSlot(map[m.id]); if (!cur) return;
        cur.ids.forEach((libId) => out.push({ mode: sm, id: m.id, label: m.label, hue: m.hue, libId, active: libId === cur.active, count: cur.ids.length }));
      });
      return out;
    };
    return { story: build("story", window.MOODS_STORY), emotions: build("emotions", window.MOODS_EMOTIONS) };
  })();
  const loadedCount = Object.keys(assignments).length;

  return (
    <div
      className={`app ${dragOver ? "drag-over" : ""}`}
      onDragOver={(e) => { e.preventDefault(); if (!dragOver) setDragOver(true); }}
      onDragLeave={(e) => { if (e.target === e.currentTarget) setDragOver(false); }}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); gatherDropFiles(e.dataTransfer).then(loadFiles); }}
    >
      <input ref={fileInputRef} type="file" accept="audio/*,.mp3,.wav,.m4a,.ogg,.zip,application/zip" multiple style={{ display: "none" }} onChange={(e) => loadFiles(e.target.files)} />
      <input ref={folderInputRef} type="file" webkitdirectory="" directory="" multiple style={{ display: "none" }} onChange={(e) => loadFiles(e.target.files)} />
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true"></span>
          <div className="brand-text">
            <span className="brand-name">EMDR Companion</span>
          </div>
        </div>
        <div className="topbar-right">
          <div className="mode-seg" role="tablist" aria-label="Mode">
            <button className={`mode-opt ${mode === "story" ? "on" : ""}`} role="tab" aria-selected={mode === "story"} onClick={() => switchMode("story")}>Story</button>
            <button className={`mode-opt ${mode === "emotions" ? "on" : ""}`} role="tab" aria-selected={mode === "emotions"} onClick={() => switchMode("emotions")}>Emotions</button>
          </div>
          <button className="btn-load" onClick={() => setLibraryOpen(true)} title="Your music library">{library.length ? `Library · ${library.length}` : "Load music"}</button>
          <button className={`btn-spec btn-seq ${seqRunning ? "on" : ""}`} onClick={() => setSeqOpen(true)} title="Build a tailored playlist and export panned audio">{seqRunning ? `Sequence ${seqIndex + 1}/${sequence.length}` : "Sequence"}</button>
          <div className="more-wrap">
            <button className={`btn-icon-more ${moreOpen ? "on" : ""}`} onClick={() => setMoreOpen((v) => !v)} aria-label="More" aria-haspopup="true" aria-expanded={moreOpen}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><circle cx="3" cy="8" r="1.5"/><circle cx="8" cy="8" r="1.5"/><circle cx="13" cy="8" r="1.5"/></svg>
            </button>
            {moreOpen && (
              <>
                <div className="more-scrim" onClick={() => setMoreOpen(false)}></div>
                <div className="more-menu" role="menu">
                  <button role="menuitem" onClick={() => { setMoreOpen(false); setStoryEditorOpen(true); }}>Edit story stages</button>
                  <button role="menuitem" onClick={() => { setMoreOpen(false); window.openEvidence && window.openEvidence(); }}>
                    <span className="more-dot"></span>Evidence &amp; guidance
                  </button>
                  <button role="menuitem" onClick={() => { setMoreOpen(false); setSpecOpen(true); }}>Design spec</button>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {isFileProtocol && !filesLoaded && (
        <div className="load-banner">
          <span>Drop your music in — a <b>folder</b>, a <b>zip</b>, or the files — or browse <button className="load-link" onClick={() => fileInputRef.current && fileInputRef.current.click()}>files</button> / <button className="load-link" onClick={() => folderInputRef.current && folderInputRef.current.click()}>a folder</button>, to load the journey. They stay on this device.</span>
        </div>
      )}

      <main className="stage">
        <section className="wheel-stage">
          <div className="wheel-box">
            {window.EmotionWheel && (
              <EmotionWheel
                moods={MOODS}
                assignments={assignments}
                activeId={wheelActiveId}
                running={running}
                onSelect={selectMood}
                orbRef={orbRef}
                onOrbClick={() => setOrbSettingsOpen(true)}
                onDropTrack={(slotId, libId) => assignFromLibrary(mode, slotId, libId)}
                dropTargeting={!!draggingLib}
              />
            )}
            <div className="hub">
              <div className="hub-top">
                {isTone ? (
                  <>
                    <span className="hub-kicker">{running ? "Running" : "Ready"}</span>
                    <span className="hub-mood hub-tone">Pure tone</span>
                    <span className="hub-anchor"><span className="truncate">Generic left-right cue · no emotion</span></span>
                  </>
                ) : activeMood ? (
                  <>
                    <span className="hub-kicker">{mode === "story" ? `Stage ${activeMood.n}` : (running ? "Anchoring" : "Selected")}</span>
                    <span className="hub-mood" style={{ "--hue": activeMood.hue }}>{activeMood.label}</span>
                    {activeMood.subtitle && <span className="hub-subtitle">{activeMood.subtitle}</span>}
                    <span className="hub-anchor">
                      {effSource === "tone"
                        ? <><span className="src-pip">Tone</span><span className="truncate">Pure bilateral tone</span></>
                        : <><span className="src-pip">{SOURCE_LABEL[activeAnchor.source] || "Link"}</span><span className="truncate">{activeAnchor.name}</span></>}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="hub-kicker">Idle</span>
                    <span className="hub-prompt">{mode === "story" ? "Select a stage to begin" : "Select an emotion to begin"}</span>
                  </>
                )}
              </div>
              <div className="hub-bottom">
                {seqRunning && sequence[seqIndex + 1] && (
                  <span className="hub-next">Up next · {(MOODS.find((m) => m.id === sequence[seqIndex + 1].stage) || {}).label}</span>
                )}
                {running && !seqRunning && (
                  <span className="hub-meta mono">{fmtTime(seconds)} · {sets} sets</span>
                )}
                {!isTone && activeMood && activeAnchor && !seqRunning && (
                  <button className="hub-edit" onClick={() => setModalMood(activeId)}>Change music</button>
                )}
                <button
                  className={`stop-btn ${running ? "is-running" : ""} ${(!canStart && !seqRunning) ? "is-blocked" : ""}`}
                  onClick={seqRunning ? stopSequence : tryStart}
                  style={running ? {} : (!isTone && activeMood ? { "--hue": activeMood.hue } : {})}
                >
                  {running ? "Stop" : "Start"}
                </button>
                {startHint && !seqRunning && !running && (
                  <span className="start-hint">{startHint}</span>
                )}
              </div>
            </div>
          </div>
          <button className="fs-enter" onClick={enterFs} title="Focus mode" aria-label="Open fullscreen focus mode">
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2 6 V2 H6" /><path d="M14 6 V2 H10" /><path d="M2 10 V14 H6" /><path d="M14 10 V14 H10" />
            </svg>
            Focus mode
          </button>
        </section>

        <aside className="console" aria-label="Session controls">
          <div className="console-head">
            <span className="console-title">Controls</span>
          </div>

          <div className="panel">
            <Slider
              label="Pace"
              value={rate} min={0.25} max={2.0} step={0.05}
              onChange={setRate}
              readout={t.readout === "bpm" ? `${Math.round(rate * 60)} /min` : `${rate.toFixed(2)} Hz`}
            />
            <Slider
              label="Width"
              value={width} min={0} max={1} step={0.01}
              onChange={setWidth}
              readout={`${Math.round(width * 100)}%`}
            />
            <div className="presets">
              <span className="presets-label">Presets</span>
              <div className="preset-row">
                {PRESETS.map((p) => (
                  <button
                    key={p.id}
                    className={`preset ${activePreset && activePreset.id === p.id ? "on" : ""}`}
                    onClick={() => applyPreset(p)}
                  >
                    {p.label}
                    <span className="preset-sub mono">{p.rate.toFixed(2)} Hz</span>
                  </button>
                ))}
              </div>
            </div>
            {activeAnchor && activeAnchor.type === "file" && (
              <button className={`match-btn ${matching ? "is-busy" : ""}`} onClick={matchTempo} disabled={matching}>
                <span className="match-main">{matching ? "Listening to the music…" : "Match pace to music tempo"}</span>
                {bpm && !matching && <span className="match-bpm mono">{bpm === "?" ? "no clear beat" : `${bpm} BPM`}</span>}
              </button>
            )}
          </div>

          <div className="panel">
            <div className="seg console-seg" role="tablist" aria-label="Bilateral sound">
              <button className={`seg-opt ${source === "music" ? "on" : ""}`} role="tab" aria-selected={source === "music"} onClick={() => setSource("music")}>Music</button>
              <button className={`seg-opt ${source === "tone" ? "on" : ""}`} role="tab" aria-selected={source === "tone"} onClick={() => setSource("tone")}>Pure tone</button>
            </div>
            {source === "tone" && (
              <Slider
                label="Tone pitch" sub="frequency of the cue"
                value={toneFreq} min={90} max={480} step={1}
                onChange={setToneFreq}
                readout={`${Math.round(toneFreq)} Hz`}
              />
            )}
            {!isTone && activeAnchor && !activePlayable && (
              <p className="panel-hint">This state has a link only, using the tone for the left-right cue.</p>
            )}
            {effSource === "music" && activeAnchor && activeAnchor.type === "file" && (
              <Progress
                cur={progress.cur} dur={progress.dur}
                onSeek={(f) => engine && engine.seekFraction(f)}
              />
            )}
            <Slider
              label="Volume" value={masterVol} min={0} max={1} step={0.01}
              onChange={setMasterVol}
              readout={`${Math.round(masterVol * 100)}%`} compact
            />
          </div>
        </aside>
      </main>

      <div
        className={`fs ${fs ? "open" : ""} ${fsIdle ? "fs-idle" : ""}`}
        data-screen-label="Focus mode"
        onMouseMove={pokeFs}
        onClick={pokeFs}
        style={{ "--hue": (!isTone && activeMood) ? activeMood.hue : 250 }}
      >
        <button className="fs-exit fs-chrome" onClick={exitFs} aria-label="Exit focus mode">✕</button>
        <div className="fs-meta fs-chrome">
          {running
            ? <><b>{isTone ? "Pure tone" : activeMood?.label}</b> · <span className="mono">{paceText}</span></>
            : (startHint ? <span className="fs-hint">{startHint}</span> : "Press Start to begin the bilateral cue")}
        </div>
        <div className="fs-track"></div>
        <div className="fs-orb" ref={fsOrbRef} onClick={() => setOrbSettingsOpen(true)} title="Orb settings">
          <span className="fs-orb-hit"></span>
          <span className="fs-orb-halo"></span>
          <span className="fs-orb-core"></span>
        </div>
        <div className="fs-dockzone">
          <div className="fs-dock">
            <div className="fs-dial">
              <span className="fs-dial-label">Pace</span>
              <div className="fs-dial-row">
                <button className="fs-step" onClick={() => stepRate(-0.05)} aria-label="Slower">−</button>
                <span className="fs-dial-val mono">{paceText}</span>
                <button className="fs-step" onClick={() => stepRate(0.05)} aria-label="Faster">+</button>
              </div>
            </div>
            <span className="fs-sep"></span>
            <button className={`fs-btn ${running ? "is-running" : ""} ${!canStart ? "is-blocked" : ""}`} onClick={tryStart}>
              {running ? "Stop" : "Start"}
            </button>
            <span className="fs-sep"></span>
            <div className="fs-dial">
              <span className="fs-dial-label">Width</span>
              <div className="fs-dial-row">
                <button className="fs-step" onClick={() => stepWidth(-0.05)} aria-label="Narrower">−</button>
                <span className="fs-dial-val mono">{Math.round(width * 100)}%</span>
                <button className="fs-step" onClick={() => stepWidth(0.05)} aria-label="Wider">+</button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {modalMoodObj && (
        <MusicModal
          mood={modalMoodObj}
          assignment={assignments[modalMood]}
          modalMode={mode}
          library={library}
          engine={engine}
          onClear={clearAnchor}
          onSetActive={(libId) => setActiveTrack(mode, modalMood, libId)}
          onRemoveTrack={(libId) => unassignSlot(mode, modalMood, libId)}
          onEditStage={editStage}
          onResetStage={resetStage}
          onClose={() => setModalMood(null)}
          onOpenLibrary={() => { setModalMood(null); setLibraryOpen(true); }}
        />
      )}

      <SpecDrawer open={specOpen} onClose={() => setSpecOpen(false)} />

      {window.LibraryModal && (
        <LibraryModal
          open={libraryOpen}
          onClose={() => { setLibraryOpen(false); try { engine.stopPreview(); } catch (e) {} }}
          library={library}
          engine={engine}
          assignedMap={assignedMap}
          onAddFiles={() => fileInputRef.current && fileInputRef.current.click()}
          onAddFolder={() => folderInputRef.current && folderInputRef.current.click()}
          onAssign={assignFromLibrary}
          onUnassign={unassignSlot}
          onRemove={removeFromLibrary}
          onDragStart={(libId) => setDraggingLib(libId)}
          onDragEnd={() => setDraggingLib(null)}
          dragging={draggingLib}
        />
      )}

      {window.StoryEditor && (
        <StoryEditor
          open={storyEditorOpen}
          onClose={() => setStoryEditorOpen(false)}
          onEdit={editStage}
          onReset={resetStage}
          onResetAll={resetAllStages}
          tick={customTick}
        />
      )}

      {orbSettingsOpen && (
        <div className="orbset-scrim" onClick={() => setOrbSettingsOpen(false)}>
          <div className="orbset" role="dialog" aria-label="Orb settings" onClick={(e) => e.stopPropagation()}>
            <div className="orbset-head">
              <span className="orbset-title">Orb</span>
              <button className="icon-btn" onClick={() => setOrbSettingsOpen(false)} aria-label="Close">✕</button>
            </div>
            <p className="orbset-note">Adjust the moving cue to whatever feels comfortable.</p>
            <div className="orbset-field">
              <div className="orbset-label">Colour</div>
              <div className="orbset-swatches">
                <button className={`orbset-sw match ${t.orbColor === "match" ? "on" : ""}`} onClick={() => setTweak("orbColor", "match")} title="Match the wheel colour">
                  <span className="orbset-sw-match"></span>Match
                </button>
                {Object.entries(ORB_COLORS).map(([key, o]) => (
                  <button key={key} className={`orbset-sw ${t.orbColor === key ? "on" : ""}`} onClick={() => setTweak("orbColor", key)} title={key}
                    style={{ "--sw": `oklch(0.85 ${o.c} ${o.hue})` }}>
                    <span className="orbset-sw-dot"></span>
                  </button>
                ))}
              </div>
              <div className="orbset-hint">“Match” follows each story stage or emotion. A fixed colour stays the same throughout.</div>
            </div>
            <div className="orbset-field">
              <div className="orbset-label">Movement</div>
              <div className="orbset-seg">
                <button className={orbMove === "slide" ? "on" : ""} onClick={() => setOrbMove("slide")}>Slide</button>
                <button className={orbMove === "blink" ? "on" : ""} onClick={() => setOrbMove("blink")}>Blink side to side</button>
              </div>
            </div>
            <div className="orbset-field">
              <div className="orbset-label">Glow <span className="orbset-val mono">{orbGlow === 0 ? "off" : `${Math.round(orbGlow * 100)}%`}</span></div>
              <input type="range" className="orbset-range" min="0" max="1.5" step="0.05" value={orbGlow}
                style={{ "--pct": (orbGlow / 1.5 * 100) + "%" }} onChange={(e) => setOrbGlow(parseFloat(e.target.value))} />
            </div>
            <button className="orbset-done" onClick={() => setOrbSettingsOpen(false)}>Done</button>
          </div>
        </div>
      )}

      {window.SequencerDrawer && (
        <SequencerDrawer
          open={seqOpen}
          onClose={() => setSeqOpen(false)}
          sequence={sequence}
          setSequence={setSequence}
          stages={window.MOODS_STORY || []}
          durations={durations}
          exporting={exporting}
          onExport={exportSequence}
          savedSeqs={savedSeqs}
          onSaveSeq={saveNamedSequence}
          onLoadSeq={loadNamedSequence}
          onDeleteSeq={deleteNamedSequence}
          running={seqRunning}
          index={seqIndex}
          elapsedLabel={seqElapsedLabel}
          onPlay={startSequence}
          onStop={stopSequence}
        />
      )}

      <TweaksPanel>
        <TweakSection label="Appearance" />
        <TweakRadio label="Theme" value={t.theme} options={["dark", "light"]} onChange={(v) => setTweak("theme", v)} />
        <TweakSection label="Orb" />
        <TweakSelect label="Colour" value={t.orbColor} options={ORB_COLOR_OPTIONS} onChange={(v) => setTweak("orbColor", v)} />
        <TweakRadio label="Motion" value={t.motion} options={["breathing", "still"]} onChange={(v) => setTweak("motion", v)} />
        <TweakSection label="Readout" />
        <TweakRadio label="Pace units" value={t.readout} options={["hz", "bpm"]} onChange={(v) => setTweak("readout", v)} />
      </TweaksPanel>
    </div>
  );
}

function Slider({ label, sub, value, min, max, step, onChange, readout, disabled, compact }) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div className={`slider ${disabled ? "disabled" : ""} ${compact ? "compact" : ""}`}>
      <div className="slider-head">
        <div className="slider-labels">
          <span className="slider-label">{label}</span>
          {sub && !compact && <span className="slider-sub">{sub}</span>}
        </div>
        <span className="slider-readout mono">{readout}</span>
      </div>
      <input
        type="range"
        min={min} max={max} step={step} value={value} disabled={disabled}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        style={{ "--pct": pct + "%" }}
        aria-label={label}
      />
    </div>
  );
}

function Progress({ cur, dur, onSeek }) {
  const frac = dur ? Math.min(1, cur / dur) : 0;
  return (
    <div className="progress">
      <input
        type="range" min={0} max={1} step={0.001} value={frac}
        onChange={(e) => onSeek(parseFloat(e.target.value))}
        style={{ "--pct": (frac * 100) + "%" }}
        aria-label="Track position"
      />
      <div className="progress-times mono">
        <span>{fmtTime(Math.floor(cur || 0))}</span>
        <span>{dur ? fmtTime(Math.floor(dur)) : "--:--"}</span>
      </div>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")).render(<App />);
