// s1476: hour seventeen solo model, THE GREAT PENDULUM (PLAN.md h17 sketch). A sweep
// hazard whose PERIOD IS THE PLAYER'S OWN LEVER: actual period = base / clock rate, so
// the same rewiring that beats the strike shortens the crossing windows. Pure logic, no
// drawing; the sim integration gets its own pass once this passes solo.
'use strict';
function pendCfg(h) {
  if (!h || !(h.pend_gear > 0)) return null;   // default off for h1-h16
  return { gear: h.pend_gear, lenPx: h.pend_len_px || 120, arcRad: h.pend_arc_rad || 1.1,
           basePeriod: h.pend_period_s || 6.0, kill: !!h.pend_kill, bobR: h.pend_bob_r || 14 };
}
function pendPeriod(cfg, rate) { return cfg.basePeriod / Math.max(rate, 0.05); }
function bobAngle(t, cfg, rate) {
  return cfg.arcRad * Math.sin(2 * Math.PI * t / pendPeriod(cfg, rate));
}
function bobPos(pivot, angle, cfg) {
  return { x: pivot.x + cfg.lenPx * Math.sin(angle), y: pivot.y + cfg.lenPx * Math.cos(angle) };
}
function bobHits(bp, mechPos, bobR, gracePx) {
  const dx = bp.x - mechPos.x, dy = bp.y - mechPos.y;
  return Math.hypot(dx, dy) <= bobR + (gracePx || 6);
}
// s1482: the warn lookahead reads the mechanic's MOTION, not just its position. A mech
// walking into the sweep band must be warned before its body is inside the ball, so each
// sample tests where the mech will BE at that wall time (velocity clamped to 200 px/s so
// a shove-fling or a fast rim cannot predict absurd distances).
function warnLookahead(cfg, ph, mult, pivot, mechPos, mechVel, warnS) {
  const n = 12, ldt = (warnS || 0.9) / n;
  const vs = Math.hypot(mechVel.x, mechVel.y), vc = Math.min(vs, 200);
  const vx = vs > 1e-6 ? mechVel.x / vs * vc : 0, vy = vs > 1e-6 ? mechVel.y / vs * vc : 0;
  for (let k = 1; k <= n; k++) {
    const t = ldt * k;
    const fa = cfg.arcRad * Math.sin(2 * Math.PI * (ph + t * mult) / cfg.basePeriod);
    const bp = bobPos(pivot, fa, cfg);
    // position future: the mech where it IS (covers standing on the path and curved-rim
    // walks, whose straight-line velocity prediction escapes the sweep)
    if (bobHits(bp, mechPos, cfg.bobR, 10)) return true;
    // motion future: the mech where it is HEADED (covers walking into the band)
    if (vs > 1e-6 && bobHits(bp, { x: mechPos.x + vx * t, y: mechPos.y + vy * t }, cfg.bobR, 10)) return true;
  }
  return false;
}
// s1484: the time-to-strike cue. The band says WHERE the sweep reaches; the sweep-ahead
// arc says WHEN: it spans where the bob will actually be within the next cueS seconds of
// clock time, anchored at the bob's current angle and extending in its swing direction.
// Inside the sweep-ahead = under cueS to contact. Returns null when the bob is effectively
// parked (apex), where no timing information exists to give.
function sweepAhead(cfg, ph, mult, cueS) {
  const w = 2 * Math.PI * mult / cfg.basePeriod;
  const omega = cfg.arcRad * w * Math.cos(2 * Math.PI * ph / cfg.basePeriod);  // rad of pend-angle per second of wall time
  const a0 = cfg.arcRad * Math.sin(2 * Math.PI * ph / cfg.basePeriod);
  const a1 = cfg.arcRad * Math.sin(2 * Math.PI * (ph + cueS * mult) / cfg.basePeriod);
  if (Math.abs(a1 - a0) < 0.02 || Math.abs(omega) < 0.05) return null;  // parked at the apex: no cue
  return { a0: +a0.toFixed(4), a1: +a1.toFixed(4), omega: +omega.toFixed(4) };
}
const MSP_API = { pendCfg, pendPeriod, bobAngle, bobPos, bobHits, warnLookahead, sweepAhead };
if (typeof module !== 'undefined' && module.exports) module.exports = MSP_API;
else if (typeof window !== 'undefined') window.MSP = MSP_API;
