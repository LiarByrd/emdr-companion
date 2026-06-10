/* EMDR Companion — offline render of bilateral-panned audio to WAV.
 * Reuses the live engine's panning maths (audio-rate LFO, panScale floor) but
 * renders to a buffer so the user can EXPORT tracks with the side-to-side motion
 * baked in. Pure utility, no React. Everything runs offline.
 */
(function () {
  let _ctx = null;
  function ctx() {
    if (!_ctx) _ctx = new (window.AudioContext || window.webkitAudioContext)();
    return _ctx;
  }

  const cache = new Map(); // url -> decoded AudioBuffer

  async function decode(src) {
    const key = (src instanceof Blob) ? src : String(src);
    if (cache.has(key)) return cache.get(key);
    const ab = (src instanceof Blob) ? await src.arrayBuffer() : await (await fetch(src)).arrayBuffer();
    const buf = await ctx().decodeAudioData(ab);
    cache.set(key, buf);
    return buf;
  }

  // Render `seconds` of `buffer` with a bilateral pan at `rate` Hz / `width` (0..1).
  // Adds short fades so glued segments don't click. Returns an AudioBuffer (stereo).
  async function renderSegment(buffer, opts) {
    const o = opts || {};
    const rate = Math.max(0.05, o.rate || 0.6);
    const width = Math.max(0, Math.min(1, o.width == null ? 0.85 : o.width));
    const vol = o.vol == null ? 1 : o.vol;
    const panScale = o.panScale == null ? 0.9 : o.panScale;
    const seconds = Math.max(1, o.seconds || 30);
    const startAt = Math.max(0, o.startAt || 0);
    const sr = buffer.sampleRate;
    const fadeIn = Math.min(0.08, seconds / 4);
    const fadeOut = Math.min(0.6, seconds / 3);
    const outLen = Math.ceil(seconds * sr);
    const off = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(2, outLen, sr);

    const src = off.createBufferSource();
    src.buffer = buffer;
    src.loop = seconds > (buffer.duration - startAt); // loop to fill if the segment is short
    if (src.loop) { src.loopStart = 0; src.loopEnd = buffer.duration; }

    const pan = off.createStereoPanner();
    const lfo = off.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = rate;
    const depth = off.createGain();
    depth.gain.value = width * panScale;
    lfo.connect(depth);
    depth.connect(pan.pan);

    const env = off.createGain();
    env.gain.setValueAtTime(0, 0);
    env.gain.linearRampToValueAtTime(vol, fadeIn);
    env.gain.setValueAtTime(vol, Math.max(fadeIn, seconds - fadeOut));
    env.gain.linearRampToValueAtTime(0, seconds);

    src.connect(env);
    env.connect(pan);
    pan.connect(off.destination);
    lfo.start();
    src.start(0, startAt);
    return await off.startRendering();
  }

  // Glue several stereo AudioBuffers end-to-end into one (assumes equal sample rate).
  function concat(buffers) {
    const sr = buffers[0].sampleRate;
    const total = buffers.reduce((a, b) => a + b.length, 0);
    const out = ctx().createBuffer(2, total, sr);
    for (let ch = 0; ch < 2; ch++) {
      const od = out.getChannelData(ch);
      let off = 0;
      for (const b of buffers) { od.set(b.getChannelData(ch), off); off += b.length; }
    }
    return out;
  }

  // 16-bit PCM WAV, peak-normalised to avoid clipping.
  function encodeWAV(buffer, targetPeak) {
    const tp = targetPeak == null ? 0.97 : targetPeak;
    const L = buffer.getChannelData(0), R = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : L;
    const len = buffer.length, sr = buffer.sampleRate;
    let peak = 0;
    for (let i = 0; i < len; i++) { const a = Math.abs(L[i]); if (a > peak) peak = a; const b = Math.abs(R[i]); if (b > peak) peak = b; }
    const g = peak > 0 ? tp / peak : 1;
    const blockAlign = 4, dataLen = len * blockAlign;
    const ab = new ArrayBuffer(44 + dataLen), dv = new DataView(ab);
    let p = 0;
    const ws = (s) => { for (let i = 0; i < s.length; i++) dv.setUint8(p++, s.charCodeAt(i)); };
    ws("RIFF"); dv.setUint32(p, 36 + dataLen, true); p += 4; ws("WAVE"); ws("fmt ");
    dv.setUint32(p, 16, true); p += 4; dv.setUint16(p, 1, true); p += 2; dv.setUint16(p, 2, true); p += 2;
    dv.setUint32(p, sr, true); p += 4; dv.setUint32(p, sr * blockAlign, true); p += 4;
    dv.setUint16(p, blockAlign, true); p += 2; dv.setUint16(p, 16, true); p += 2;
    ws("data"); dv.setUint32(p, dataLen, true); p += 4;
    for (let i = 0; i < len; i++) {
      let l = L[i] * g; if (l > 1) l = 1; else if (l < -1) l = -1; dv.setInt16(p, l < 0 ? l * 0x8000 : l * 0x7FFF, true); p += 2;
      let r = R[i] * g; if (r > 1) r = 1; else if (r < -1) r = -1; dv.setInt16(p, r < 0 ? r * 0x8000 : r * 0x7FFF, true); p += 2;
    }
    return new Blob([ab], { type: "audio/wav" });
  }

  // Minimal STORED (uncompressed) ZIP writer — bundles several blobs for one download.
  async function zip(entries) { // [{ name, blob }]
    const enc = new TextEncoder();
    const u16 = (v) => [v & 255, (v >> 8) & 255];
    const u32 = (v) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >> 24) & 255];
    // CRC32
    const table = zip._t || (zip._t = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })());
    const crc32 = (u8) => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = table[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
    const locals = [], centrals = []; let offset = 0;
    for (const e of entries) {
      const data = new Uint8Array(await e.blob.arrayBuffer());
      const nameB = enc.encode(e.name);
      const crc = crc32(data);
      const lh = [...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nameB.length), ...u16(0), ...nameB];
      const local = new Uint8Array(lh.length + data.length);
      local.set(lh, 0); local.set(data, lh.length);
      locals.push(local);
      centrals.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nameB.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...nameB]));
      offset += local.length;
    }
    const cdStart = offset; let cdLen = 0; centrals.forEach((c) => cdLen += c.length);
    const eocd = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(entries.length), ...u16(entries.length), ...u32(cdLen), ...u32(cdStart), ...u16(0)]);
    return new Blob([...locals, ...centrals, eocd], { type: "application/zip" });
  }

  function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 1500);
  }

  window.EMDRRender = { decode, renderSegment, concat, encodeWAV, zip, download };
})();
