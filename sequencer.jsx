/* EMDR Companion — Sequence builder (advanced playlist + export).
   Each step plays a slice of one stage's track (trimmed start->end, in seconds) with
   its own pace / width / volume and a fade, then crossfades to the next. The whole
   sequence can be exported as panned WAVs (per-step zip, or one glued playlist). */

function uid() { return Math.random().toString(36).slice(2, 9); }

// New step model: { id, stage, start, end, fade, rate, width, vol }.
// Migrates the old { unit, len } shape so saved sequences keep working.
window.normalizeStep = function (s) {
  if (!s) return null;
  if (s.start != null && s.end != null) return s;
  const rate = s.rate || 0.6;
  let secs = 30;
  if (s.len != null) secs = s.unit === "min" ? s.len * 60 : Math.round(s.len / rate);
  return { id: s.id || uid(), stage: s.stage, start: 0, end: Math.max(5, secs), fade: 1.2, rate, width: s.width == null ? 0.85 : s.width, vol: s.vol == null ? 0.8 : s.vol };
};
window.makeStep = function (stageId, stages, dur) {
  const list = stages || window.MOODS_STORY || [];
  const m = list.find((s) => s.id === stageId) || list[0] || { id: "calm" };
  const end = dur ? Math.min(dur, 45) : 45;
  return { id: uid(), stage: m.id, start: 0, end, fade: 1.2, rate: 0.6, width: 0.85, vol: 0.8 };
};

function fmtSec(s) { s = Math.max(0, Math.round(s)); const m = Math.floor(s / 60), ss = s % 60; return m > 0 ? `${m}:${String(ss).padStart(2, "0")}` : `${ss}s`; }

/* Dual-handle trim: two independent knobs on one bar (start + end). Custom pointer
   handling so dragging one knob never moves the other. */
function TrimSlider({ start, end, dur, disabled, onChange }) {
  const max = dur || 180; // stable scale; real track duration replaces it once measured
  const ref = React.useRef(null);
  const live = React.useRef({ start, end });
  live.current = { start, end };
  const pct = (v) => Math.max(0, Math.min(100, (v / max) * 100));
  const lo = Math.min(start, end), hi = Math.max(start, end);

  const beginDrag = (which) => (e) => {
    if (disabled) return;
    e.preventDefault();
    const move = (ev) => {
      const rect = ref.current.getBoundingClientRect();
      const cx = ev.touches ? ev.touches[0].clientX : ev.clientX;
      let v = Math.round(((cx - rect.left) / rect.width) * max);
      v = Math.max(0, Math.min(max, v));
      const cur = live.current;
      if (which === "start") onChange({ start: Math.min(v, cur.end - 3) });
      else onChange({ end: Math.max(v, cur.start + 3) });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("touchmove", move, { passive: false });
    window.addEventListener("touchend", up);
  };

  return (
    <div className="seq-field">
      <label>Clip<span className="seq-read mono">{fmtSec(lo)}–{fmtSec(hi)} · {fmtSec(hi - lo)} long</span></label>
      <div className={`trim ${disabled ? "is-dis" : ""}`} ref={ref}>
        <div className="trim-track"></div>
        <div className="trim-fill" style={{ left: pct(lo) + "%", right: (100 - pct(hi)) + "%" }}></div>
        <div className="trim-knob" style={{ left: pct(start) + "%" }} onPointerDown={beginDrag("start")} onTouchStart={beginDrag("start")} role="slider" aria-label="Clip start" aria-valuenow={Math.round(start)}></div>
        <div className="trim-knob" style={{ left: pct(end) + "%" }} onPointerDown={beginDrag("end")} onTouchStart={beginDrag("end")} role="slider" aria-label="Clip end" aria-valuenow={Math.round(end)}></div>
      </div>
      {dur ? <div className="trim-dur mono">track is {fmtSec(dur)}</div> : <div className="trim-dur">load this track to set exact length</div>}
    </div>
  );
}

function MiniSlider({ label, value, min, max, step, readout, disabled, onChange }) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div className={`seq-field ${disabled ? "is-dis" : ""}`}>
      <label>{label}<span className="seq-read mono">{readout}</span></label>
      <input type="range" className="seq-range" min={min} max={max} step={step} value={value} disabled={disabled}
        style={{ "--pct": pct + "%" }} onChange={(e) => onChange(parseFloat(e.target.value))} />
    </div>
  );
}

function StepCard({ step, index, total, stage, dur, running, active, onChange, onRemove, onMove }) {
  const set = (patch) => onChange({ ...step, ...patch });
  return (
    <div className={`seq-card ${active ? "is-active" : ""}`}>
      <div className="seq-card-top">
        <span className="seq-index mono">{String(index + 1).padStart(2, "0")}</span>
        <span className="seq-dot" style={{ "--hue": stage ? stage.hue : 70 }}></span>
        <select className="seq-select" value={step.stage} onChange={(e) => set({ stage: e.target.value })} disabled={running}>
          {(window.MOODS_STORY || []).map((m) => (
            <option key={m.id} value={m.id}>{m.label} · {m.track.name}</option>
          ))}
        </select>
        <div className="seq-move">
          <button className="seq-icon" onClick={() => onMove(index, -1)} disabled={running || index === 0} aria-label="Move up">↑</button>
          <button className="seq-icon" onClick={() => onMove(index, 1)} disabled={running || index === total - 1} aria-label="Move down">↓</button>
          <button className="seq-icon seq-del" onClick={() => onRemove(step.id)} disabled={running} aria-label="Remove">✕</button>
        </div>
      </div>

      <div className="seq-card-body">
        <TrimSlider start={step.start} end={step.end} dur={dur} disabled={running} onChange={set} />
        <MiniSlider label="Fade in/out" value={step.fade} min={0} max={6} step={0.1} disabled={running}
          readout={step.fade < 0.05 ? "none" : `${step.fade.toFixed(1)}s`} onChange={(v) => set({ fade: v })} />
        <MiniSlider label="Pace" value={step.rate} min={0.25} max={2} step={0.05} disabled={running}
          readout={`${step.rate.toFixed(2)} Hz`} onChange={(v) => set({ rate: v })} />
        <MiniSlider label="Width" value={step.width} min={0} max={1} step={0.01} disabled={running}
          readout={`${Math.round(step.width * 100)}%`} onChange={(v) => set({ width: v })} />
        <MiniSlider label="Volume" value={step.vol} min={0} max={1} step={0.01} disabled={running}
          readout={`${Math.round(step.vol * 100)}%`} onChange={(v) => set({ vol: v })} />
      </div>
    </div>
  );
}

function SequencerDrawer(props) {
  const { open, onClose, sequence, setSequence, stages, durations, running, index, elapsedLabel, onPlay, onStop, onExport, exporting, savedSeqs, onSaveSeq, onLoadSeq, onDeleteSeq } = props;
  const [saveName, setSaveName] = React.useState("");
  const change = (i, next) => setSequence(sequence.map((s, k) => (k === i ? next : s)));
  const remove = (id) => setSequence(sequence.filter((s) => s.id !== id));
  const move = (i, dir) => {
    const j = i + dir;
    if (j < 0 || j >= sequence.length) return;
    const copy = sequence.slice();
    const [it] = copy.splice(i, 1);
    copy.splice(j, 0, it);
    setSequence(copy);
  };
  const add = () => {
    const stageList = window.MOODS_STORY || [];
    const last = sequence.length ? sequence[sequence.length - 1].stage : null;
    const idx = last ? Math.min(stageList.length - 1, stageList.findIndex((s) => s.id === last) + 1) : 0;
    const sid = (stageList[idx] || stageList[0]).id;
    setSequence([...sequence, window.makeStep(sid, stageList, durations[sid])]);
  };
  const fillAll = () => setSequence((window.MOODS_STORY || []).map((m) => window.makeStep(m.id, window.MOODS_STORY, durations[m.id])));
  const clear = () => setSequence([]);

  const totalSec = sequence.reduce((a, s) => a + Math.max(0, s.end - s.start), 0);

  return (
    <div className={`seq-wrap ${open ? "open" : ""}`} aria-hidden={!open}>
      <div className="seq-scrim" onClick={onClose}></div>
      <aside className="seq-panel" role="dialog" aria-label="Sequence builder">
        <header className="seq-head">
          <div>
            <div className="seq-kicker">Advanced · sequence &amp; export</div>
            <h2>Sequence</h2>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </header>

        <p className="seq-intro">Build a tailored playlist. Trim each track to the clip you want, set its
          pace, width, volume and fade, then play it live or export the panned audio as WAV.</p>

        <div className="seq-list">
          {sequence.length === 0 && (
            <div className="seq-empty">
              <p>No steps yet.</p>
              <button className="seq-ghost" onClick={fillAll}>Start from the 8-stage journey</button>
            </div>
          )}
          {sequence.map((s, i) => (
            <StepCard key={s.id} step={s} index={i} total={sequence.length}
              stage={(stages || []).find((m) => m.id === s.stage)} dur={durations[s.stage]}
              running={running} active={running && index === i}
              onChange={(n) => change(i, n)} onRemove={remove} onMove={move} />
          ))}
        </div>

        {sequence.length > 0 && (
          <div className="seq-tools">
            <button className="seq-ghost" onClick={add} disabled={running}>+ Add step</button>
            <button className="seq-ghost" onClick={fillAll} disabled={running}>Reset to journey</button>
            <button className="seq-ghost seq-ghost-quiet" onClick={clear} disabled={running}>Clear</button>
          </div>
        )}

        {!running && (
          <div className="seq-saved">
            <div className="seq-saved-label">Saved sequences</div>
            {(savedSeqs || []).length > 0 && (
              <div className="seq-saved-list">
                {savedSeqs.map((s) => (
                  <div className="seq-saved-item" key={s.id}>
                    <button className="seq-saved-load" onClick={() => onLoadSeq(s.id)} title="Load this sequence">
                      <span className="seq-saved-name">{s.name}</span>
                      <span className="seq-saved-meta mono">{s.steps.length} step{s.steps.length === 1 ? "" : "s"}</span>
                    </button>
                    <button className="seq-icon seq-del" onClick={() => onDeleteSeq(s.id)} aria-label="Delete">✕</button>
                  </div>
                ))}
              </div>
            )}
            {sequence.length > 0 && (
              <div className="seq-save-row">
                <input className="seq-save-input" placeholder="Name this sequence…" value={saveName}
                  onChange={(e) => setSaveName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && saveName.trim()) { onSaveSeq(saveName); setSaveName(""); } }} />
                <button className="seq-ghost" disabled={!saveName.trim()} onClick={() => { onSaveSeq(saveName); setSaveName(""); }}>Save</button>
              </div>
            )}
          </div>
        )}

        <footer className="seq-foot">
          <div className="seq-summary">
            {running
              ? <><span className="seq-live-dot"></span>Step {index + 1} of {sequence.length} · <span className="mono">{elapsedLabel}</span></>
              : <>{sequence.length} step{sequence.length === 1 ? "" : "s"} · <span className="mono">{fmtSec(totalSec)}</span> total</>}
          </div>
          <div className="seq-actions">
            {running
              ? <button className="seq-play is-stop" onClick={onStop}>■ Stop</button>
              : <button className="seq-play" onClick={onPlay} disabled={!sequence.length}>▸ Play live</button>}
          </div>
          {!running && sequence.length > 0 && (
            <div className="seq-export">
              <div className="seq-export-label">Export bilateral audio{exporting && <span className="seq-exporting"> · {exporting}</span>}</div>
              <div className="seq-export-row">
                <button className="seq-ghost" disabled={!!exporting} onClick={() => onExport("playlist")}>
                  <span className="seq-ex-main">One playlist</span><span className="seq-ex-sub">single .wav</span>
                </button>
                <button className="seq-ghost" disabled={!!exporting} onClick={() => onExport("zip")}>
                  <span className="seq-ex-main">Each clip</span><span className="seq-ex-sub">.zip of .wavs</span>
                </button>
              </div>
            </div>
          )}
        </footer>
      </aside>
    </div>
  );
}

window.SequencerDrawer = SequencerDrawer;
