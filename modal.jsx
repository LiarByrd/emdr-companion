/* EMDR Companion — per-slot music + meaning editor.
   A slot can hold several library tracks; one is the active (playing) one. You can
   switch the active track, preview/remove each, and edit the stage's name + meaning. */

function MusicModal({ mood, assignment, modalMode, library, engine, onClear, onSetActive, onRemoveTrack, onEditStage, onResetStage, onClose, onOpenLibrary }) {
  const isStory = !!mood.track;
  const bed = (window.BEDS || {})[mood.id];
  const info = mood.desc || (window.MUSIC_SUGGESTIONS || {})[mood.id] || [];
  const [previewId, setPreviewId] = React.useState(null);

  React.useEffect(() => () => { try { engine.stopBedPreview(); engine.stopPreview(); } catch (e) {} }, []);
  const stopPrev = () => { try { engine.stopBedPreview(); engine.stopPreview(); } catch (e) {} setPreviewId(null); };

  // resolve this slot's candidate tracks from the library
  const byId = {}; (library || []).forEach((x) => { byId[x.id] = x; });
  const candidates = (assignment && assignment.candidates ? assignment.candidates : (assignment && assignment.libId ? [assignment.libId] : []))
    .map((id) => byId[id]).filter(Boolean);
  const activeId = assignment ? assignment.libId : null;
  const usingBuiltinBed = !isStory && (!assignment || assignment.type === "bed");

  const previewTrack = async (item) => {
    if (previewId === item.id) { stopPrev(); return; }
    stopPrev(); setPreviewId(item.id);
    await engine.previewMedia(item.url); engine.onPreviewEnded = () => setPreviewId(null);
  };
  const previewBed = () => { if (previewId === "bed") { stopPrev(); return; } stopPrev(); setPreviewId("bed"); engine.previewBed(bed); };

  const [editing, setEditing] = React.useState(false);
  const [eLabel, setELabel] = React.useState(mood.label);
  const [eSub, setESub] = React.useState(mood.subtitle || "");
  const [eDesc, setEDesc] = React.useState((mood.desc || []).join("\n"));
  const startEdit = () => { setELabel(mood.label); setESub(mood.subtitle || ""); setEDesc((mood.desc || []).join("\n")); setEditing(true); };
  const saveEdit = () => {
    if (onEditStage) onEditStage(mood.id, { label: eLabel, subtitle: eSub, desc: eDesc.split("\n").map((s) => s.trim()).filter(Boolean) });
    setEditing(false);
  };

  return (
    <div className="modal-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={`Music for ${mood.label}`}>
        <header className="modal-head">
          <div className="modal-head-left">
            <span className="modal-dot" style={{ "--hue": mood.hue }}></span>
            <div>
              <div className="modal-kicker">{isStory ? `Stage ${mood.n}` : "Emotion"}</div>
              <h2 className="modal-title">{mood.label}</h2>
            </div>
          </div>
          <div className="modal-head-actions">
            {isStory && onEditStage && !editing && (
              <button className="icon-btn" onClick={startEdit} aria-label="Edit stage" title="Edit name & meaning">
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M11 2.5 13.5 5 5.5 13 2.5 13.5 3 10.5 11 2.5Z"/></svg>
              </button>
            )}
            <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
          </div>
        </header>

        {isStory && editing ? (
          <div className="stage-edit">
            <label className="field-label">Stage name</label>
            <input className="text-input" value={eLabel} onChange={(e) => setELabel(e.target.value)} placeholder="Stage name" autoFocus />
            <label className="field-label">Short meaning</label>
            <input className="text-input" value={eSub} onChange={(e) => setESub(e.target.value)} placeholder="A short line under the name" />
            <label className="field-label">Description <span className="field-faint">(one line each)</span></label>
            <textarea className="text-input text-area" rows="3" value={eDesc} onChange={(e) => setEDesc(e.target.value)} placeholder="What this stage represents…"></textarea>
            <div className="stage-edit-foot">
              <button className="btn-reset" onClick={() => { if (onResetStage) onResetStage(mood.id); setEditing(false); }}>Reset to example</button>
              <div className="modal-foot-right">
                <button className="btn-ghost" onClick={() => setEditing(false)}>Cancel</button>
                <button className="btn-primary" onClick={saveEdit}>Save</button>
              </div>
            </div>
          </div>
        ) : (
          <>
            {(mood.subtitle || info.length > 0) && (
              <div className="suggest">
                {mood.subtitle && <span className="suggest-label">{mood.subtitle}</span>}
                {!mood.subtitle && !isStory && <span className="suggest-label">Good for <b>{mood.label}</b></span>}
                <ul className="suggest-list">
                  {info.map((s, i) => <li key={i}>{s}</li>)}
                </ul>
              </div>
            )}

            <div className="now-card">
              <div className="now-head">
                {candidates.length > 1 ? `Music for this ${isStory ? "stage" : "emotion"} · pick the active one` : `Music for this ${isStory ? "stage" : "emotion"}`}
              </div>

              {candidates.length > 0 ? (
                <div className="track-list">
                  {candidates.map((item) => (
                    <div className={`track-row ${item.id === activeId ? "is-active" : ""}`} key={item.id}>
                      <button className={`track-radio ${item.id === activeId ? "on" : ""}`} onClick={() => onSetActive(item.id)} aria-label="Set as active" title="Play this one">
                        {item.id === activeId ? "●" : "○"}
                      </button>
                      <button className={`now-play ${previewId === item.id ? "on" : ""}`} onClick={() => previewTrack(item)} aria-label="Preview">{previewId === item.id ? "■" : "▸"}</button>
                      <span className="track-name" title={item.name}>{item.name}</span>
                      {item.id === activeId && <span className="track-active-tag">active</span>}
                      <button className="track-x" onClick={() => onRemoveTrack(item.id)} aria-label="Remove from this slot" title="Remove from this slot">✕</button>
                    </div>
                  ))}
                </div>
              ) : usingBuiltinBed ? (
                <div className="track-row is-active">
                  <button className={`now-play ${previewId === "bed" ? "on" : ""}`} onClick={previewBed} aria-label="Preview">{previewId === "bed" ? "■" : "▸"}</button>
                  <span className="track-name">{bed ? bed.name : "Built-in calming sound"}</span>
                  <span className="track-active-tag">built-in</span>
                </div>
              ) : (
                <div className="now-empty">No music assigned yet.</div>
              )}

              <button className="now-add" onClick={() => { stopPrev(); onOpenLibrary && onOpenLibrary(); }}>＋ Add or change music in the Library</button>
            </div>

            <footer className="modal-foot">
              <span></span>
              <div className="modal-foot-right">
                <button className="btn-primary" onClick={() => { stopPrev(); onClose(); }}>Done</button>
              </div>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}

window.MusicModal = MusicModal;
