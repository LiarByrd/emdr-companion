/* EMDR Companion — bilateral music journey (SVG donut of 8 stages) */

// The 8-stage journey, in order, clockwise from the top. Each stage carries the
// clinician's label, the moment it represents, its track, and a short meaning.
// Hue is chosen to suit each stage's feeling (heavier/darker through to warm/settled).
const MOODS = [
  { id: "chanting", label: "Chanting", hue: 25,  n: 1, subtitle: "Confronting the Weight",
    track: { name: "O Fortuna", artist: "Carl Orff", file: "audio/orff-ofortuna.mp3" },
    desc: ["Overwhelming fate, chaos, and lack of control.", "A powerful starting point: this is happening, and it is bigger than me."] },
  { id: "majestic", label: "Majestic", hue: 75,  n: 2, subtitle: "The Significance of the Moment",
    track: { name: "Arrival of the Birds", artist: "The Cinematic Orchestra", file: "audio/cinematic-arrivalbirds.mp3" },
    desc: ["Expands the emotional scale.", "You begin to feel the depth and meaning of what you are losing."] },
  { id: "sad", label: "Sad", hue: 250, n: 3, subtitle: "The Emotional Break",
    track: { name: "Elegy", artist: "Lisa Gerrard & Patrick Cassidy", file: "audio/cassidy-elegy.mp3" },
    desc: ["The true grief hits here.", "Slow, heavy, and deeply human."] },
  { id: "longing", label: "Longing", hue: 290, n: 4, subtitle: "Reaching Back",
    track: { name: "Dawn", artist: "Dario Marianelli", file: "audio/marianelli-dawn.mp3" },
    desc: ["Reflection, and what could have been.", "Softer, more personal sadness."] },
  { id: "lyric", label: "Lyric", hue: 195, n: 5, subtitle: "Understanding & Expression",
    track: { name: "The Ludlows", artist: "James Horner", file: "audio/horner-ludlows.mp3" },
    desc: ["Processing the experience.", "Emotion becomes structured, almost like telling your story."] },
  { id: "jumping", label: "Jumping", hue: 45,  n: 6, subtitle: "Reawakening",
    track: { name: "Clubbed to Death", artist: "Rob Dougan", file: "audio/dougan-clubbed.mp3" },
    desc: ["Energy returns, but it is intense and slightly conflicted.", "A feeling of movement after stillness."] },
  { id: "joyful", label: "Joyful", hue: 135, n: 7, subtitle: "Letting Light Back In",
    track: { name: "Walking on a Dream", artist: "Sophie Hutchings", file: "audio/hutchings-walkingonadream.mp3" },
    desc: ["A sense of emotional lightness.", "Not naive happiness, more like rediscovering it."] },
  { id: "warm", label: "Warm", hue: 350, n: 8, subtitle: "Peace & Integration",
    track: { name: "Awake", artist: "Tycho", file: "audio/tycho-awake.mp3" },
    desc: ["Calm, steady, grounded.", "The feeling of being okay again."] },
];
window.MOODS_STORY = MOODS;

// The original resource-emotion wheel, kept intact. Used in "Emotions" mode.
const MOODS_EMOTIONS = [
  { id: "calm",       label: "Calm",       hue: 250, quadrant: "cool" },
  { id: "safe",       label: "Safe",       hue: 222, quadrant: "cool" },
  { id: "grounded",   label: "Grounded",   hue: 195, quadrant: "cool" },
  { id: "hopeful",    label: "Hopeful",    hue: 152, quadrant: "warm" },
  { id: "curious",    label: "Curious",    hue: 122, quadrant: "warm" },
  { id: "energised",  label: "Energised",  hue: 78,  quadrant: "warm" },
  { id: "tender",     label: "Tender",     hue: 352, quadrant: "soft" },
  { id: "reflective", label: "Reflective", hue: 302, quadrant: "soft" },
];
window.MOODS_EMOTIONS = MOODS_EMOTIONS;
// back-compat alias. Consumers of window.MOODS (spec.jsx's mood-spectrum swatches)
// expect the emotion wheel with its `quadrant` field, not the story stages.
window.MOODS = MOODS_EMOTIONS;

const moodColor = (hue, l, c) => `oklch(${l} ${c} ${hue})`;

// Split a track name into at most two balanced lines so it sits neatly inside a wedge.
function wrapTwo(name) {
  const s = (name || "").trim();
  if (s.length <= 15) return [s];
  const words = s.split(/\s+/);
  if (words.length === 1) return [s.slice(0, 15)];
  let best = 0, bestDiff = Infinity;
  let cum = 0;
  for (let i = 0; i < words.length - 1; i++) {
    cum += words[i].length + 1;
    const diff = Math.abs(cum - s.length / 2);
    if (diff < bestDiff) { bestDiff = diff; best = i; }
  }
  let l1 = words.slice(0, best + 1).join(" ");
  let l2 = words.slice(best + 1).join(" ");
  if (l2.length > 17) l2 = l2.slice(0, 16).trim() + "…";
  return [l1, l2];
}

function wedgePath(cx, cy, rOuter, rInner, a0, a1) {
  const pt = (r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const large = (a1 - a0) > Math.PI ? 1 : 0;
  const [x0o, y0o] = pt(rOuter, a0);
  const [x1o, y1o] = pt(rOuter, a1);
  const [x1i, y1i] = pt(rInner, a1);
  const [x0i, y0i] = pt(rInner, a0);
  return [
    `M ${x0o} ${y0o}`,
    `A ${rOuter} ${rOuter} 0 ${large} 1 ${x1o} ${y1o}`,
    `L ${x1i} ${y1i}`,
    `A ${rInner} ${rInner} 0 ${large} 0 ${x0i} ${y0i}`,
    "Z",
  ].join(" ");
}

function EmotionWheel({ moods, assignments, activeId, running, onSelect, orbRef, onOrbClick, onDropTrack, dropTargeting }) {
  const MOODS = moods || window.MOODS_STORY;
  const C = 300, R_OUT = 268, R_IN = 150;
  const N = MOODS.length;
  const step = (2 * Math.PI) / N;
  const gap = 0.03; // radians of gutter between wedges
  const start = -Math.PI / 2 - step / 2; // center first wedge at top

  return (
    <svg className="wheel-svg" viewBox="0 0 600 600" role="group" aria-label="Emotion wheel">
      <defs>
        {MOODS.map((m) => (
          <radialGradient key={m.id} id={`grad-${m.id}`} cx="50%" cy="42%" r="72%">
            <stop offset="0%"  stopColor={moodColor(m.hue, 0.82, 0.12)} />
            <stop offset="62%" stopColor={moodColor(m.hue, 0.68, 0.122)} />
            <stop offset="100%" stopColor={moodColor(m.hue, 0.54, 0.10)} />
          </radialGradient>
        ))}
      </defs>

      {/* wedges */}
      {MOODS.map((m, i) => {
        const a0 = start + i * step + gap / 2;
        const a1 = start + (i + 1) * step - gap / 2;
        const mid = (a0 + a1) / 2;
        const rLabel = (R_OUT + R_IN) / 2 + 6;
        const lx = C + rLabel * Math.cos(mid);
        const ly = C + rLabel * Math.sin(mid);
        const loaded = !!assignments[m.id];
        const active = activeId === m.id;
        const cls = [
          "wedge",
          loaded ? "is-loaded" : "is-empty",
          active ? "is-active" : "",
          active && running ? "is-playing" : "",
        ].join(" ");
        return (
          <g
            key={m.id}
            className={cls + (dropTargeting ? " is-droptarget" : "")}
            onClick={() => onSelect(m.id)}
            role="button"
            tabIndex={0}
            aria-label={`${m.label}${loaded ? "" : " — no anchor assigned"}`}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(m.id); } }}
            onDragOver={onDropTrack ? (e) => { e.preventDefault(); e.currentTarget.classList.add("is-dragover"); } : undefined}
            onDragLeave={onDropTrack ? (e) => { e.currentTarget.classList.remove("is-dragover"); } : undefined}
            onDrop={onDropTrack ? (e) => { e.preventDefault(); e.currentTarget.classList.remove("is-dragover"); const id = e.dataTransfer.getData("text/emdr-lib"); if (id) onDropTrack(m.id, id); } : undefined}
          >
            <path
              className="wedge-fill"
              d={wedgePath(C, C, R_OUT, R_IN, a0, a1)}
              fill={`url(#grad-${m.id})`}
              style={{ "--hue": m.hue }}
            />
            <text className="wedge-label" x={lx} y={loaded && assignments[m.id].source === "audio" ? ly - 7 : ly - 2}>{m.label}</text>
            {!loaded && (
              <text className="wedge-plus" x={lx} y={ly + 17}>+ add music</text>
            )}
            {loaded && assignments[m.id].source === "audio" && (() => {
              const lines = wrapTwo(assignments[m.id].name);
              const baseY = lines.length > 1 ? ly + 6 : ly + 12;
              return (
                <text className="wedge-track" x={lx} y={baseY}>
                  {lines.map((ln, k) => <tspan key={k} x={lx} dy={k === 0 ? 0 : 13}>{ln}</tspan>)}
                </text>
              );
            })()}
          </g>
        );
      })}

      {/* bilateral track + orb (the orb IS the audio pan signal) */}
      <line className="orb-track" x1={C - 130} y1={C} x2={C + 130} y2={C} />
      <g className="orb" ref={orbRef} transform={`translate(${C} ${C})`} onClick={(e) => { e.stopPropagation(); onOrbClick && onOrbClick(); }} style={{ cursor: "pointer" }}>
        <circle className="orb-hit" cx="0" cy="0" r="24" fill="transparent" />
        <circle className="orb-halo" cx="0" cy="0" r="20" />
        <circle className="orb-core" cx="0" cy="0" r="7" />
      </g>
    </svg>
  );
}

window.EmotionWheel = EmotionWheel;
