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
    for (let k = 0; k < 240; k++) {
      m.step(1 / 60, k < sw ? rd : rd2);
      if (m.crushed || m.fell) return -1;
      if (m.node() < 0) left = true; else if (left) return m.node();
    }
    return -1;
  }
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
    return out;
  }
  // s1011: blocked - directed edges the executor could not land (see Bot.decide); the
  // router plans around them. Empty by default, so shipped hours keep their baseline paths.
  function route(m, start, to, blocked = []) {
    const prev = new Map([[start, -1]]), q = [start], __rej = [];
    while (q.length) { const n = q.shift(); if (n === to) break; for (const k of movesFrom(m, n)) { if (blocked.includes(n + '>' + k)) { __rej.push([n, k, 'blk']); continue; } if (!prev.has(k)) { if (m.gripRpm > 0 && k < m.gearPos.length && k !== start && Math.abs(m.train.rpm(k)) >= m.gripRpm) { __rej.push([n, k, +Math.abs(m.train.rpm(k)).toFixed(1)]); continue; } prev.set(k, n); q.push(k); } } }  // s229: the grip line - a fast wheel is no route node (start exempt)
    if (!prev.has(to)) { if (typeof window !== 'undefined' && window.__PROBE) { window.__PREJ = window.__PREJ || []; if (window.__PREJ.length < 100) window.__PREJ.push([+m.t.toFixed(2), start, to, __rej.slice(0, 24)]); } return []; }
    const out = [to]; while (prev.get(out[0]) >= 0) out.unshift(prev.get(out[0]));
    return out;
  }
  function tryScript0(m, target, dt, sub, run, jump, run2, sw, preRun = 0, pre = 0) {
    const c = clone(m), frames = []; let left = false;
    const __dbg = (typeof window !== 'undefined' ? window : globalThis).__CBR2;
    if (__dbg) console.log('CALL', target, preRun, pre, 'start', c.pos.x.toFixed(6), c.pos.y.toFixed(6), c.vel.x.toFixed(6), c.vel.y.toFixed(6), 'og', c.onGear, 'pinned', c.pinned.toFixed(4), 'killY', c.killY);
    for (let f = 0; f < 240 + pre; f++) {
      const r = f < pre ? preRun : (f - pre < sw ? run : run2), j = jump && f === pre;
      if (j) c.pressJump();
      for (let s = 0; s < sub; s++) c.step(dt / sub, r);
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
    constructor() { this.path = []; this.goal = -1; this.scriptQ = []; this.committedTo = -1; this.jc = -1; this.jcTap = -99; this.fr = 0; this.commits = 0; this.handicap = false; this.reactFrames = 12; this.marginFrames = 2; this.scratch = null; this.waitNode = -1; this.waitT = 0; this.huntNode = -2; this.realGoal = -1; this.lastTransplants = -1; this.blocked = []; this.blockedAlways = false; this.wasAir = false; this.tapT = 0; this.tapNow = false; this.tapBeetle = null; this.failF = 0; this.rerouteCd = 0; }  // s1267: s233 stale-path reroute counters  // s1011: -2 = need a pick, -1 = hunt ended; tap state, see decide()  // s1011: blocked-hop memory, see decide()
    plan(m, start, to) { const __ok0 = route(m, start, to, this.blocked); let __ok = __ok0, __fb = 0; if (!__ok.length && this.blocked.length) { __ok = route(m, start, to, []); if (__ok.length) { this.blocked = []; this.huntNode = -2; __fb = 1; } } if (typeof window !== 'undefined' && window.__DC && window.__DC.length < 800) window.__DC.push(['p', +m.t.toFixed(2), start, to, __ok.length > 0 ? 1 : 0, __ok.length, __fb]); if (typeof window !== 'undefined') { window.__PLOG=window.__PLOG||[]; if(window.__PLOG.length<200)window.__PLOG.push(['p', +m.t.toFixed(2), start, to, __ok.length > 0 ? 1 : 0, __ok.length, __fb]); } this.goal = to; this.path = __ok; this.lastLen = __ok.length; return __ok.length > 0; }
    nextAfter(m, cur) {
      let k = this.path.indexOf(cur);
      if (k < 0) {
        // the GDScript scratch clone shares the live layout arrays; JS re-layout swaps them, so refresh
        const s = this.scratch; s.gearPos = m.gearPos; s.gearR = m.gearR; s.ledges = m.ledges;
        const r = route(s, cur, this.goal, this.blocked); if (r.length < 2) return -1; this.path = r; k = 0;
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
    commit(m, nxt, fr) { this.cmLog(m, 'c', nxt, fr); const q0 = this.scriptQ.length; this.committedTo = nxt; this.failF = 0; this.commits++; this.scriptQ = fr; if (typeof window !== 'undefined' && window.__PROBE && (window.__SQ = window.__SQ || []).length < 60) window.__SQ.push({ at: this.fr, q0, t: +m.t.toFixed(2), q: fr.map(f => [f[0], f[1] ? 1 : 0]) }); if (typeof window !== 'undefined' && window.__PROBE && (window.__SIM = window.__SIM || []) && window.__SIM.length < 6 && ((m.node() === 1 && nxt === 2) || (m.node() === 3 && nxt === 12) || (m.node() === 13 && nxt === 1)) && this._dt) { const c = clone(m), traj = []; for (let f = 0; f < fr.length; f++) { const rr = fr[f][0], jj = fr[f][1]; if (jj) c.pressJump(); for (let s2 = 0; s2 < this._sub; s2++) c.step(this._dt / this._sub, rr); traj.push([+c.t.toFixed(2), +(c.theta * 57.29578).toFixed(1), c.onGear, +c.vel.x.toFixed(0), rr, jj ? 1 : 0, +c.pos.x.toFixed(1), +c.pos.y.toFixed(1), +c.vel.y.toFixed(0)]); } window.__SIM.push({ at: this.fr, t0: +m.t.toFixed(2), th0: +(m.theta * 57.29578).toFixed(1), traj }); } const out = this.scriptQ.shift(); if (out[1]) this.jcTap = this.fr; return out; }
    cmLog(m, k, nxt, fr) { if (typeof window === 'undefined' || !window.__PROBE || !window.__CM || window.__CM.length > 400) return; window.__CM.push({ k, t:+m.t.toFixed(2), nd:m.node(), og:m.onGear, ol:m.onLedge, th:+(m.theta*57.29578).toFixed(1), vx:+m.vel.x.toFixed(1), n:(nxt==null?this.committedTo:nxt), q:(fr==null?this.scriptQ.length:fr.length), ji:(fr?fr.findIndex(f=>f[1]):-1) }); }  // s1086: probe-only commit/drop/hold boundary log for the h12 trace
    decide(m, dt, sub, rust) { this._dt = dt; this._sub = sub;  // s1094: stashed for commit()'s sim-vs-live trace
      if (typeof window !== 'undefined') { window.__DEC = window.__DEC || []; if (window.__PROBE && window.__DEC.length < 4000) window.__DEC.push([+m.t.toFixed(2), this.scriptQ.length, m.onGear, m.jumpCount|0, this.committedTo|0]); }  // s1141: probe-gated, now self-initializing
      if (typeof window !== 'undefined' && window.__SWEEP12 && !window.__SWEEP && m.onGear === 1) { const th = m.theta * 57.29578; if (th <= -147 && th >= -120) window.__SWEEP = { th0: Math.round(th), rows: sweep12(m, dt, sub) }; }  // s1087: one probe-only catch-window sweep from the first g1 stand
      const __on = m.node() >= 0; if (__on && this.wasAir && this.scriptQ.length) { this.cmLog(m, 'd1', null, null); this.scriptQ.length = 0; this.committedTo = -1; } this.wasAir = !__on;  // s1078: stale hop scripts die at touchdown; replan from the real standing theta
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
      if (rust && rust.transplantKeepsChew) {
        this.tapT += dt;
        if (this.tapT >= 0.25 && m.onGear >= 0) {
          const b = rust.beetles.find(b2 => b2.state === 'alive' && b2.chew > 0 && b2.gear === m.onGear);
          if (b) { this.tapNow = true; this.tapBeetle = b; this.tapT = 0; }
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
        if (rust.transplants !== this.lastTransplants) { this.lastTransplants = rust.transplants; this.blocked = []; this.huntNode = -2; }  // s1011: ratios shift -> re-pick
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
      const cur = m.node();
      if (cur < 0 || cur === this.goal) return [0, false];
      const nxt = this.nextAfter(m, cur);
      if (nxt < 0) return [0, false];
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
          if (fr.length) return this.commit(m, nxt, fr);
        }
      }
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
            if (fr2.length) return this.commit(m, nxt, fr2);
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
          const c = clone(m); c.pressJump(); let left = false, ok = false;
          for (let k = 0; k < 240; k++) {
            for (let s2 = 0; s2 < sub; s2++) c.step(dt / sub, run);
            if (c.fell || c.crushed) break;
            const n = c.node();
            if (n < 0) left = true;
            else if (left || n !== m.node()) { if (n === nxt) ok = true; break; }
          }
          if (ok) { const fr = [[run, true]]; for (let k2 = 0; k2 < 90; k2++) fr.push([run, false]); return this.commit(m, nxt, fr); }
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
