// s140: Canvas port of core/bot.gd (the test pilot) and Level.try_move / moves_from.
// Plans the shortest route over the node graph, then searches from the live state for an
// input script that lands on the next node, commits it and replays it open-loop.
// Browser script (window.MSB) or node module.
(function (root) {
  const MSM = (typeof module !== 'undefined' && module.exports) ? require('./mechanic.js') : root.MSM;
  const UP = -Math.PI / 2, lerp = (a, b, t) => a + (b - a) * t;
  function clone(m) {
    const c = Object.assign(new MSM.Mechanic(m.train), m);
    c.pos = { x: m.pos.x, y: m.pos.y }; c.vel = { x: m.vel.x, y: m.vel.y };
    // s266: deathLog is an array (reference), so Object.assign shared the live mech's
    // log and sim deaths polluted it (GD clone fixed the same way). The clone starts clean.
    c.deathLog = [];
    c.isClone = true;  // s1086: probes tag clone events so trial replays separate from the real game in PROBELOG
    return c;
  }
  function tryMove(src, i, a, rd, jump, rd2 = 0, sw = 100000) {
    const m = new MSM.Mechanic(src.train);
    m.gearPos = src.gearPos; m.gearR = src.gearR; m.ledges = src.ledges; m.jumpSpeed = src.jumpSpeed; m.killY = src.killY;
    if (i >= m.gearPos.length) m.placeOnLedge(i - m.gearPos.length, a);
    else { m.placeOn(i, a); if (m.pinchGear() >= 0) return -1; }
    if (jump) m.pressJump();
    let left = false;
    const esc = escSeed(src);
    for (let k = 0; k < 240; k++) {
      m.step(1 / 60, k < sw ? rd : rd2); escTick(m, esc);
      if (m.crushed || m.fell) return -1;
      if (m.node() < 0) left = true; else if (left) return m.node();
    }
    return -1;
  }
  function escSeed(m) { const e = m.train && m.train.escap; return e ? { p: e.p, lock: e.lock, cue: e.cue, ph: e.ph } : null; }  // s1359: a trial-local copy of the escap clock (live ph is never mutated)
  function escTick(m, esc) { if (!esc) return; esc.ph += 1 / 60; if (esc.ph >= esc.p) esc.ph -= esc.p; m.escapOwn = esc.ph >= esc.p - esc.lock;  // s1361: the trial clock now matches Hour.step's order (advance, then the mech reads the new phase)
    // s1361: the grip fling lived ONLY in Hour.step, so trials never flung: doomed land-and-hold scripts on fast wheels looked legal in-trial and got committed, then live the lock release flung the pilot off (the h14 bounce loop). Trials now fling exactly as the hour does.
    if (m.gripRpm > 0 && m.onGear >= 0 && !m.fell && Math.abs(m.rpmView(m.onGear)) >= m.gripRpm) { const sv = m.surfaceVelocity(m.onGear, m.theta); m.vel = { x: sv.x + Math.cos(m.theta) * 90, y: sv.y + Math.sin(m.theta) * 90 }; m.airCarry = sv.x; m.onGear = -1; m.coyote = m.coyoteTime; } }  // s1359: advance the trial's own clock; the flag lands on the MECH (trials share the live train, so a train write would stomp the live lock)
  function movesFrom(m, i) {
    const out = [];
    for (let k = 0; k < 9; k++) {
      let a = UP + lerp(-0.9, 0.9, k / 8) * m.walkArc;
      if (i >= m.gearPos.length) { const L = m.ledges[i - m.gearPos.length]; a = lerp(L.x + 2, L.x + L.w - 2, k / 8); }
      for (const rd of [-1, 0, 1]) {
        for (const jump of [true, false]) {
          if (!jump && rd === 0) continue;
          const j = tryMove(m, i, a, rd, jump);
          if (j >= 0 && j !== i && !out.includes(j)) out.push(j);
        }
        for (const rd2 of [-1, 0, 1]) {
          if (rd2 === rd) continue;
          for (const sw of [12, 22]) { const j2 = tryMove(m, i, a, rd, true, rd2, sw); if (j2 >= 0 && j2 !== i && !out.includes(j2)) out.push(j2); }
        }
      }
    }
    if (typeof window !== 'undefined' && window.__PROBE && i === 2) { const key = out.join(',') + '@' + Math.floor(m.t / 3); if (!(window.__MFSET = window.__MFSET || new Set()).has(key)) { window.__MFSET.add(key); (window.__MF = window.__MF || []).push([+m.t.toFixed(2), i, out.join(',')]); } }  // s1364: probe-only adjacency recording for gear 2
    return out;
  }
  // s1537: max route hop for the rest pick/plan; 0 caps nothing
  const REST_HOP = 120;
  // s1537: center position of a route node (gear center or ledge center), for hop-length caps.
  function npos(m, n) { if (n < m.gearPos.length) return m.gearPos[n]; const L = m.ledges[n - m.gearPos.length]; return { x: L.x + L.w / 2, y: L.y + L.h / 2 }; }
  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }  // s1539: helper for the REST_HOP BFS cap (used only when maxHop > 0)
  // s1011: blocked - directed edges the executor could not land (see Bot.decide); the
  // router plans around them. Empty by default, so shipped hours keep their baseline paths.
  function route(m, start, to, blocked = [], maxHop = 0) {
    if (m.train && m.train.escap) m.train.escapFrozen = m.train.escap.ph >= m.train.escap.p - m.train.escap.lock;  // s1359: route always reads live lock truth, never a trial's leftover flag
    const __cue = !!(m.train && m.train.escap && m.train.escap.ph >= m.train.escap.p - m.train.escap.lock - m.train.escap.cue && m.train.escap.ph < m.train.escap.p - m.train.escap.lock);  // s1363: in the cue a jump launched now lands after the lock freezes the wheels, so og nodes are routeable again (the oglate check still gates every real trial)
    const prev = new Map([[start, -1]]), q = [start], __rej = [];
    while (q.length) { const n = q.shift(); if (n === to) break; for (const k of movesFrom(m, n)) { if (blocked.includes(n + '>' + k)) { __rej.push([n, k, 'blk']); continue; } if (!prev.has(k)) { if (maxHop > 0 && dist(npos(m, n), npos(m, k)) > maxHop) { continue; } if (m.gripRpm > 0 && k < m.gearPos.length && k !== start && !__cue && Math.abs(m.train.rpmView(k)) >= m.gripRpm) { __rej.push([n, k, +Math.abs(m.train.rpmView(k)).toFixed(1)]); continue; } prev.set(k, n); q.push(k); } } }  // s229: the grip line - a fast wheel is no route node (start exempt)
    if (!prev.has(to)) { if (typeof window !== 'undefined' && window.__PROBE) { window.__PREJ = window.__PREJ || []; if (window.__PREJ.length < 100) window.__PREJ.push([+m.t.toFixed(2), start, to, __rej.slice(0, 24)]); } return []; }
    const out = [to]; while (prev.get(out[0]) >= 0) out.unshift(prev.get(out[0]));
    return out;
  }
  let HAZ = []; // s1334: the haz rejection itself must be window-independent - the browser gate made the shipped pilot differ from the engine/test pilot (h8 lost without it, won with it).
// s1293: real death clusters (gear-matched world spots), shared by search + commit
  function tryScript0(m, target, dt, sub, run, jump, run2, sw, preRun = 0, pre = 0) {
    // s1361: W2 at the sweep level - a crossing whose landing lands on an over-grip
    // wheel inside the last 0.4 s of the lock is impossible (the release flings the
    // pilot off). Reject up front with :oglate instead of burning trial candidates on
    // it (:w0/:fell churn, the T11 churn failure). Escap hours only.
    const esc0 = escSeed(m); if (esc0 && m.gripRpm > 0 && target < m.gearPos.length && Math.abs(m.train.rpm(target)) >= m.gripRpm && esc0.p - esc0.ph < 0.4) { if (typeof window !== 'undefined') { (window.__HREJ = window.__HREJ || {})[target + ':oglate'] = (window.__HREJ[target + ':oglate'] || 0) + 1; } return []; }
    const c = clone(m), frames = []; let left = false;
    const __dbg = (typeof window !== 'undefined' ? window : globalThis).__CBR2;
    if (__dbg) console.log('CALL', target, preRun, pre, 'start', c.pos.x.toFixed(6), c.pos.y.toFixed(6), c.vel.x.toFixed(6), c.vel.y.toFixed(6), 'og', c.onGear, 'pinned', c.pinned.toFixed(4), 'killY', c.killY);
    const esc = escSeed(m);
    for (let f = 0; f < 240 + pre; f++) {
      const r = f < pre ? preRun : (f - pre < sw ? run : run2), j = jump && f === pre;
      if (j) c.pressJump();
      for (let s = 0; s < sub; s++) c.step(dt / sub, r); escTick(c, esc);
      frames.push([r, j]);
      if (__dbg && f >= 10 && f <= 45) console.log('FR', f, c.pos.x.toFixed(6), c.pos.y.toFixed(6), c.vel.x.toFixed(6), c.vel.y.toFixed(6), 'og', c.onGear, 'ol', c.onLedge, 'fell', c.fell?1:0, 'cr', c.crushed?1:0, 'pin', c.pinned.toFixed(4));
      if (c.fell || c.crushed) { if (typeof window !== 'undefined') { const _k = target + ':fell'; (window.__HREJ = window.__HREJ || {})[_k] = (window.__HREJ[_k] || 0) + 1; } return []; }
      const n = c.node();
      if (n < 0) left = true;
      else if (left || n !== m.node()) {
        if (n !== target) { if (typeof window !== 'undefined') { const _k = target + ':w'+n; (window.__HREJ = window.__HREJ || {})[_k] = (window.__HREJ[_k] || 0) + 1; } return []; }
        // s1143: a jump landing at the walkArc edge passes the clone but misses live (the
        // t5.4 fell on the early gear-3 hop, ~1 in 3 runs). Require margin: land well
        // inside the walkable arc, early game only so shipped-hour baselines stay put.
        if (m.t < 12 && c.gearR && c.gearR[n] !== undefined && MSM.arcDist(c.theta, -Math.PI / 2) * 57.29578 > c.walkArc * 57.29578 * 0.72) { if (typeof window !== 'undefined') { const _k = target + ':arc'; (window.__HREJ = window.__HREJ || {})[_k] = (window.__HREJ[_k] || 0) + 1; } return []; }
        /* s1293: search-time hazard rejection. Reject a script whose LANDING sits on a real
           death cluster HERE, so the search advances past it to other pre values instead of
           proposing the same trap script every frame (commit-time rejection alone loops). */
        if (HAZ.length) { for (const hz of HAZ) { const dx = c.pos.x - hz[0], dy = c.pos.y - hz[1]; if (n === hz[2] && dx * dx + dy * dy < 36) { if (typeof window !== 'undefined') { (window.__HREJ = window.__HREJ || {})[target + ':haz'] = (window.__HREJ[target + ':haz'] || 0) + 1; } return []; } } }
        // s1360: escap invariant W2 - never END a script standing on an over-grip wheel
        // with the release too close to hop out (s1359: the pilot landed a fast wheel
        // mid-lock and was flung at the release). The trial clock esc knows the phase;
        // c.escapOwn true means the landing happened inside the lock.
        if (esc && m.gripRpm > 0 && target < m.gearPos.length && c.escapOwn && Math.abs(m.train.rpm(target)) >= m.gripRpm && esc.p - esc.ph < 0.4) { if (typeof window !== 'undefined') { (window.__HREJ = window.__HREJ || {})[target + ':oglate'] = (window.__HREJ[target + ':oglate'] || 0) + 1; } return []; }
        // s1361: require a STABLE landing - 10 consecutive frames still on the target.
        // A one-frame rim graze used to count as a landing (the trial ended on the graze,
        // the live pilot slid off and fell back: the 8.02 ledge->1 commit ended on gear 0).
        // Escap hours only: shipped baselines elsewhere must not move.
        if (esc) { for (let k2 = 0; k2 < 10; k2++) { for (let s2 = 0; s2 < sub; s2++) c.step(dt / sub, r); escTick(c, esc); frames.push([r, false]);
          if (c.fell || c.crushed) { if (typeof window !== 'undefined') { const _k = target + ':fell'; (window.__HREJ = window.__HREJ || {})[_k] = (window.__HREJ[_k] || 0) + 1; } return []; }
          if (c.node() !== target) { if (typeof window !== 'undefined') { const _k = target + ':w' + c.node(); (window.__HREJ = window.__HREJ || {})[_k] = (window.__HREJ[_k] || 0) + 1; } return []; } }
        // s1361: a ledge target must end AT REST, well inside the ledge: a script that
        // ends mid-walk coasts off the edge once the queue empties (the 10.92 target-11
        // script walked the pilot off the world edge and fell, T11 death).
        if (target >= m.gearPos.length) { const L = c.ledges[target - m.gearPos.length]; if (Math.abs(c.vel.x) > 6 || Math.abs(c.vel.y) > 6 || c.pos.x < L.x + 6 || c.pos.x > L.x + L.w - 6) { if (typeof window !== 'undefined') { const _k = target + ':ledgewalk'; (window.__HREJ = window.__HREJ || {})[_k] = (window.__HREJ[_k] || 0) + 1; } return []; } }
        }
        return frames;
      }
      else if (!jump && f > 40 + pre) { if (typeof window !== 'undefined') { const _k = target + ':walk40'; (window.__HREJ = window.__HREJ || {})[_k] = (window.__HREJ[_k] || 0) + 1; } return []; }
    }
    { if (typeof window !== 'undefined') { const _k = target + ':never'; (window.__HREJ = window.__HREJ || {})[_k] = (window.__HREJ[_k] || 0) + 1; } return []; }
  }
  function sweep12(m, dt, sub) {  // s1087: probe-only g1->g2 catch-window sizer - clone the live g1 stand, jump after a delay d, hold run through the first sw flight frames, record the landing
    const out = [];
    for (const pre of [6, 12]) for (const sw of [0, 2, 6, 12, 20, 30, 45]) for (let d = 0; d <= 6; d++) {
      const c = clone(m); c.buffered = 0; c.coyote = 0; c.fell = false; c.crushed = false; c.pinned = 0;
      let air = false, rec = null;
      for (let f = 0; f < 260 && !rec; f++) {
        const jf = pre + d, r = f < jf || f - jf < sw ? 1 : -1;
        if (f === jf) c.pressJump();
        for (let k = 0; k < sub; k++) c.step(dt / sub, r);
        if (c.fell || c.crushed) { rec = { pre, sw, d, dead: true }; break; }
        if (f >= jf && c.onGear < 0) air = true;
        if (air && c.onGear >= 0) { const arc = MSM.arcDist(c.theta, -Math.PI / 2) * 57.29578; rec = { pre, sw, d, jumpTh: null, gear: c.onGear, th: Math.round(c.theta * 57.29578), arc: Math.round(arc), land: arc <= c.walkArc * 57.29578 }; }
      }
      if (!rec) rec = { pre, sw, d, none: true };
      out.push(rec);
    }
    return out;
  }
  class Bot {
    // s1010: keeps-chew hunt state (hour five's coupling): see decide().
    constructor(opts) { this.legacy = !!(opts && opts.legacy); this.phaseFn = (opts && opts.phase) || null; this.path = []; this.goal = -1; this.scriptQ = []; this.committedTo = -1; this.jc = -1; this.jcTap = -99; this.fr = 0; this.commits = 0; this.handicap = false; this.reactFrames = 12; this.marginFrames = 2; this.scratch = null; this.waitNode = -1; this.waitT = 0; this.huntNode = -2; this.realGoal = -1; this.lastTransplants = -1; this.blocked = []; this.blockedAlways = false; this.wasAir = false; this.tapT = 0; this.tapNow = false; this.tapBeetle = null; this.failF = 0; this.rerouteCd = 0; this.edgeFail = {}; this.lastEk = null; this.lastEkFr = -9999; this.waitEdgeT = 0; this.restNode = -1; }  // s1305: repeated-commit bounce memory  // s1267: s233 stale-path reroute counters  // s1011: -2 = need a pick, -1 = hunt ended; tap state, see decide()  // s1011: blocked-hop memory, see decide()
    plan(m, start, to, maxHop = 0) { const __ok0 = route(m, start, to, this.blocked, maxHop); let __ok = __ok0, __fb = 0; if (!__ok.length && this.blocked.length) { __ok = route(m, start, to, [], maxHop); if (__ok.length) { this.blocked = []; this.huntNode = -2; __fb = 1; } } if (typeof window !== 'undefined' && window.__DC && window.__DC.length < 800) window.__DC.push(['p', +m.t.toFixed(2), start, to, __ok.length > 0 ? 1 : 0, __ok.length, __fb]); if (typeof window !== 'undefined') { window.__PLOG=window.__PLOG||[]; if(window.__PLOG.length<200)window.__PLOG.push(['p', +m.t.toFixed(2), start, to, __ok.length > 0 ? 1 : 0, __ok.length, __fb]); } this.goal = to; this.path = __ok; this.lastLen = __ok.length; return __ok.length > 0; }
    nextAfter(m, cur) {
      let k = this.path.indexOf(cur);
      if (k < 0) {
        // the GDScript scratch clone shares the live layout arrays; JS re-layout swaps them, so refresh
        const s = this.scratch; s.gearPos = m.gearPos; s.gearR = m.gearR; s.ledges = m.ledges;
        let tgt = this.goal, cap = 0;
        if (this.restNode >= 0 && m.restAfterWind && m.wound) { tgt = this.restNode; cap = REST_HOP; }  // s1535: while resting, the rebuild aims at the perch, not the goal; s1537: capped
        const r = route(s, cur, tgt, this.blocked, cap); if (r.length < 2) return -1; this.path = r; k = 0;
      }
      return k + 1 < this.path.length ? this.path[k + 1] : -1;
    }
    robust(m, target, dt, sub, run, preRun, pre, run2 = run) {
      for (const d of [-this.marginFrames, this.marginFrames]) {
        if (pre + d < 0) return false;
        if (!tryScript(m, target, dt, sub, run, true, run2, 100000, preRun, pre + d).length) return false;
      }
      return true;
    }
    commit(m, nxt, fr) { /* s1291: refuse scripts whose END position lands on a real death cluster (r=6, gear-matched) */
      // s1361: ledge targets must end AT REST well inside the ledge. The 10.92 target-11
      // oracle script ran 90 blind run-frames after the jump, walked the pilot off the
      // world edge and fell (T11 death). Replay the whole script and demand a still pilot
      // inside the ledge bounds; a mid-walk end state coasts off the edge once q empties.
      if (escSeed(m) && nxt >= m.gearPos.length && this._dt && !this.legacy) { const cL = clone(m); const escL = escSeed(m); for (const f of fr) { if (f[1]) cL.pressJump(); cL.step(this._dt / this._sub, f[0]); escTick(cL, escL); } const LL = cL.ledges[nxt - m.gearPos.length]; if (cL.fell || cL.crushed || Math.abs(cL.vel.x) > 6 || Math.abs(cL.vel.y) > 6 || cL.pos.x < LL.x + 6 || cL.pos.x > LL.x + LL.w - 6) { if (typeof window !== 'undefined') { (window.__HREJ = window.__HREJ || {})[nxt + ':ledgewalk'] = (window.__HREJ[nxt + ':ledgewalk'] || 0) + 1; } return []; } }
      if (HAZ.length && this._dt && !this.legacy) { const c = clone(m); const esc = escSeed(m); for (const f of fr) { if (f[1]) c.pressJump(); c.step(this._dt / this._sub, f[0]); escTick(c, esc); } for (const hz of HAZ) { const dx = c.pos.x - hz[0], dy = c.pos.y - hz[1]; if (c.onGear === hz[2] && dx * dx + dy * dy < 36) { this.cmLog(m, 'hz', null, null); return [0, false, 0]; } } }
      if (typeof window !== 'undefined' && window.__PRED && nxt >= 0) { const c2 = clone(m), esc2 = escSeed(m); const traj = []; for (const f of fr) { if (f[1]) c2.pressJump(); for (let s3 = 0; s3 < (this._sub || 1); s3++) c2.step((this._dt || 1 / 60) / (this._sub || 1), f[0]); escTick(c2, esc2); traj.push([+c2.pos.x.toFixed(2), +c2.pos.y.toFixed(2), c2.onGear, +c2.vel.x.toFixed(1), +c2.vel.y.toFixed(1), +(c2.theta * 57.29578).toFixed(1), c2.onGear >= 0 ? +c2.rpmView(c2.onGear).toFixed(2) : -9]); } (window.__PRED = window.__PRED || []).push({ t: +m.t.toFixed(2), nxt, node: c2.node(), x: +c2.pos.x.toFixed(1), y: +c2.pos.y.toFixed(1), own: c2.escapOwn === undefined ? -1 : (c2.escapOwn ? 1 : 0), og: m.onGear, ol: m.onLedge, frz: m.train && m.train.escapFrozen ? 1 : 0, ph: esc2 ? +esc2.ph.toFixed(2) : -1, q: fr.length, traj: traj.slice(0, 160), probe: (c2.probeLog || []).slice(-90).map(e => [e.src, e.g, e.a, e.arc, e.vy, e.land ? 1 : 0]) }); }
      const ekC = m.node() + '>' + nxt; const __pf = this._pf = this._pf || {}; const __pfF = __pf[ekC] != null ? __pf[ekC] : -9999; if (this.fr - __pfF < 300) { this.edgeFail[ekC] = (this.edgeFail[ekC] || 0) + 1; } __pf[ekC] = this.fr;  // s1321: per-edge strike window 5 s; alternating bounce cycles (2>3,3>x) defeated the consecutive-only check
      this.lastEk = ekC; this.lastEkFr = this.fr; this.cmLog(m, 'c', nxt, fr); const q0 = this.scriptQ.length; this.committedTo = nxt; this.failF = 0; this.commits++; this.scriptQ = fr; if (typeof window !== 'undefined' && window.__PROBE && (window.__SQ = window.__SQ || []).length < 60) window.__SQ.push({ at: this.fr, q0, t: +m.t.toFixed(2), q: fr.map(f => [f[0], f[1] ? 1 : 0]) }); if (typeof window !== 'undefined' && window.__PROBE && (window.__SIM = window.__SIM || []) && window.__SIM.length < 6 && ((m.node() === 1 && nxt === 2) || (m.node() === 3 && nxt === 12) || (m.node() === 13 && nxt === 1) || (m.node() === 2 && nxt === 3)) && this._dt) { const c = clone(m), traj = []; for (let f = 0; f < fr.length; f++) { const rr = fr[f][0], jj = fr[f][1]; if (jj) c.pressJump(); for (let s2 = 0; s2 < this._sub; s2++) c.step(this._dt / this._sub, rr); traj.push([+c.t.toFixed(2), +(c.theta * 57.29578).toFixed(1), c.onGear, +c.vel.x.toFixed(0), rr, jj ? 1 : 0, +c.pos.x.toFixed(1), +c.pos.y.toFixed(1), +c.vel.y.toFixed(0)]); } window.__SIM.push({ at: this.fr, t0: +m.t.toFixed(2), th0: +(m.theta * 57.29578).toFixed(1), traj }); } const out = this.scriptQ.shift(); if (out[1]) this.jcTap = this.fr; return out; }
    cmLog(m, k, nxt, fr) { if (typeof window === 'undefined' || !window.__PROBE || !window.__CM || window.__CM.length > 400) return; window.__CM.push({ k, t:+m.t.toFixed(2), nd:m.node(), og:m.onGear, ol:m.onLedge, th:+(m.theta*57.29578).toFixed(1), vx:+m.vel.x.toFixed(1), n:(nxt==null?this.committedTo:nxt), q:(fr==null?this.scriptQ.length:fr.length), ji:(fr?fr.findIndex(f=>f[1]):-1) }); }  // s1086: probe-only commit/drop/hold boundary log for the h12 trace
    /* s1291b: decide() is now a wrapper. decideCore is the historical body (planner cascade,
       waitPick, ingest). The wrapper validates the hint the core produced for EMPTY-q stands
       by replaying THAT EXACT input on a clone: the s1288-s1289 guards replayed a guessed bare
       hold (run=0) which slides off the wheel in ~0.15 s, while the live hold (waitPick's
       counter-run) stands - the clone infidelity s1290 measured was the WRONG INPUT, not the
       sim. Override only when the actual hint crushes or pins within the mesh cycle. */
    decide(m, dt, sub, rust) {
      if (this.legacy) return this.decideCore(m, dt, sub, rust);  // s1333: barrel harness pins on the fixed pre-strike-gate proxy
      const qEmptyAtEntry = this.scriptQ.length === 0;
      const out = this.decideCore(m, dt, sub, rust);
      if (!qEmptyAtEntry || this.scriptQ.length > 0 || m.onGear < 0 || m.fell || m.crushed || m.pinned > 0) return out;
      /* s1324: never override the stand ON the wind goal. The h10 __CM trace proved the
         wrapper's own desperate fallback [0,true,2] is the no-commit jump emitter: the
         pilot legally mounts the goal gear (g10 top), the core returns the hold, the
         wrapper's 2.5 s clone replay of that hold goes bad (gear rotation slides the
         stand), and the override kicks the pilot off with a jump that lands right back
         on the goal, ~1 s forever, while rust eats the clock. Worse, the bounce blocks
         the win itself: the pilot is AT the goal and never holds long enough to wind.
         The stand is the win condition; trust the core there. */
      if (m.node() === (this.realGoal >= 0 ? this.realGoal : this.goal)) return out;
      const hor = Math.trunc(2.5/dt);
      const c = clone(m); let bad = false; const wEsc = escSeed(m);
      for (let f = 0; f < hor; f++) { if (out[1]) c.pressJump(); c.step(dt/sub, out[0]); if (wEsc) escTick(c, wEsc); if (c.crushed || c.pinned > 0) { bad = true; break; } if (c.fell) break; } // s1366: escapement-aware stand replay - the clone replay of a stand that spans an upcoming lock must model the freeze (a raw step() replay reads the wheels as still spinning through the lock and flags safe stands bad, which is what kept overriding the s1365 hold near the cue)
      if (!bad) return out;
      this.cmLog(m, 'sv', null, null);
      /* s1293: the validator's own discovery IS a hazard. The stand the core chose dies in
         replay, so record this live spot (gear-matched) into HAZ: with 0 real deaths the
         dlog never fills and the search never learned the trap. Recording on override lets
         the hazard-aware search reject trap-landing scripts before any death happens. */
      if (m.onGear >= 0) { const hz2 = [m.pos.x, m.pos.y, m.onGear]; if (!HAZ.some(h3 => h3[2] === hz2[2] && (h3[0] - hz2[0]) * (h3[0] - hz2[0]) + (h3[1] - hz2[1]) * (h3[1] - hz2[1]) < 25)) HAZ.push(hz2); }
      let best = null; const dhor = Math.trunc(1.3/dt);
      for (const rr of [1,-1]) {
        const c2 = clone(m); let ok = true;
        for (let f = 0; f < dhor; f++) { c2.step(dt/sub, rr); if (wEsc) escTick(c2, wEsc); if (c2.fell || c2.crushed || c2.pinned > 0) { ok = false; break; } } // s1366: same escapement-awareness for the override walk replay
        if (ok) { best = rr; break; }
      }
      if (best !== null) return [best, false, 0];
      /* s1292: emergency relocation. The stand is lethal AND no walk direction survives
         (h1 stall: bot dodged onto off-route gear 1, planner has no plan there, the bare
         emergency jump only hops in place). Jump NOW to the first node a clone reaches
         safely: leave this node, land on a different one, then stand 0.8 s without
         fell/crush/pin. Goes through commit() so the s1291 hazard map still vetoes
         landings on real death clusters. */
      for (const run of [1, -1, 0]) {
        const c3 = clone(m); c3.pressJump(); let left = false, land = null; const esc = escSeed(m);
        for (let k = 0; k < 240; k++) {
          for (let s2 = 0; s2 < sub; s2++) c3.step(dt / sub, run); escTick(c3, esc);
          if (c3.fell || c3.crushed) break;
          const n = c3.node();
          if (n < 0) left = true;
          else if (left || n !== m.node()) { land = n; break; }
        }
        if (land === null || land === m.node()) continue;
        // s1361: the emergency lane obeys W2 too (never commit onto an og wheel with the release too close)
        if (esc && m.gripRpm > 0 && land < m.gearPos.length && c3.escapOwn && Math.abs(m.train.rpm(land)) >= m.gripRpm && esc.p - esc.ph < 0.4) continue;
        let ok = true;
        for (let k = 0; k < Math.trunc(0.8/dt) && ok; k++) { for (let s2 = 0; s2 < sub; s2++) c3.step(dt/sub, run); if (c3.fell || c3.crushed || c3.pinned > 0) ok = false; }
        if (ok) { const fr = [[run, true]]; for (let k2 = 0; k2 < 90; k2++) fr.push([run, false]); const cfr = this.commit(m, land, fr); if (cfr.length) return cfr; }
      }
      return [0, true, 2];
    }
    decideCore(m, dt, sub, rust) { this._dt = dt; this._sub = sub;  // s1094: stashed for commit()'s sim-vs-live trace
      /* s1295: h1 ledge mount (s1294 enumeration). The ONLY survivable gear-2 mount is a
         ledge launch: run toward the rim and jump after ~24-32 frames, landing at y~561
         clear of the trap (y586). The normal search never enumerates from a clean ledge
         stand, so when the pilot stands on any ledge with an empty queue, try these scripts
         directly. Validated from the LIVE state (clone + replay) so commit() replays true;
         the s1291 hazard map still vetoes at commit. */
      const restingPerch = this.restNode >= 0 && m.restAfterWind && m.wound && m.onLedge >= 0 && m.gearPos.length + m.onLedge === this.restNode;  // s1536: resting on the perch is terminal - the mount blocks below treat any ledge stand as a launch pad and cycle the wound mech off the count (GD core/bot.gd s1536)
      if (!this.legacy && m.onGear < 0 && m.onLedge >= 0 && !this.scriptQ.length && !restingPerch) {
        // s1367: gate on the route actually wanting gear 2 next. The s1294 enumeration was
        // built for h1's ledge mount, but it fired on ANY ledge stand with an empty queue -
        // on h14 (The Locked Escapement) it fired from ledge 12 at every cue window whose
        // phase let the clone transiently touch gear 2, and the live landing was gear 3
        // (d1 stale-drop + esc rescue = 2 wasted cycles, ~17 s of the ledge-12 stall),
        // starving the executor's real 12->4 hop (probe: commit at bot.js:246, s1295 site).
        const escHour = !!(m.train && m.train.escap);  // s1367: the mount predates the escapement hours - on h14 it fired from ledge 12 at every cue window whose phase let the clone transiently touch gear 2 (ledge 12 is 175 px off gear 2, not adjacent), the live landing was gear 3 (d1 stale-drop + esc rescue = 2 wasted cycles, ~17 s of the ledge-12 stall), starving the executor's real 12->4 hop. Escapement hours route ledges through the executor + W1 hold instead; probe: commit at bot.js:246, the s1295 site.
        for (const pre of (escHour ? [] : [24, 28, 32])) {
          const fr = [];
          for (let k = 0; k < pre; k++) fr.push([-1, false]);
          fr.push([-1, true]);
          for (let k = 0; k < 120; k++) fr.push([-1, false]);
          const c = clone(m); let left = false, ok = true, land = -1; const esc = escSeed(m);
          for (const frf of fr) { if (frf[1]) c.pressJump(); for (let s2 = 0; s2 < (this._sub || 1); s2++) c.step(dt / (this._sub || 1), frf[0]); escTick(c, esc); if (c.fell || c.crushed) { ok = false; break; } const n = c.node(); if (n < 0) left = true; else if (left && n === 2 && land < 0) land = 2; }
          if (ok && land === 2) {
            if (typeof process !== 'undefined' && process.env && process.env.S1295_DEBUG) console.log('S1295 t=' + (+m.t.toFixed(2)) + ' ledge=' + m.onLedge + ' endNode=' + c.node() + ' left=' + left + ' ok=' + ok);
            const hit = this.commit(m, 2, fr); if (hit && hit.length) return hit;
          }
        }  // s1367: gate reverted, baseline commits; DEBUG logs each passing trial's final node
      }
      /* s1291: hazard map from REAL deaths. Ingest the page's dlog crush spots (world x/y,
         gear-matched, deduped at r=5) into this.haz. Grounded in observed deaths, not clone
         modeling: s1290 proved clone contact physics is unfaithful at the h1 mount, but
         script-frame POSITIONS replay faithfully, so end-position checks are sound. */
      if (typeof window !== 'undefined' && window.msState && window.msState.dlog) { const dl = window.msState.dlog; if (dl.length !== this._dlN) { for (let i = this._dlN || 0; i < dl.length; i++) { const d = dl[i]; if (d && d.cause === 'crushed') { const hz2 = [d.x, d.y, d.g]; if (dl.length < this._dlN) HAZ.length = 0; if (!HAZ.some(h3 => h3[2] === hz2[2] && (h3[0] - hz2[0]) * (h3[0] - hz2[0]) + (h3[1] - hz2[1]) * (h3[1] - hz2[1]) < 25)) HAZ.push(hz2); } } this._dlN = dl.length; } }
      if (typeof window !== 'undefined') { window.__DEC = window.__DEC || []; if (window.__PROBE && window.__DEC.length < 4000) window.__DEC.push([+m.t.toFixed(2), this.scriptQ.length, m.onGear, m.jumpCount|0, this.committedTo|0]); }  // s1141: probe-gated, now self-initializing
      if (typeof window !== 'undefined' && window.__SWEEP12 && !window.__SWEEP && m.onGear === 1) { const th = m.theta * 57.29578; if (th <= -147 && th >= -120) window.__SWEEP = { th0: Math.round(th), rows: sweep12(m, dt, sub) }; }  // s1087: one probe-only catch-window sweep from the first g1 stand
      const __on = m.node() >= 0;
      /* s1325: drop the script tail at touchdown ONLY when the landing missed the committed
         target. The h3 __SIM/__APPLY diff proved clone replay is byte-identical to live
         through the whole 2->3 flight AND landing (both land g3 theta -146.9), so the
         tail's hold frames are exactly as validated; the old unconditional d1 drop killed
         the mount-hold one frame after a PERFECT landing, the replan from the edge theta
         (-146.9, 57 deg off top, right at walkArc) found nothing (sg n=-1), and the pilot
         slid off g3's rim back to g2, retrying the same hop forever while rust chewed. */
      if (__on && this.wasAir && this.scriptQ.length && (this.legacy || m.node() !== this.committedTo)) { this.cmLog(m, 'd1', null, null); this.scriptQ.length = 0; this.committedTo = -1; } this.wasAir = !__on;  // s1078+s1325: stale hop scripts die at touchdown unless they landed on target
      this.fr++; if (m.jumpCount != null && this.jc >= 0 && m.jumpCount > this.jc && this.fr - this.jcTap > 8 && this.scriptQ.length) { this.cmLog(m, 'd2', null, null); this.scriptQ.length = 0; this.committedTo = -1; } if (m.jumpCount != null) this.jc = m.jumpCount;  // s1080: a jump fired >8 frames after the script's tap is a buffered drift jump eating the landing; drop the script
      if (this.scratch === null) this.scratch = clone(m);
      // s1011: tap-stomp. The s180 mechanic is the player's anti-chewer tool: riding a
      // beetle's gear, a tap within tap_reach clears it where it stands (s218: not above
      // the grip line). The pilot never learned it, so a landed hunt could not kill.
      // Fire a human-paced tap (0.25 s apart, over the 0.2 s reaction floor) whenever the
      // pilot rides a live chewer's wheel; the caller applies it via rust.tapStomp.
      // Gated on keeps-chew so shipped hours keep their measured baselines; widening it
      // to all hours means re-verifying the h1-h4 legs first.
      this.tapNow = false; this.tapBeetle = null;
      if (rust && (rust.transplantKeepsChew || m.rat || m.mustClear)) {  // s1490: ratchet hours (h18) need the stomp too - the tower must survive to the strike  // s1531: h19's must_clear flag opens the same tap
        this.tapT += dt;
        if (this.tapT >= 0.25 && m.onGear >= 0) {
          const b = rust.beetles.find(b2 => b2.state === 'alive' && (b2.chew > 0 || !!m.rat || !!m.mustClear) && b2.gear === m.onGear);  // s1490: ratchet hours carry ring-fillers (chew 0) - the tap keys on the ring there
          if (b) { this.tapNow = true; this.tapBeetle = b; this.tapT = 0; }
        }
      }
      // s1490: walk toward an out-of-reach chewer on this wheel (h18 scope). The tap
      // fires on a cadence but only lands within tap_reach; a beetle on the far side of
      // the rim would softlock the hunt. Walk the rim toward it on script-free frames;
      // the tap machinery above handles the kill once it is inside reach.
      if (rust && (m.rat || m.mustClear) && m.onGear >= 0 && this.scriptQ.length === 0 && !m.fell && !m.crushed && m.pinned <= 0 && !this.legacy) {
        const bw = rust.beetles.find(b3 => b3.state === 'alive' && (b3.chew > 0 || !!m.rat || !!m.mustClear) && b3.gear === m.onGear);
        if (bw && bw.pos && (Math.hypot(bw.pos.x - m.pos.x, bw.pos.y - m.pos.y) > 11)) {
          const TAU2 = Math.PI * 2, wrap2 = a2 => ((a2 + Math.PI) % TAU2 + TAU2) % TAU2 - Math.PI;
          const d2 = wrap2(Math.atan2(bw.pos.y - m.pos.y, bw.pos.x - m.pos.x) - m.theta);
          if (Math.abs(d2) > 0.06) return [d2 > 0 ? 1 : -1, false, 0];
        }
      }
      /* s1122+s1169+s1224: pin guard hoisted ABOVE the script branch, QUEUED SCRIPTS ONLY
         (scriptQ.length > 0). A pinned live mechanic means the committed script is stale:
         tryScript0 rejects crushed clones but a PINNED clone passes planning, so the live
         run can pin where the plan never did, and mechanic.step holds theta against the
         mesh for pinTime (0.35 s) before the crush kills. scriptEscapesPin replays the
         queued script from the live state (proven pure in s1224: always-ride and replay
         traces identical frame-for-frame): ride when the clone escapes the pin or reaches
         the target, drop when it falls, crushes or stays pinned - then waitPick, or a
         buffered jump when no run survives 0.5 s (h12 gear-6 crush, h3 3->4 mesh pinch).
         The EMPTY-q pin case deliberately falls THROUGH to the default executor below:
         h4's gear-9 landing ends its script on the landing pinch (q=0, pin 0.18) and the
         s1169 walk-out there leapt the pilot off the rim where a plain re-plan rides
         9->10 to the s82 win (measured 15.80 vs 17.57). The empty-q walk-out now lives
         after the s1177 oracle. */
      if (m.onGear >= 0 && m.pinned > 0.12 && this.scriptQ.length > 0 && !scriptEscapesPin(m, dt, sub, this.scriptQ, this.committedTo)) {
        this.cmLog(m, 'd3', null, null); this.scriptQ.length = 0; this.committedTo = -1;
        let anySafe = false; const hor = Math.trunc(0.5/dt);
        for (let ri = 0; ri < 3 && !anySafe; ri++) { const rr = [0,1,-1][ri], c = clone(m); for (let f = 0; f < hor; f++) { for (let s2 = 0; s2 < sub; s2++) c.step(dt/sub, rr); if (c.fell || c.crushed || c.pinned > 0 || c.node() !== m.node()) break; } if (!c.fell && !c.crushed && c.pinned <= 0 && c.node() === m.node()) anySafe = true; }
        this.waitNode = m.node(); this.waitT = dt;
        if (anySafe) return waitPick(m, dt, sub, m.node(), dt);
        return [0, true, 2];
      }
      // s1360: escap over-grip stand policy (h14). Inside the lock rpmView reads 0, so the
      // grip line opens and standing on a fast wheel is legal - ONLY until the release,
      // when true rpm resumes and the fling guard fires (s1359 probe: 3 fling deaths).
      // Own the whole over-grip-stand case here, BEFORE the s1288 stand guard whose 1.3 s
      // replay horizon misreads a legal in-lock stand as fatal across the release.
      const eL = (!this.legacy && m.train && m.train.escap) ? m.train.escap : null;
      if (eL && m.onGear >= 0 && this.scriptQ.length === 0 && m.gripRpm > 0 && !m.fell && !m.crushed && m.pinned <= 0 && Math.abs(m.train.rpm(m.onGear)) >= m.gripRpm) {
        const tRel = eL.p - eL.ph;  // seconds until the release
        if (typeof window !== 'undefined') { (window.__W0 = window.__W0 || 0); window.__W0 = window.__W0 + 1; }
        if (eL.ph >= eL.p - eL.lock && tRel < 1.4) {  // locked and the release is close: spend it on the exit
          // Safe exits first along the planned path (forward beats backward), then the rest.
          const nxtP = this.path[this.path.indexOf(m.onGear) + 1];
          const safeNbs = movesFrom(m, m.onGear).filter(k => k >= m.gearPos.length || Math.abs(m.train.rpm(k)) < m.gripRpm);
          safeNbs.sort((x, y) => (x === nxtP ? -1 : 0) - (y === nxtP ? -1 : 0));
          let rescued = null;
          const firstStand = this._escStand !== m.onGear;  // s1362: the first frame of an over-grip stand must sweep - the parity throttle skipped it, s1288's replay then read the legal stand as fatal and its blind jump burned the whole lock window
          if ((this.fr & 1) === 0 || firstStand) {
            this._escStand = m.onGear;
            if (typeof window !== 'undefined') { window.__W0sweep = (window.__W0sweep || 0) + 1; window.__W0nbs = JSON.stringify(safeNbs); window.__W0fr = this.fr; }
            for (const nb of safeNbs) {
              for (const run of [1, -1, 0]) { for (const jump of [true, false]) { const fr = tryScript(m, nb, dt, sub, run, jump, run, 100000); if (fr.length) { rescued = [nb, fr]; break; } } if (rescued) break; }
              if (rescued) break;
              for (const pre of [6, 12, 24, 36, 48]) { for (const run of [1, -1]) { const fr = tryScript(m, nb, dt, sub, run, true, run, 100000, run, pre); if (fr.length) { rescued = [nb, fr]; break; } } if (rescued) break; }
              if (rescued) break;
            }
          }
          if (rescued) { this.cmLog(m, 'esc', rescued[0], rescued[1]); const cfr = this.commit(m, rescued[0], rescued[1]); if (cfr.length) return cfr; }
          if (tRel < 0.3) return [0, true, 2];  // last throw: jump and hope before the fling
          return [0, false, 0];  // s1362: hold the legal in-lock stand and let the sweep keep trying; falling through hands the frame to s1288, whose 1.3 s replay crosses the release and blind-jumps the pilot off a stand that was safe
        }
        // tRel >= 1.4: the stand still has margin; fall through to the normal executor
      } else this._escStand = -1;
      // s1365: escap safe-gear hold. A standing pilot on a SAFE wheel drifts with it
      // (h14 gear 2: +0.63 rad/s) and exits the walkable arc (walkArc 1.0 around UP) in
      // ~1.5-3 s; the s1288 guard's 1.3 s replay is shorter than that and both its walks
      // exit the arc, so nothing saved the stand. Hold: proportional control around UP -
      // s1490: the pawl bail (h18). While the mech actively drains grip on the ratchet
      // wheel and the pool falls under a quarter, the first replay-validated safe exit
      // wins: an empty pool slips the mech off (the s218 fling, a real fall). Runs are
      // ordered with-grain first: theta follows the spin's sign, so run = dir rides free.
      if (m.rat && m.onGear === m.rat.gear && m.ratAgainst > 0 && m.ratFrac < 0.25 && this.scriptQ.length === 0 && !m.fell && !m.crushed && m.pinned <= 0 && !this.legacy) {
        const nb2 = movesFrom(m, m.onGear).filter(k => k >= m.gearPos.length || Math.abs(m.train.rpm(k)) < m.gripRpm);
        for (const nb of nb2) for (const run of [m.rat.dir || 1, -(m.rat.dir || 1), 0]) {
          const fr = tryScript(m, nb, dt, sub, run, true, run, 100000);
          if (fr.length) { this.cmLog(m, 'ratb', nb, fr); const cfr = this.commit(m, nb, fr); if (cfr.length) return cfr; }
        }
      }
      // coast while the drift carries the pilot toward the top, then walk/coast duty
      // cycles that cancel the drift; every candidate is replay-validated frame by frame
      // (alive, same wheel, inside the walk arc with margin) before it commits. Free
      // window only, and never into the cue: the route belongs to the executor.
      if (eL && m.onGear >= 0 && this.scriptQ.length === 0 && m.gripRpm > 0 && !m.fell && !m.crushed && m.pinned <= 0 && !this.legacy && Math.abs(m.train.rpm(m.onGear)) < m.gripRpm && eL.ph < eL.p - eL.lock - eL.cue) {
        const ogNb = movesFrom(m, m.onGear).filter(k => k < m.gearPos.length && Math.abs(m.train.rpm(k)) >= m.gripRpm);
        if (ogNb.length >= 2) {
          const TAU = Math.PI * 2, UPa = -Math.PI / 2, wrap = a => ((a + Math.PI) % TAU + TAU) % TAU - Math.PI;
          const off = wrap(m.theta - UPa);
          const maxLen = Math.min(110, Math.floor(((eL.p - eL.lock - eL.cue) - eL.ph) / dt) - 2);
          if (Math.abs(off) < 0.95 && maxLen >= 24) {
            const rate = r => { const c = clone(m), sd = escSeed(m); for (let f2 = 0; f2 < 8 && !c.fell && !c.crushed; f2++) { for (let s3 = 0; s3 < sub; s3++) c.step(dt / sub, r); escTick(c, sd); } return c.fell || c.crushed ? null : (c.theta - m.theta) / (8 * dt); };
            const rC = rate(0);
            if (rC !== null && Math.abs(rC) > 0.05) {
              const toward = wrap(UPa - m.theta);
              let dApp = null, wApp = 0;
              if (Math.sign(toward) === Math.sign(rC)) dApp = Math.abs(rC);
              else for (const wr of [1, -1]) { const wR = rate(wr); if (wR === null) continue; const d = (Math.sign(toward) * 0.9 - rC) / (wR - rC); if (d > 0.1 && d < 0.9) { dApp = d * wR + (1 - d) * rC; wApp = wr; break; } }
              if (dApp !== null) {
                const hold = [];
                const fA = Math.min(maxLen, Math.round(Math.min(Math.abs(off) / dApp, 1.4) / dt));
                for (let f2 = 0; f2 < fA; f2++) hold.push([wApp, false]);
                for (const wr of [1, -1]) {
                  const wR = rate(wr); if (wR === null) continue;
                  const d = -rC / (wR - rC);
                  if (!(d > 0.06 && d < 0.9)) continue;
                  const per = 17, wF = Math.max(1, Math.min(per - 2, Math.round(d * per)));
                  while (hold.length < maxLen) { for (let f2 = 0; f2 < wF && hold.length < maxLen; f2++) hold.push([wr, false]); for (let f2 = 0; f2 < per - wF && hold.length < maxLen; f2++) hold.push([0, false]); }
                  break;
                }
                if (hold.some(f2 => f2[0] !== 0)) {
                  const c = clone(m), sd2 = escSeed(m); let ok = true;
                  for (const fr of hold) { for (let s3 = 0; s3 < sub; s3++) c.step(dt / sub, fr[0]); escTick(c, sd2); if (c.fell || c.crushed || c.pinned > 0 || c.node() !== m.onGear || Math.abs(wrap(c.theta - UPa)) > 0.95) { ok = false; break; } }
                  if (ok) { this.cmLog(m, 'hold', m.onGear, hold); const cf = this.commit(m, m.onGear, hold); if (cf.length) return cf; }
                }
              }
            }
          }
        }
      }
      /* s1288: standing-spot pinch anticipation, EMPTY QUEUE ONLY. Hop trials validate
         jumps; the stand/wait phase was unvalidated, so a pilot parked on a gear could
         sit at a tooth-mesh crush point (h1 gear-2 loop: 18 identical crushes at one
         world spot on the ~2.17 s mesh cycle, post-s1285 determinism). Replay the hold
         forward over a 1.3 s window on a clone; if it dies, walk in whichever direction
         survives the same window, else buffered jump (pin-guard fallback shape). Fires
         only where the stand would actually die, so surviving hours are untouched. */
      if (m.onGear >= 0 && this.scriptQ.length === 0 && !m.fell && !m.crushed && m.pinned <= 0 && !this.legacy && !(this.sgCool > this.fr)) {
        const hor = Math.trunc(1.3/dt); let standBad = false; const gEsc = escSeed(m);
        const c0 = clone(m);
        for (let f = 0; f < hor; f++) { c0.step(dt/sub, 0); if (gEsc) escTick(c0, gEsc); if (c0.fell || c0.crushed || c0.pinned > 0) { standBad = true; break; } } // s1366: escapement-aware guard replay (same blind spot as the wrapper)
        if (standBad) {
          this.cmLog(m, 'sg', null, null);
          let best = null;
          for (const rr of [1,-1]) {
            const c = clone(m); let ok = true;
            for (let f = 0; f < hor; f++) { c.step(dt/sub, rr); if (gEsc) escTick(c, gEsc); if (c.fell || c.crushed || c.pinned > 0) { ok = false; break; } } // s1366: same escapement-awareness for the guard walk replay
            if (ok) { best = rr; break; }
          }
          if (best !== null) { this.sgCool = this.fr + Math.trunc(0.5/dt); return [best, false, 0]; }
          // s1364: escap hours sweep instead of blind-jumping into an unvalidated landing
          // (h14: the blind jump off safe gear 2 at ~t9.5 landed in the og-3 mesh zone and
          // died, respawn, every cycle). Try a reposition hop back onto the SAME gear at a
          // safer theta first (validated flight + stable landing, same machinery as the W0
          // sweep), then safe neighbours; the blind jump stays as the last resort and for
          // shipped hours, which must not change.
          if (eL) {
            let rescued = null;
            const raw = [m.onGear].concat(movesFrom(m, m.onGear).filter(k => k >= m.gearPos.length || Math.abs(m.train.rpm(k)) < m.gripRpm));
            // s1368: sweep preference - after the same-gear hop, safe gears ABOVE (toward the goal) outrank gears below and ledges; stable within groups so movesFrom order still breaks ties
            const nL = m.gearPos.length, cur = m.onGear;
            const rank = k => k === cur ? 0 : (k < nL ? (k > cur ? 1 : 2) : 3);
            const nbs = raw.slice().sort((a, b) => rank(a) - rank(b) || raw.indexOf(a) - raw.indexOf(b));
            for (const nb of nbs) {
              for (const run of [1, -1, 0]) { const fr = tryScript(m, nb, dt, sub, run, true, run, 100000); if (fr.length) { rescued = [nb, fr]; break; } }
              if (rescued) break;
            }
            if (rescued) { this.cmLog(m, 'esc2', rescued[0], rescued[1]); const cfr = this.commit(m, rescued[0], rescued[1]); if (cfr.length) return cfr; }
          }
          this.sgCool = this.fr + 45;
          return [0, true, 2];
        }
      }
      if (this.scriptQ.length) {
        const out = this.scriptQ.shift(); if (out[1]) this.jcTap = this.fr; return out;
      }
      // s1010/s1011: keeps-chew hunt. When the level's transplants keep the chew (hour
      // five's coupling), any chewer that flings off a fast wheel keeps its chew and the
      // parent-first walk order cascades it up the train to the driver (measured s1010:
      // g3->g2->g1->g0, driver 36->19 teeth, gear 1 jammed at t 40.55; interception from
      // mid-route measured impossible - the cascade outruns the pilot). So the pilot's
      // goal becomes the chewers themselves: kill them on their home wheels before any
      // fling, nearest reachable first, then resume the real goal. -2 marks a re-pick.
      if (rust && rust.transplantKeepsChew && m.node() >= 0) {  // no routing mid-air (route() needs a node)
        const cur0 = m.node();
        if (rust.transplants !== this.lastTransplants) { this.lastTransplants = rust.transplants; this.blocked = []; this.huntNode = -2; this.edgeFail = {}; }  // s1011: ratios shift - s1305 resets edge memory too -> re-pick
        const chewers = rust.beetles.filter(b => !b.gone && b.state === 'alive' && b.chew > 0);
        const targetGone = this.huntNode === -2 || (this.huntNode >= 0 && !chewers.some(b => b.gear === this.huntNode));
        if (targetGone) {
          // s1011: pick the nearest chewer the pilot can still route to (blocked hops
          // excluded; a chewer underfoot is skipped - standing on its wheel stomps nothing).
          let pick = -1, best = 1e9;
          for (const b of chewers) {
            if (b.gear === cur0) continue;
            const r = route(m, cur0, b.gear, this.blocked);
            if (r.length >= 2 && r.length < best) { best = r.length; pick = b.gear; }
          }
          if (pick !== this.huntNode) {
            this.huntNode = pick < 0 ? -1 : pick;
            if (pick >= 0) { if (this.realGoal < 0) this.realGoal = this.goal; this.plan(m, cur0, pick); }
            else if (this.realGoal >= 0) { const g2 = this.realGoal; this.realGoal = -1; this.plan(m, cur0, g2); }
          }
        }
      }
      // s1490: the must-clear hunt (h18, under the ratchet flag). A chewer whose rust
      // ring fills inside the horizon must die first: plan to its wheel, the s1011 tap
      // machinery does the stomp on arrival, the real goal resumes after. h18's gear-1
      // ring (24 s) is inside the 26 s horizon at the start, so the hunt opens at once.
      if (rust && (m.rat || m.mustClear) && m.onGear >= 0) {
        const ms = rust.beetles.filter(b4 => !b4.gone && b4.state === 'alive' && (b4.chew > 0 || !!m.rat || !!m.mustClear) && (1 - b4.rust) * b4.rustTime < 26);
        if (ms.length && this.realGoal < 0) this.realGoal = this.goal;
        if (this.realGoal >= 0) {
          const tg = this.huntNode === -2 || (this.huntNode >= 0 && !ms.some(b4 => b4.gear === this.huntNode));
          if (tg) {
            let pick = -1, best = 1e9;
            for (const b4 of ms) { if (b4.gear === m.onGear) continue; const r = route(m, m.onGear, b4.gear, this.blocked); if (r.length >= 2 && r.length < best) { best = r.length; pick = b4.gear; } }
            if (pick !== this.huntNode) {
              this.huntNode = pick < 0 ? -1 : pick;
              if (pick >= 0) this.plan(m, m.onGear, pick);
              else { const g2 = this.realGoal; this.realGoal = -1; this.plan(m, m.onGear, g2); }
            }
          }
        }
      }
      // s1531: post-wind rest (h19's counterpoise). A wound mech's weight on a turning
      // gear drags the escapement count 6 beats/s, so once the key is wound the pilot
      // leaves the goal wheel for the nearest reachable ledge and rests there till the
      // strike. Gated on m.restAfterWind (count hours only) so h1-h18 routes stand.
      if (m.restAfterWind && m.wound && m.onGear >= 0 && this.scriptQ.length === 0 && !m.fell && !m.crushed && m.pinned <= 0 && !this.legacy) {
        const cur0 = m.node();
        if (cur0 === this.goal && this.restNode < 0) {
          let pick = -1, best = 1e9;
          for (let L = m.gearPos.length; L < m.gearPos.length + m.ledges.length; L++) {
            const r = route(m, cur0, L, this.blocked, REST_HOP);  // s1537: try_move claims long leaps (h19: 8->13 ~180 px) the executor mis-lands, so BFS routes short hops only
            if (r.length >= 2 && r.length < best) { best = r.length; pick = L; }
          }
          this.restNode = pick;
        }
        if (this.restNode >= 0 && cur0 !== this.restNode) this.plan(m, cur0, this.restNode, REST_HOP);  // s1537
      }
      const cur = m.node();
      if (cur < 0 || cur === this.goal) return [0, false];
      if (this.restNode >= 0 && m.restAfterWind && m.wound && cur === this.restNode) return [0, false];  // s1535: resting is terminal - a stale goal path through the perch must not drag the wound mech back onto the gears
      const nxt = this.nextAfter(m, cur);
      if (nxt < 0) return [0, false];
      // s1388: the slipping cog hold (h16). When the next hop is the phase gear and the
      // cog is ghost or warn, the landing is not standable: hold the safe stand and
      // re-plan once per 2 s (same shape as the escapement hold), instead of
      // committing into a fall. warn counts: a hop launched in the last 0.8 s of the
      // solid window can land on the ghost.
      const sph = this.phaseFn && this.phaseFn();
      if (sph && sph.gear === nxt && (sph.ghost || sph.warn) && this.scriptQ.length === 0 && (m.onGear >= 0 || m.onLedge >= 0) && nxt !== cur) {
        this.phWaitT = (this.phWaitT || 0) + dt;
        if (this.phWaitT >= 2.0) { this.phWaitT = 0; this.plan(m, cur, this.goal); }
        if (cur !== this.waitNode) { this.waitNode = cur; this.waitT = 0; }
        this.waitT += dt;
        return waitPick(m, dt, sub, cur, this.waitT);
      }
      this.phWaitT = 0;
      // s1360: escap wait policy W1. From the cue window onward the lock opens the grip
      // line mid-flight, so hops launched in the cue land frozen; BEFORE the cue the fast
      // wheels are unlandable and the search can only churn (s1359: 386 identical HREJ
      // refusals from gear 2 between windows). Hold on the safe stand, re-planning once
      // per 2 s so a stale path self-heals between locks.
      if (eL && this.scriptQ.length === 0 && (m.onGear >= 0 || m.onLedge >= 0) && m.gripRpm > 0 && nxt < m.gearPos.length && nxt !== cur && Math.abs(m.train.rpm(nxt)) >= m.gripRpm && eL.ph < eL.p - eL.lock - eL.cue) {  // s1361: the hold covers the ledge stand too - the s1361 re-plan routes through the start ledge, and an unsuppressed ledge sweep churned 12k target-1 refusals per window (T11 churn)
        this.escWaitT = (this.escWaitT || 0) + dt;
        if (this.escWaitT >= 2.0) { this.escWaitT = 0; this.plan(m, cur, this.goal); }
        if (cur !== this.waitNode) { this.waitNode = cur; this.waitT = 0; }
        this.waitT += dt;
        return waitPick(m, dt, sub, cur, this.waitT);
      }
      this.escWaitT = 0;
      // s1305: commit-failed edge gate. decide()'s touchdown clears (s1078/s1080) erase
      // the failed commit before the search can see it, and the h3 bounce's real shape is
      // 'landed on the target gear, could not hold it, fell back' - unattributable to the
      // landed-short detector. The surviving signal is the SQ fact itself: the same
      // directed edge re-committed inside 3 s (counted at commit()). After 3 strikes,
      // re-plan around the edge if an alternate route exists; otherwise HOLD in a safe
      // pose for 2 s and decay, so the hop is retried against a rotated phase instead of
            // flailing at 1.13 s cycles until the clock seizes.
      const ekS = cur + '>' + nxt;
      if (!this.legacy && (this.edgeFail[ekS] || 0) >= 3) {
        if (!this.blocked.includes(ekS)) {
          const trialS = this.blocked.concat([ekS]);
          let tgt2 = this.goal, cap2 = 0;
          if (this.restNode >= 0 && m.restAfterWind && m.wound) { tgt2 = this.restNode; cap2 = REST_HOP; }  // s1535/s1537: rest owns navigation
          if (route(m, cur, tgt2, trialS, cap2).length) {
            this.blocked = trialS; this.plan(m, cur, tgt2); this.edgeFail[ekS] = 0; this.waitEdgeT = 0;
            return [0, false];
          }
        }
        // s1307: no alternate route - do NOT hold. Holding let h7's chewers eat while the
        // pilot sat still (win at t54 -> jam loss at t47). Reset the count and fall
        // through to the normal search; this throttles blocked-route probes to one per
        // 3 bounce cycles instead of one per frame.
        this.edgeFail[ekS] = 0; this.waitEdgeT = 0;
      }
      this.waitEdgeT = 0;
      // s1224: during a live pin, only accept search scripts whose clone sheds the pin.
      // The ride-out bisect showed a mesh pinch (h3 gear-3) holds theta to the crush
      // while a transient landing pin (h4 gear-9) releases as the wheel rotates; a
      // script committed from a pin that never releases is the s1122 doomed plan again.
      const livePin = m.pinned > 0.12;
      const ts = (...a) => { const fr = tryScript(...a); return (fr.length && livePin && !scriptEscapesPin(m, dt, sub, fr, nxt)) ? [] : fr; };
      for (const run of (this.handicap ? [] : [1, -1, 0])) {
        for (const jump of [true, false]) {
          let fr = ts(m, nxt, dt, sub, run, jump, run, 100000);
          if (!fr.length && jump) {
            for (const run2 of [1, -1, 0]) {
              if (run2 === run) continue;
              for (const sw of [6, 12, 18, 24, 30]) { fr = ts(m, nxt, dt, sub, run, jump, run2, sw); if (fr.length) break; }
              if (fr.length) break;
            }
          }
          if (fr.length) { const cfr = this.commit(m, nxt, fr); if (cfr.length) return cfr; }
        }
      }
      // s1361: a sweep that exhausts with zero committable candidates is an edge strike
      // too (the s1305 gate only counted commit() calls, so an edge whose trials never
      // pass accrued no strikes and the route never re-planned around it: h14 pinned the
      // pilot on the start ledge while 11>1 failed in-trial every frame). Escap hours
      // only; shipped-hour baselines must not move.
      if (escSeed(m)) { const __pfS = this._pf = this._pf || {}; const __pfSF = __pfS[ekS] != null ? __pfS[ekS] : -9999; if (this.fr - __pfSF < 300) this.edgeFail[ekS] = (this.edgeFail[ekS] || 0) + 1; __pfS[ekS] = this.fr; }
      // s1083: mesh-chain hops need a long approach. Measured (tools/_s1082_sweep.py + _s1083_probe.py,
      // hour 12): from the pilot's real standing theta on gear 1 (~-137 deg) every immediate jump bounces
      // off gear 2's flank, but launching 20-60 deg further around (theta -117..-77) sticks - and riding
      // the wheel carries theta AWAY from the band, so the approach must be active running, not waiting.
      // The 60-frame pre cap (1 s) can't cover it; gear-target hops get up to 156 frames (2.6 s).
      const gearHop = m.onGear >= 0 && m.gearR && m.gearR[nxt] !== undefined;
      const preList = gearHop ? [6, 12, 18, 24, 30, 36, 42, 48, 60, 84, 108, 132, 156]
                              : (this.handicap ? [12, 18, 24, 30, 36, 42, 48, 54, 60] : [6, 12, 18, 24, 30, 36, 42, 48, 54, 60]);
      for (const preRun of [1, -1, 0]) {
        for (const pre of preList) {
          if (this.handicap && pre < this.reactFrames) continue;
          for (const run of [1, -1, 0]) {
            let fr2 = ts(m, nxt, dt, sub, run, true, run, 100000, preRun, pre);
            if (fr2.length && this.handicap && !this.robust(m, nxt, dt, sub, run, preRun, pre)) fr2 = [];
            if (!fr2.length) {  // s1090: flight-backpedal candidates - s1087 sweep landed g2 with run2=-1 flights where constant-run never did
              fr2 = ts(m, nxt, dt, sub, run, true, -1, 100000, preRun, pre);
              if (fr2.length && this.handicap && !this.robust(m, nxt, dt, sub, run, preRun, pre, -1)) fr2 = [];
            }
            if (fr2.length) { const cfr = this.commit(m, nxt, fr2); if (cfr.length) return cfr; }
          }
        }
      }
      // s1224: empty-scriptQ pin walk-out, moved here from the hoisted guard. The whole
      // cascade above runs first while pinned (h4 gear-9 landing: the executor re-plans
      // the 9->10 hop and no guard is needed); only when every search failed and the
      // pilot is STILL pinned does the s1169 walk-out fire (h3 3->4 mesh pinch, h2 fatal
      // walk: nothing survives, so a buffered jump leaves the rim before pinTime 0.35).
      if (m.onGear >= 0 && m.pinned > 0.12) {
        this.cmLog(m, 'd3', null, null);
        let anySafe = false; const hor = Math.trunc(0.5/dt);
        for (let ri = 0; ri < 3 && !anySafe; ri++) { const rr = [0,1,-1][ri], c = clone(m); for (let f = 0; f < hor; f++) { for (let s2 = 0; s2 < sub; s2++) c.step(dt/sub, rr); if (c.fell || c.crushed || c.pinned > 0 || c.node() !== m.node()) break; } if (!c.fell && !c.crushed && c.pinned <= 0 && c.node() === m.node()) anySafe = true; }
        this.waitNode = m.node(); this.waitT = dt;
        if (anySafe) return waitPick(m, dt, sub, m.node(), dt);
        return [0, true, 2];
      }
      // s1177: live-jump oracle. Scripted walk-then-jump searches cannot reach the launch
      // window on fast mesh pairs (h3 3->4: launch band -77..-38 deg vs pilot at -124 deg;
      // walk-then-jump hits=[] even to pre 240 - walking falls off the rim first). A human
      // waits for the moment and jumps: each frame, jump NOW from the live state if a clone
      // jumping this frame lands on nxt.
      if (gearHop) {
        for (const run of [1, -1, 0]) {
          const c = clone(m); c.pressJump(); let left = false, ok = false; const esc = escSeed(m);
          for (let k = 0; k < 240; k++) {
            for (let s2 = 0; s2 < sub; s2++) c.step(dt / sub, run); escTick(c, esc);
            if (c.fell || c.crushed) break;
            const n = c.node();
            if (n < 0) left = true;
            else if (left || n !== m.node()) { if (n === nxt) { if (esc) { let st = 0; while (st < 10) { for (let s2 = 0; s2 < sub; s2++) c.step(dt / sub, run); escTick(c, esc); if (c.fell || c.crushed || c.node() !== nxt) break; st++; } ok = st >= 10; } else ok = true; } break; }
          }
          // s1361: the fast lane obeys W2 too - a tRel-0.2 og landing leaked through here in the T11 scratch
          if (ok && esc && m.gripRpm > 0 && nxt < m.gearPos.length && c.escapOwn && Math.abs(m.train.rpm(nxt)) >= m.gripRpm && esc.p - esc.ph < 0.4) { if (typeof window !== 'undefined') { const _k = nxt + ':oglate'; (window.__HREJ = window.__HREJ || {})[_k] = (window.__HREJ[_k] || 0) + 1; } ok = false; }
          if (ok) { const fr = [[run, true]]; for (let k2 = 0; k2 < 90; k2++) fr.push([run, false]); const cfr = this.commit(m, nxt, fr); if (cfr.length) return cfr; }
        }
      }
      // s1178: reposition executor. The launch band for a mesh-pair hop (tryMove sweep)
      // can sit far from the pilot's live theta, and walk-then-jump scripts cannot bridge
      // it (s1177: h3 3->4, band -77..-38 deg vs pilot parked at -124 deg, hits=[] even
      // to pre 240). A human walks toward the launch spot first: when every search and the
      // live-jump oracle fail on a gear hop, walk toward the nearest band angle, re-searching
      // each frame so the first moment the hop works, it commits. Sign: run=1 raises theta.
      if (gearHop && m.onGear >= 0) {
        if (!this._band || this._band.key !== cur + ':' + nxt || this._band.age > 30) {
          const UPc = -Math.PI / 2, angs = [];
          for (let k = 0; k < 9; k++) {
            const a = UPc + (-0.9 + 1.8 * k / 8) * m.walkArc;
            let hit = false;
            for (const rd of [1, 0, -1]) { if (hit) break; for (const jump of [true, false]) { if (!jump && rd === 0) continue; if (tryMove(m, cur, a, rd, jump) === nxt) { hit = true; break; } } }
            if (hit) angs.push(a);
          }
          this._band = angs.length ? { key: cur + ':' + nxt, angles: angs, age: 0, skip: 0, dir: 1 } : null;
        } else this._band.age++;
      }
      if (gearHop && this._band && m.onGear >= 0) {
        let d = 0, best = 1e9;
        for (const a of this._band.angles) {
          let x = a - m.theta;
          while (x > Math.PI) x -= 2 * Math.PI;
          while (x < -Math.PI) x += 2 * Math.PI;
          if (Math.abs(x) < best) { best = Math.abs(x); d = x; }
        }
        if (d * this._band.dir < 0) { this._band.skip++; this._band.dir = d > 0 ? 1 : -1; }
        else this._band.dir = d > 0 ? 1 : -1;
        if (this._band.skip > 4) {  // shimmying at one band sample: advance to the next one along
          const idx = this._band.angles.indexOf(this._band.angles.reduce((p, c) => { let px = p - m.theta, cx = c - m.theta; while (px > Math.PI) px -= 2 * Math.PI; while (px < -Math.PI) px += 2 * Math.PI; while (cx > Math.PI) cx -= 2 * Math.PI; while (cx < -Math.PI) cx += 2 * Math.PI; return Math.abs(cx) < Math.abs(px) ? c : p; }));
          const ni = (idx + this._band.dir + this._band.angles.length) % this._band.angles.length;
          this._band.target = this._band.angles[ni]; this._band.skip = 0;
        }
        let t2 = this._band.target;
        if (t2 === undefined) { let bx = 1e9; for (const a of this._band.angles) { let x = a - m.theta; while (x > Math.PI) x -= 2 * Math.PI; while (x < -Math.PI) x += 2 * Math.PI; if (Math.abs(x) < bx) { bx = Math.abs(x); t2 = a; } } this._band.target = t2; }
        let dx = t2 - m.theta;
        while (dx > Math.PI) dx -= 2 * Math.PI;
        while (dx < -Math.PI) dx += 2 * Math.PI;
        if (Math.abs(dx) < 0.05) { this._band.skip++; dx = 0.2 * this._band.dir; }
        const run = dx > 0 ? 1 : -1;
        if (typeof window !== 'undefined') { window.__HREP = window.__HREP || []; if (window.__HREP.length < 200) window.__HREP.push([+m.t.toFixed(2), cur, nxt, +(m.theta * 57.29578).toFixed(0), run]); }
        return [run, false];
      }
      if (typeof window !== 'undefined') { window.__HFAIL = window.__HFAIL || []; if (window.__HFAIL.length < 200) window.__HFAIL.push([+m.t.toFixed(2), cur, nxt, this.path.join('>'), this.committedTo]); }  // s1172: hop-search fell through - log what the executor was asked to land
      // s1267: s233 stale-path reroute, ported from the engine pilot. Nothing landed
      // for ~0.75 s; the planned path is likely stale (wheel speeds moved under it).
      // Rebuild the route from the live mech; a truly unreachable goal costs one
      // route() call per 2 s, not per frame. Unconditional (no keeps-chew gate):
      // the engine's s1011 blocked-hop memory nests inside this, gated separately.
      this.failF++; if (this.rerouteCd > 0) this.rerouteCd--;
      if (this.failF >= 45 && this.rerouteCd <= 0) {
        const fresh = route(m, cur, this.goal, this.blocked);
        if (fresh.length) this.path = fresh;
        this.rerouteCd = 120; this.failF = 0;
      }
      if (cur !== this.waitNode) { this.waitNode = cur; this.waitT = 0; }
      this.waitT += dt;
      // s1011: blocked-hop memory (keeps-chew gate only, so shipped hours keep their
      // baseline paths). When one directed hop stays unexecutable for a second - the
      // measured s1010 case: ledge 13 -> the spinning driver, route() said reachable,
      // the executor never landed it - mark the edge and re-plan around it, but only
      // if a path still exists; never strand the pilot on a blocked-only graph.
      if ((rust && rust.transplantKeepsChew || this.blockedAlways) && this.waitT > 1.0 && nxt >= 0) {
        const key = cur + '>' + nxt;
        if (!this.blocked.includes(key)) {
          const trial = this.blocked.concat([key]);
          // s1076: only mark the edge when an alternate route still exists - marking into a
          // stranded graph would empty this.path and freeze the pilot harder than the stall
          if (route(m, cur, this.goal, trial).length) {
            this.blocked = trial; this.plan(m, cur, this.goal); this.waitT = 0;
            if (this.huntNode >= 0) this.huntNode = -2;  // s1011: re-pick a reachable chewer on the new graph
          }
        }
      }
      return waitPick(m, dt, sub, cur, this.waitT);
    }
  }

  // s1085: debug wrapper - log every gear1->gear2 trial the bot evaluates (gated by window.__TS)

  // s1122: the safe-wait picker, extracted from decide()'s wait path so the s1122
  // pinned-script drop can use the same choice: among run directions [0,1,-1], pick one
  // that survives a 0.5 s horizon without a fall, crush or pin; else the longest survivor.
  function waitPick(m, dt, sub, cur, waitT) {
    const horizon = Math.trunc(0.5 / dt), safe = []; let best = [0, false], bestN = -1;
    for (const run of [0, 1, -1]) {
      const c = clone(m); let n = 0;
      while (n < horizon) {
        for (let s = 0; s < sub; s++) c.step(dt / sub, run);
        if (c.fell || c.crushed || c.pinned > 0 || c.node() !== cur) break;
        n++;
      }
      if (n >= horizon) safe.push(run);
      if (n > bestN) { bestN = n; best = [run, false]; }
    }
    if (safe.length) return [safe[Math.trunc(waitT / 0.7) % safe.length], false];
    return best;
  }
  function scriptEscapesPin(m, dt, sub, q, target) {
    if (!q.length) return false;
    const c = clone(m);
    c.probeLog = [];
    // s1225: the old early return on the shed rode scripts whose TAIL killed the pilot
    // (engine h3 n0: gear-3 pin ends t=2.77 q=40, script keeps riding, crushed t=2.98
    // gear=-1 q=27 mid-mesh, 13 script steps later; the verdict never looked past the
    // shed). Replay now runs to the script's end: ride only when the clone survives the
    // whole queued tail (or ends on the committed target), drop the moment it dies.
    let shed = false;
    for (const fr of q) {
      if (fr[1]) c.pressJump();
      for (let s2 = 0; s2 < sub; s2++) {
        c.step(dt / sub, fr[0]);
        if (c.pinned <= 0) shed = true;
        if (c.fell || c.crushed) return false;
      }
    }
    return !c.fell && !c.crushed && (shed || c.node() === target);
  }
  function tryScript(m, target, dt, sub, run, jump, run2, sw, preRun = 0, pre = 0) {
    const fr = tryScript0(m, target, dt, sub, run, jump, run2, sw, preRun, pre);
    if (typeof window !== 'undefined' && window.__TS && window.__TS.length < 600 && m.node() === 1 && target === 2)
      window.__TS.push({run, jump, run2, sw, preRun, pre, len: fr.length, th: +(m.theta * 57.29578).toFixed(0)});
    return fr;
  }
  const api = { Bot, route, movesFrom, tryMove, clone };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MSB = api;
})(typeof window !== 'undefined' ? window : globalThis);
