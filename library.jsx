/* EMDR Companion — Music Library + Story editor.
   Library: every loaded track lives here once; assign any track to a story stage or
   an emotion (with a suggested slot). Story editor: rename all 8 stages, with revert. */

function LibraryModal(props) {
  const { open, onClose, library, engine, onAddFiles, onAddFolder, onAssign, onUnassign, onRemove, assignedMap, onDragStart, onDragEnd, dragging } = props;
  const [previewId, setPreviewId] = React.useState(null);
  const stages = window.MOODS_STORY || [];
  const emotions = window.MOODS_EMOTIONS || [];

  React.useEffect(() => () => { try { engine.stopPreview(); } catch (e) {} }, []);
  const preview = (item) => {
    if (previewId === item.id) { engine.stopPreview(); setPreviewId(null); return; }
    engine.previewMedia(item.url); setPreviewId(item.id);
    engine.onPreviewEnded = () => setPreviewId(null);
  };

  // every slot this track is assigned to (across both modes), as removable chips
  const placements = (libId) => [
    ...(assignedMap.story || []).filter((s) => s.libId === libId),
    ...(assignedMap.emotions || []).filter((s) => s.libId === libId),
  ];
  // is a given slot currently holding THIS track? (for the ✓ in the menu)
  const slotHas = (libId, sm, sid) => (assignedMap[sm] || []).some((s) => s.id === sid && s.libId === libId);

  return (
    <div className={`lib-wrap ${open ? "open" : ""} ${dragging ? "dragging" : ""}`} aria-hidden={!open}>
      <div className="lib-scrim" onClick={onClose}></div>
      <aside className="lib-panel" role="dialog" aria-label="Music library">
        <header className="lib-head">
          <div>
            <div className="lib-kicker">Your music</div>
            <h2>Library</h2>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </header>

        <p className="lib-intro">Load your tracks here once, then assign each to a story stage or an
          emotion using the <b>Assign to…</b> menu. A track can go in more than one place. Everything
          stays on this device.</p>

        <div className="lib-add">
          <button className="lib-add-btn" onClick={onAddFiles}><span>＋</span> Add files / zip</button>
          <button className="lib-add-btn" onClick={onAddFolder}><span>📁</span> Add a folder</button>
        </div>

        <div className="lib-list">
          {library.length === 0 && (
            <div className="lib-empty">No tracks yet. Add files or a folder to build your library.</div>
          )}
          {library.map((item) => {
            const sug = stages.find((m) => m.id === item.suggested) || emotions.find((m) => m.id === item.suggested);
            const sugIsStory = stages.some((m) => m.id === item.suggested);
            const where = placements(item.id);
            return (
              <div className="lib-item" key={item.id}>
                <div className="lib-item-top">
                  <button className={`lib-play ${previewId === item.id ? "on" : ""}`} onClick={() => preview(item)} aria-label="Preview">
                    {previewId === item.id ? "■" : "▸"}
                  </button>
                  <div className="lib-item-meta">
                    <span className="lib-name" title={item.name}>{item.name}</span>
                    {where.length === 0 && (sug
                      ? <span className="lib-sug">Looks like <b>{sug.label}</b> {sugIsStory ? "(story)" : "(emotion)"} · from the file name</span>
                      : <span className="lib-sug muted">Not assigned yet</span>)}
                  </div>
                  <button className="lib-remove" onClick={() => onRemove(item.id)} aria-label="Remove from library" title="Remove from library">✕</button>
                </div>

                {where.length > 0 && (
                  <div className="lib-chips">
                    {where.map((s) => (
                      <span className="lib-chip" key={s.mode + s.id} style={{ "--hue": s.hue }}>
                        <span className="lib-chip-dot"></span>
                        {s.mode === "story" ? "Story · " : ""}{s.label}
                        <button className="lib-chip-x" onClick={() => onUnassign(s.mode, s.id, s.libId)} aria-label={`Unassign from ${s.label}`}>✕</button>
                      </span>
                    ))}
                  </div>
                )}

                <div className="lib-assign-row">
                  {sug && !slotHas(item.id, sugIsStory ? "story" : "emotions", item.suggested) && (
                    <button className="lib-quick" onClick={() => onAssign(sugIsStory ? "story" : "emotions", item.suggested, item.id)}>
                      ＋ {sug.label}
                    </button>
                  )}
                  <select className="lib-select" value="" onChange={(e) => { if (!e.target.value) return; const [sm, sid] = e.target.value.split("::"); if (slotHas(item.id, sm, sid)) onUnassign(sm, sid, item.id); else onAssign(sm, sid, item.id); e.target.value = ""; }}>
                    <option value="">Assign to… (you can pick more than one)</option>
                    <optgroup label="Story stages">
                      {stages.map((m) => <option key={m.id} value={`story::${m.id}`}>{slotHas(item.id, "story", m.id) ? "✓ " : ""}{m.n}. {m.label}</option>)}
                    </optgroup>
                    <optgroup label="Emotions">
                      {emotions.map((m) => <option key={m.id} value={`emotions::${m.id}`}>{slotHas(item.id, "emotions", m.id) ? "✓ " : ""}{m.label}</option>)}
                    </optgroup>
                  </select>
                </div>
              </div>
            );
          })}
        </div>
      </aside>
    </div>
  );
}

function StoryEditor(props) {
  const { open, onClose, onEdit, onReset, onResetAll, tick } = props;
  const stages = window.MOODS_STORY || [];
  return (
    <div className={`lib-wrap ${open ? "open" : ""}`} aria-hidden={!open}>
      <div className="lib-scrim" onClick={onClose}></div>
      <aside className="lib-panel" role="dialog" aria-label="Edit story">
        <header className="lib-head">
          <div>
            <div className="lib-kicker">Story mode</div>
            <h2>Edit stages</h2>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </header>
        <p className="lib-intro">Rename any stage and rewrite its meaning to fit your own story. The
          8-stage journey is just a worked example — make it yours, or revert any time.</p>
        <div className="lib-list">
          {stages.map((m) => (
            <div className="se-item" key={m.id}>
              <div className="se-row">
                <span className="se-num mono">{m.n}</span>
                <span className="se-dot" style={{ "--hue": m.hue }}></span>
                <input className="se-name" value={m.label} onChange={(e) => onEdit(m.id, { label: e.target.value })} placeholder="Stage name" />
                <button className="se-revert" onClick={() => onReset(m.id)} title="Revert this stage">⟲</button>
              </div>
              <input className="se-sub" value={m.subtitle || ""} onChange={(e) => onEdit(m.id, { subtitle: e.target.value })} placeholder="What this stage represents" />
            </div>
          ))}
        </div>
        <footer className="se-foot">
          <button className="btn-reset" onClick={onResetAll}>Revert all to example</button>
          <button className="btn-primary" onClick={onClose}>Done</button>
        </footer>
      </aside>
    </div>
  );
}

window.LibraryModal = LibraryModal;
window.StoryEditor = StoryEditor;
