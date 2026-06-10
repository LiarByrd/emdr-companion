/* EMDR Companion, developer spec drawer (palette, type scale, component specs) */

function Swatch({ name, color, sub }) {
  return (
    <div className="sw">
      <span className="sw-chip" style={{ background: color }}></span>
      <div className="sw-meta">
        <span className="sw-name">{name}</span>
        <span className="sw-val">{color}</span>
        {sub && <span className="sw-sub">{sub}</span>}
      </div>
    </div>
  );
}

function SpecDrawer({ open, onClose }) {
  const QLABEL = {
    cool: "Low arousal · positive",
    warm: "High arousal · positive",
    soft: "Low arousal · neutral",
  };
  return (
    <div className={`spec-wrap ${open ? "open" : ""}`} aria-hidden={!open}>
      <div className="spec-scrim" onClick={onClose}></div>
      <aside className="spec" role="dialog" aria-label="Design specification">
        <header className="spec-head">
          <div>
            <div className="spec-kicker">Developer handoff</div>
            <h2>Design spec</h2>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close spec">✕</button>
        </header>

        <div className="spec-body">
          <section>
            <h3 className="spec-h3">Surface &amp; text</h3>
            <div className="sw-grid">
              <Swatch name="bg / base" color="oklch(0.21 0.024 275)" sub="#1a1a2e family, warm dark" />
              <Swatch name="surface" color="oklch(0.26 0.026 275)" sub="cards, console" />
              <Swatch name="surface-2" color="oklch(0.30 0.028 275)" sub="inputs, raised" />
              <Swatch name="line" color="oklch(0.42 0.02 275)" sub="hairline borders" />
              <Swatch name="text" color="oklch(0.95 0.008 270)" sub="primary" />
              <Swatch name="text-dim" color="oklch(0.72 0.014 270)" sub="labels, meta" />
            </div>
          </section>

          <section>
            <h3 className="spec-h3">Mood spectrum</h3>
            <p className="spec-p">8 hues, shared chroma ≈ 0.11 &amp; lightness ≈ 0.70. Wedge fill is a
              radial gradient L 0.82→0.54 at the mood hue. Unloaded = same hue desaturated to C 0.02.</p>
            <div className="sw-grid">
              {(window.MOODS || []).map((m) => (
                <Swatch key={m.id} name={m.label} color={`oklch(0.70 0.11 ${m.hue})`} sub={`${QLABEL[m.quadrant] ? QLABEL[m.quadrant] + " · " : ""}hue ${m.hue}`} />
              ))}
            </div>
          </section>

          <section>
            <h3 className="spec-h3">Type scale, Figtree</h3>
            <div className="type-row"><span style={{ fontSize: 34, fontWeight: 600 }}>Display</span><span className="type-spec">34 / 600 / -0.02em</span></div>
            <div className="type-row"><span style={{ fontSize: 22, fontWeight: 600 }}>Title</span><span className="type-spec">22 / 600 / -0.01em</span></div>
            <div className="type-row"><span style={{ fontSize: 16, fontWeight: 500 }}>Body</span><span className="type-spec">16 / 500 / 1.55 lh</span></div>
            <div className="type-row"><span style={{ fontSize: 13, fontWeight: 600, letterSpacing: ".08em", textTransform: "uppercase" }}>Label</span><span className="type-spec">13 / 600 / .08em / upper</span></div>
            <div className="type-row"><span style={{ fontSize: 13, fontFamily: "ui-monospace, monospace" }}>Readout 0.80 Hz</span><span className="type-spec">mono 13, numeric</span></div>
          </section>

          <section>
            <h3 className="spec-h3">Components</h3>
            <div className="spec-comp">
              <h4>Emotion wheel</h4>
              <ul>
                <li>SVG donut, 600×600 viewBox. Outer r 268, inner r 150, 2°-ish gutter between wedges.</li>
                <li>States: <b>empty</b> (desaturated, "+ anchor"), <b>loaded</b> (full gradient), <b>active</b> (ring + lift), <b>playing</b> (4s breathing pulse).</li>
                <li>Hit target = whole wedge; Enter/Space activates. Min touch 44px honoured at default size.</li>
              </ul>
              <h4>Bilateral orb</h4>
              <ul>
                <li>Position = sin(phase) × Width, identical to the StereoPanner value, visual and audio are one signal.</li>
                <li>phase advances 2π × Pace(Hz) × dt per animation frame. Halo blurs, core stays crisp.</li>
              </ul>
              <h4>Sliders (Pace / Width)</h4>
              <ul>
                <li>Pace 0.25–2.0 Hz, step 0.05. Width 0–100%, step 1. Track 4px, thumb 18px with 2px ring.</li>
                <li>Live mono readout right-aligned. Labels uppercase 13/600.</li>
              </ul>
              <h4>Status &amp; Stop</h4>
              <ul>
                <li>Status line in the hub: mood name + anchor source + live set count. Truncates with ellipsis.</li>
                <li>Stop = 56px pill, full-contrast, always reachable; disabled (dim) when idle.</li>
              </ul>
            </div>
          </section>

          <section className="spec-foot">
            <p>Spacing scale 4 / 8 / 12 / 16 / 24 / 32. Radius 10 (controls) · 16 (cards) · pill (buttons).
              Motion 120–240ms ease-out; pulses respect <code>prefers-reduced-motion</code>.</p>
          </section>
        </div>
      </aside>
    </div>
  );
}

window.SpecDrawer = SpecDrawer;
