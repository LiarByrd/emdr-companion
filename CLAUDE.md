# CLAUDE.md

Guidance for working in this codebase. Read this before making changes.

## What this is

EMDR Companion is a single-page, build-free browser app: a clinician-operated aid
for delivering auditory bilateral stimulation during EMDR resource-installation
work. It runs entirely client-side with no server, no bundler, and no npm install
step. The whole app is plain files opened in a browser.

## Architecture

### Build-free, in-browser transpilation

There is no build step. [EMDR Companion.html](EMDR%20Companion.html) loads React,
ReactDOM, and Babel Standalone, then the browser transpiles the `.jsx` files at
load time via `<script type="text/babel" src="...">`. Editing a `.jsx` file and
refreshing the page is the entire development loop.

The three libraries are **vendored locally** in [vendor/](vendor/) (production
builds of React 18.3.1, ReactDOM 18.3.1, and Babel Standalone 7.27.3) so the app
works fully offline. Do not repoint these at a CDN — offline operation is a hard
requirement (see the README's offline-first rationale).

Babel still transpiles in the browser at runtime. That is intrinsic to the
build-free design; the console warning about the in-browser transformer is
expected and harmless. Removing it would mean introducing a build pipeline, which
is a deliberate architectural decision, not a casual change.

### The `window` globals module system

There is no module system (no `import`/`export`, no bundler). Files share code by
attaching to `window` and reading it back. Each file defines its components/data,
then assigns them to `window` at the bottom; later files consume them.

Exports by file:

- [audio-engine.js](audio-engine.js) → `window.BilateralEngine`, `window.BEDS`,
  `window.MUSIC_SUGGESTIONS`
- [wheel.jsx](wheel.jsx) → `window.EmotionWheel`, `window.MOODS_STORY`,
  `window.MOODS_EMOTIONS`, `window.MOODS`
- [modal.jsx](modal.jsx) → `window.MusicModal`
- [spec.jsx](spec.jsx) → `window.SpecDrawer`
- [library.jsx](library.jsx) → `window.LibraryModal`, `window.StoryEditor`
- [render.js](render.js) → `window.EMDRRender`
- [sequencer.jsx](sequencer.jsx) → `window.SequencerDrawer`, `window.normalizeStep`,
  `window.makeStep`
- [tweaks-panel.jsx](tweaks-panel.jsx) → `useTweaks`, `TweaksPanel`, `TweakRadio`,
  `TweakSelect`, and the rest of the `Tweak*` control family (via `Object.assign`)
- [app.jsx](app.jsx) → mounts the React root; also stashes `window.__engine` and
  `window.__hintT` for cross-call state

The HTML itself defines `window.openEvidence` / `window.closeEvidence` inline for
the evidence overlay.

Consequences to keep in mind:

- Components are rendered behind guards like `{window.LibraryModal && <LibraryModal .../>}`
  because a `.jsx` file might not have finished transpiling when `app.jsx` first
  evaluates. Keep that pattern when adding components.
- `window.MOODS` is a **back-compat alias for the emotions wheel**
  (`MOODS_EMOTIONS`), not the story stages. [spec.jsx](spec.jsx) reads
  `window.MOODS` expecting the `quadrant` field, which only the emotions data has.
  If you point `window.MOODS` at the story stages, the Design-spec drawer renders
  "undefined". This was previously wired wrong and has been fixed; do not undo it.

### Load order (matters)

Scripts load in this exact order at the bottom of the HTML, and the order is
load-bearing:

1. `vendor/react.production.min.js`
2. `vendor/react-dom.production.min.js`
3. `vendor/babel.min.js`
4. `audio-engine.js` (defines the engine + data the others read)
5. `tweaks-panel.jsx`
6. `wheel.jsx` (defines `MOODS_STORY` / `MOODS_EMOTIONS`)
7. `modal.jsx`
8. `spec.jsx`
9. `library.jsx`
10. `render.js`
11. `sequencer.jsx` (defines `normalizeStep` / `makeStep`)
12. `app.jsx` (consumes everything; renders the root)

`app.jsx` must stay last. Anything it reads at module-evaluation time (for example
`window.MOODS_STORY`, `window.BEDS`) must be defined by a file earlier in the list.

## Where state lives

### localStorage keys

All keys are namespaced `emdr.*`:

- `emdr.story.custom.v1` — per-stage story customisations (renamed labels,
  subtitles, descriptions). The 8-stage journey ships as a worked example;
  edits are layered on top and persisted here.
- `emdr.assign.story.v1`, `emdr.assign.emotions.v1` — per-mode assignment maps
  (best-effort; blob URLs are deliberately skipped because they cannot survive a
  reload).
- `emdr.assignMap.story.v1`, `emdr.assignMap.emotions.v1` — which library track
  ids are assigned to each slot, per mode (stored as ids; blobs resolve from the
  IndexedDB library at load time).
- `emdr.sequence.v1` — the current working sequence.
- `emdr.sequences.saved.v1` — named saved sequences.
- `emdr.mode` — last active mode (`story` or `emotions`).
- `emdr.toneFreq`, `emdr.orbGlow`, `emdr.orbMove` — orb/tone preferences.

The `useTweaks` values (theme, motion, readout units, orb colour) are **not** in
localStorage — `tweaks-panel.jsx` persists them via a host `postMessage` protocol
(`__edit_mode_set_keys`), which rewrites the `EDITMODE` block in `app.jsx` on disk.
Outside that host, tweak changes live only in memory for the session.

### IndexedDB

Database `emdr-companion`, version 2, with two object stores:

- `library` — every loaded track, stored once, keyed by its own id
  (`{ id, name, blob }`). This is the real audio store; the actual audio bytes
  live here, survive reloads, and work offline.
- `tracks` — a per-stage track store (`idbSaveTracks` / `idbLoadTracks`). Note:
  these helpers exist but are largely superseded by the `library` store and the
  slot-assignment model. Treat `library` as the source of truth for audio.

On first mount, `app.jsx` reads the `library` store, recreates object URLs for
each blob, and resolves each mode's assignment map into playable entries.

## The bilateral engine and the phase-lock constraint

[audio-engine.js](audio-engine.js) (`BilateralEngine`) is the heart of the app.
Understand this before touching audio.

### The signal path

A soft cue tone (and/or the assigned music/bed) is routed through a single
`StereoPannerNode`. The pan position oscillates left-to-right as a sine wave:

- **Pace** = the LFO frequency (Hz)
- **Width** = the LFO amplitude (0..1, scaled by `panScale`)

Crucially, the pan is driven at **audio rate** by a dedicated oscillator
(`panLfo → panDepth → panner.pan`), **not** by per-frame JavaScript writes.
Per-frame writes to an `AudioParam` cause zipper noise / crackle on steady tones;
an audio-rate signal is smooth. Do not "simplify" this back to JS-driven panning.

### The phase-lock constraint (important)

The on-screen orb must show exactly what the client hears. To guarantee this, the
visual is **not** computed from a separate JS counter (which would drift out of
phase with the audio). Instead an `AnalyserNode` (`panAnalyser`) taps the *same*
`panDepth` signal that drives the panner, and both the engine loop and `app.jsx`'s
orb loop read the most recent sample from that analyser to position the orb.

If you change how panning is generated, you must keep the analyser tapping the
same node that feeds `panner.pan`, or the orb and audio will desync. "What you see
is what the client hears" is a stated clinical property, not a nicety.

### Other engine details

- `source` is `"music"` or `"tone"`; only one pans at a time.
- A master `DynamicsCompressor` acts as a soft limiter to catch summing peaks.
- Ambient beds (`window.BEDS`) are generated, royalty-free synth pads (one per
  emotion) — oscillators + per-voice shimmer + a generated convolution reverb.
  The dry path pans; the reverb send stays centred for a sense of space.
- `detectBPM` decodes a window of a track offline and autocorrelates an onset
  envelope to estimate tempo; `matchTempo` in `app.jsx` uses it to set a calm pace.
- [render.js](render.js) reuses the same panning maths offline to bake the
  left-right motion into exported WAVs (per-clip zip or one glued playlist). It
  has its own hand-rolled WAV encoder and a minimal STORED-ZIP writer.

## Gotchas before making changes

- **No build step.** Edit a `.jsx`, refresh the browser. There is nothing to
  compile and no `package.json`.
- **Load order is fragile.** Adding a file means inserting its `<script>` in the
  right place and remembering `app.jsx` stays last.
- **Globals, not imports.** New shared code must be attached to `window` and read
  back; guard component usage with `{window.X && ...}`.
- **`window.MOODS` is the emotions wheel, not the story.** See above.
- **Blob URLs do not survive reload.** Persistence of audio is via IndexedDB
  blobs re-objectURL'd on mount, not via the URL strings. Assignment persistence
  deliberately skips `blob:` URLs.
- **The default story tracks point at an `audio/` folder that is not shipped**
  (`audio/orff-ofortuna.mp3`, etc.), and `window.__AUDIO` is referenced but never
  defined. This is by design: the app is bring-your-own-music. Story mode has no
  playable audio out of the box until the clinician loads their own files into the
  library. Do not treat the missing folder as a bug.
- **Empty `catch (e) {}` is pervasive** around localStorage, IndexedDB, and audio
  calls — intentional resilience, but it means failures are silent. When debugging,
  add temporary logging inside the relevant catch.
- **`tweaks-panel.jsx` is a shared scaffold** marked `@ds-adherence-ignore` and
  speaks a host `postMessage` protocol. Outside that host it degrades gracefully
  (tweaks persist only in memory). Avoid reworking it unless that is the task.
- **`App` is one large component** (roughly a thousand lines, many hooks, the
  sequence runtime inline). Extraction is reasonable but only worthwhile alongside
  a build step.

## Clinical framing

This is a delivery aid, not a medical device, diagnostic tool, or standalone
treatment. It is resource-focused (no distressing states) and maps to Resource
Development and Installation. The Evidence and guidance overlay in the HTML is
candid that bilateral stimulation within RDI specifically is debated. Keep that
honesty intact; do not overstate efficacy in copy or UI.
