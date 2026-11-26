// s151: Canvas-port spike, step 4. Procedural sfx, line-for-line port of core/sfx.gd
// (session 43): every sound is synthesised at load into mono PCM16 at 22,050 Hz; the build
// ships no audio files. Playback follows Godot's own web hand-off (its WEB_JS shim): one
// lazy AudioContext, one shared gain, one AudioBufferSourceNode per play; the context
// resumes on the first gesture. A small LCG keeps the noise identical to the GDScript.
(function (root) {
  const RATE = 22050, TAU = Math.PI * 2;
  let seed = 12345;
  const rnd = () => { seed = (((Math.imul(seed, 1103515245) + 12345) | 0) >>> 0) & 0x7fffffff; return seed / 0x7fffffff * 2 - 1; };
  const nOf = s => Math.max(1, Math.trunc(s * RATE));
  function toneSweep(sec, f0, f1, amp, decay) { const n = nOf(sec), out = new Float64Array(n); let ph = 0;
    for (let i = 0; i < n; i++) { const t = i / RATE, f = f0 + (f1 - f0) * (t / sec);
      ph += TAU * f / RATE;
      out[i] = amp * Math.exp(-decay * t) * Math.min(1, t * 400) * (Math.sin(ph) * 0.8 + Math.sin(ph * 2) * 0.2); }
    return out; }
  function tick(at, f, amp) { const n = nOf(0.035), out = new Float64Array(n);
    for (let i = 0; i < n; i++) { const t = i / RATE;
      out[i] = amp * Math.exp(-140 * t) * (Math.sin(TAU * f * t) * 0.6 + rnd() * 0.4); }
    return [at, out]; }
  function thud(at, sec, f, amp) { const n = nOf(sec), out = new Float64Array(n); let ph = 0;
    for (let i = 0; i < n; i++) { const t = i / RATE;
      ph += TAU * f * (1 + 1.5 * Math.exp(-30 * t)) / RATE;
      out[i] = amp * Math.exp(-6 / sec * t) * Math.sin(ph); }
    return [at, out]; }
  function noise(at, sec, amp, decay) { const n = nOf(sec), out = new Float64Array(n); let lp = 0;
    for (let i = 0; i < n; i++) { const t = i / RATE;
      lp = lp * 0.7 + rnd() * 0.3;
      out[i] = amp * Math.exp(-decay * t) * lp * 2; }
    return [at, out]; }
  function bell(at, sec, f, amp) { const parts = [[0.5, 0.35, 1.2], [1.0, 0.5, 1.8], [1.19, 0.3, 2.4], [1.5, 0.22, 3.0], [2.0, 0.4, 3.6], [2.74, 0.12, 5.0], [3.76, 0.08, 7.0]];
    const n = nOf(sec), out = new Float64Array(n);
    for (let i = 0; i < n; i++) { const t = i / RATE; let s = 0;
      for (const p of parts) s += p[1] * Math.exp(-p[2] * t) * Math.sin(TAU * f * p[0] * t);
      out[i] = amp * Math.min(1, t * 800) * s * 0.55 + (t < 0.05 ? rnd() * 0.25 * Math.exp(-90 * t) : 0); }
    return [at, out]; }
  function mix(layers, sec) { const n = nOf(sec), out = new Float64Array(n);
    for (const l of layers) { const off = Math.trunc(l[0] * RATE), d = l[1];
      for (let i = 0; i < d.length; i++) if (off + i < n) out[off + i] += d[i]; }
    return out; }
  function toPCM(x) { const d = Array.isArray(x) ? x[1] : x; let peak = 0;
    for (const v of d) peak = Math.max(peak, Math.abs(v));
    const g = peak > 0.9 ? 0.9 / peak : 1, out = new Int16Array(d.length);
    for (let i = 0; i < d.length; i++) out[i] = Math.trunc(Math.max(-1, Math.min(1, d[i] * g)) * 32767);
    return out; }
  const streams = {
    jump: toPCM(toneSweep(0.09, 520.0, 880.0, 0.25, 30.0)),
    click: toPCM(mix([tick(0.0, 2400.0, 0.5), tick(0.045, 1800.0, 0.45), tick(0.09, 3000.0, 0.35)], 0.14)),
    refuse: toPCM(mix([tick(0.0, 300.0, 0.6), tick(0.07, 260.0, 0.5)], 0.16)),
    stomp: toPCM(mix([thud(0.0, 0.18, 110.0, 0.8), noise(0.0, 0.05, 0.35, 60.0)], 0.2)),
    fling: toPCM(toneSweep(0.25, 900.0, 300.0, 0.3, 10.0)),
    crush: toPCM(mix([noise(0.0, 0.22, 0.7, 14.0), thud(0.0, 0.25, 70.0, 0.8), tick(0.02, 1200.0, 0.5)], 0.3)),
    fall: toPCM(toneSweep(0.45, 440.0, 110.0, 0.3, 4.0)),
    wound: toPCM(mix([tick(0.0, 2000.0, 0.4), tick(0.08, 2200.0, 0.4), tick(0.16, 2400.0, 0.4), bell(0.22, 0.6, 1046.0, 0.25)], 0.85)),
    toll: toPCM(mix([thud(0.0, 0.6, 70.0, 0.8), bell(0.03, 1.1, 196.0, 0.45)], 1.15)),  // s267: the Rack's hammer fall - a short deep bell, distinct from the long strike bell
    cock: toPCM(mix([tick(0.0, 900.0, 0.35), tick(0.09, 1150.0, 0.3)], 0.12)),  // s268: the Rack rope re-cocks - a quiet two-tick ratchet
    strike: toPCM(bell(0.0, 2.4, 262.0, 0.85)),
    seize: toPCM(mix([noise(0.0, 1.2, 0.5, 2.5), thud(0.0, 1.2, 55.0, 0.7)], 1.2)),
    warn: toPCM(mix([tick(0.0, 700.0, 0.45), tick(0.12, 700.0, 0.45)], 0.18)),
  };
  const api = { RATE, streams, toPCM, toneSweep, tick, thud, noise, bell, mix };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  // ---- page playback (Godot's WEB_JS hand-off, now built in-page) ----
  if (root.msSfx) return;
  const S = root.msSfx = { ctx: null, out: null, bufs: {}, muted: false, plays: 0 };
  function ensure() { if (S.ctx) return S.ctx;
    const AC = root.AudioContext || root.webkitAudioContext; if (!AC) return null;
    S.ctx = new AC(); S.out = S.ctx.createGain(); S.out.gain.value = S.muted ? 0 : 1; S.out.connect(S.ctx.destination); return S.ctx; }
  function decode(name) { const p = streams[name], b = S.ctx.createBuffer(1, p.length, RATE), ch = b.getChannelData(0);
    for (let i = 0; i < p.length; i++) ch[i] = p[i] / 32768; S.bufs[name] = b; }
  S.build = function () { const t = performance.now(); if (!ensure()) return; for (const n in streams) decode(n); S.buildMs = performance.now() - t; };
  S.play = function (name, g) { const c = ensure(); if (!c || !S.bufs[name]) return;
    if (c.state === 'suspended') c.resume();
    const src = c.createBufferSource(); src.buffer = S.bufs[name];
    if (g < 0.999) { const gn = c.createGain(); gn.gain.value = g; src.connect(gn); gn.connect(S.out); } else src.connect(S.out);
    src.start(); S.plays += 1; };
  S.mute = function (on) { S.muted = !!on; if (S.out) S.out.gain.value = on ? 0 : 1; };
  S.buzzes = 0; S.buzz = function (ms) { S.buzzes += 1; try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {} };
  const wake = () => { const c = ensure(); if (c && c.state === 'suspended') c.resume(); };
  ['touchstart', 'touchend', 'pointerdown', 'keydown', 'mousedown'].forEach(e => root.addEventListener(e, wake, { capture: true, passive: true }));
  S.build();
})(typeof window !== 'undefined' ? window : globalThis);
