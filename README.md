# EMDR Companion

A clinician-operated aid for delivering **auditory bilateral stimulation** during
EMDR resource-installation work. It provides a calming sound and a left-to-right
audio cue whose pace and width you control, with an on-screen orb that moves in
exact time with what the client hears.

This is a delivery aid, not a medical device, a diagnostic tool, or a standalone
treatment. It does not replace EMDR training, clinical judgement, or the full
eight-phase protocol. It should be used inside a properly trained EMDR practice.

## What it does

- **Bilateral cue.** A soft tone (or your chosen music) is panned smoothly left to
  right. **Pace** sets the left-to-right cycles per second; **Width** sets how far
  the sound travels from centre. The audible pan and the on-screen orb are driven
  by the same signal, so what you see is what the client hears.
- **Two modes.**
  - *Story* — an editable 8-stage journey, shipped as a worked example. Every
    stage's name and meaning can be renamed and is saved.
  - *Emotions* — a resource wheel of eight states, each backed by a generated,
    royalty-free ambient pad.
- **Bring your own music.** Load your own audio and assign tracks to stages or
  emotions (see below).
- **Pace presets** (Settle / Gentle / Wide) and a "match pace to music tempo"
  helper that estimates a track's BPM and sets a calm pace.
- **Focus mode.** A full-screen, low-distraction view with just the orb and minimal
  controls, which fade out when idle.
- **Sequence builder.** Build a tailored playlist: trim each track, set its pace,
  width, volume and fade, then play it live or **export** the panned audio as WAV
  (one glued playlist, or a zip of individual clips). The left-right motion is
  baked into the exported files.
- **Evidence and guidance.** A built-in overlay explains why the tool works the way
  it does, with references and an honest account of the limits of the evidence.

## Running it

This is a static, build-free app — there is nothing to compile and no
`npm install`. You just need to serve the folder over HTTP.

### With Live Server (recommended)

1. Open the project folder in Visual Studio Code.
2. Install the **Live Server** extension (`ritwickdey.LiveServer`) if you have not
   already.
3. Right-click [EMDR Companion.html](EMDR%20Companion.html) and choose
   **"Open with Live Server"** (or click **Go Live** in the status bar).
4. Your browser opens the app from a local `http://` address.

Serving over HTTP (rather than double-clicking the file) is recommended because it
matches how the browser loads the vendored scripts and audio most reliably.

### Loading your music

The app is **bring-your-own-music**. It ships with no audio files.

1. Open the **Library** (top bar).
2. Add individual files, a whole folder, or a `.zip` of audio — or drag and drop
   them anywhere onto the app.
3. Assign each track to a story stage or an emotion using the **Assign to...**
   menu (a track can go in more than one place), or drag a library track straight
   onto a wheel segment.
4. Press **Start**, or build a sequence.

Your audio is stored locally in the browser (IndexedDB) and **stays on the device**.
Nothing is uploaded anywhere. Loaded tracks survive a reload and a mode switch.

Supported formats: MP3, WAV, OGG, M4A, AAC, FLAC (and zips of these). If a state
has no music assigned, the app falls back to a pure bilateral tone, which needs no
audio at all.

## Offline-first design

This tool is built to run **fully offline**, including in air-gapped or restricted
clinical environments with no general internet access.

- **No CDN dependencies.** React, ReactDOM, and Babel are vendored locally in
  [vendor/](vendor/). The app does not fetch any code at runtime, so it works with
  no internet connection.
- **No server, no backend, no accounts.** Everything runs in the browser.
- **Your data stays local.** Music and settings live in the browser's own storage
  (IndexedDB and localStorage) on the clinician's device. There is no upload, no
  telemetry, and no external service in the audio path.
- **Self-contained audio.** The built-in ambient beds are generated in the browser
  with the Web Audio API; they are not downloaded.
- **Vendored fonts.** The Mulish typeface is vendored locally in
  [vendor/fonts/](vendor/fonts/), so the app makes **no external network requests
  at all**.

## Project layout

| File | Role |
| --- | --- |
| [EMDR Companion.html](EMDR%20Companion.html) | Entry point: all CSS, the evidence overlay, and the ordered script loads |
| [app.jsx](app.jsx) | Main app shell, console controls, mode switching, library, sequence runtime, persistence |
| [audio-engine.js](audio-engine.js) | The bilateral audio engine, generated ambient beds, BPM detection |
| [wheel.jsx](wheel.jsx) | The SVG wheel and the story/emotion data |
| [modal.jsx](modal.jsx) | Per-slot music and stage-meaning editor |
| [library.jsx](library.jsx) | Music library and story-stage editor |
| [sequencer.jsx](sequencer.jsx) | Sequence builder (advanced playlist and export) |
| [render.js](render.js) | Offline render of bilateral-panned audio to WAV |
| [spec.jsx](spec.jsx) | Developer design-spec drawer |
| [tweaks-panel.jsx](tweaks-panel.jsx) | Reusable tweaks panel and form-control helpers |
| [vendor/](vendor/) | Vendored React, ReactDOM, and Babel (for offline use) |

Developers: see [CLAUDE.md](CLAUDE.md) for architecture, the `window`-globals module
system, script load order, where state is stored, and the bilateral engine's
phase-lock constraint.

## A note on the evidence

EMDR's efficacy for PTSD is well supported and recommended by major guidelines
(including the WHO and NICE). However, there is no single agreed mechanism, and the
contribution of bilateral stimulation *within resource installation specifically*
is less established and actively debated. Treat this tool as clinically useful and
promising, not settled science, and follow the client's response over any default.
The in-app Evidence and guidance overlay gives the fuller picture and references.
