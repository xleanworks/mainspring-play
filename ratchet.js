// s1485: hour eighteen solo model, THE RATCHET (PLAN.md h18 sketch). A one-way gear: riding
// WITH its spin is a free surface, riding AGAINST it drains grip, ramped over ratchet_ramp_s
// so a wrong-direction jump never snaps. The player's ratio lever governs its speed, so the
// same rewiring that buys strike time makes the against-grain crossing more expensive. Pure
// logic, no drawing; the sim integration and draw legs get their own passes.
'use strict';
function ratchetCfg(h) {
  if (!h || !(h.ratchet_gear > 0)) return null;   // default off for h1-h17
  return { gear: h.ratchet_gear, dir: h.ratchet_dir > 0 ? 1 : -1,
           dragRate: h.ratchet_drag || 30, rampS: h.ratchet_ramp_s || 0.5,
           radius: h.ratchet_radius || 56, pitchPx: h.ratchet_pitch || 18 };
}
// The surface direction at the mechanic's contact point: tangent to the gear, signed by the
// ratchet's own direction. away from the pivot is radial; the free spin carries you along
// surfDir, fighting it is against the pawl.
function surfDir(pivot, mechPos, cfg) {
  const dx = mechPos.x - pivot.x, dy = mechPos.y - pivot.y, d = Math.hypot(dx, dy) || 1;
  return { x: -dy / d * cfg.dir, y: dx / d * cfg.dir };
}
// Surface speed in px/s at the rim for a given clock multiplier (base speed at x1.0).
function surfSpeed(cfg, mult) { return (cfg.baseSurfPx || 70) * Math.max(mult, 0.05); }
// How hard the mechanic fights the belt: the against-component of (mechVel - surfVel) along
// surfDir, clamped at 0. With the grain this is 0; against it grows with their relative speed.
function againstPx(cfg, surfVel, mechVel) {
  const rel = { x: mechVel.x - surfVel.x, y: mechVel.y - surfVel.y };
  const d = Math.hypot(surfVel.x, surfVel.y) || 1;
  const along = (rel.x * surfVel.x + rel.y * surfVel.y) / d;  // + = with the grain
  return Math.max(0, -along);
}
// The drain, ramped: 0 when the against-state starts, full only after ratchet_ramp_s of
// continuous against-grain motion (the h18 sketch's risk 4: no snap).
function gripDrag(cfg, againstS) {
  return cfg.dragRate * Math.min(1, Math.max(0, againstS) / cfg.rampS);
}
// ---- s1489: draw-facing helpers (the telegraph and the meter read BEFORE you commit) ----
// The pawl arrow: a short arc hugging the rim that names the FREE direction, i.e. the way
// the wheel's own spin already carries you. It starts at a contact angle and sweeps
// ARROW_SPAN in the spin's sign, in the same canvas convention the sim moves theta in
// (theta += omega*dt), so "arrow way" and "belt way" are the same way by construction.
const ARROW_SPAN = 0.9;
function pawlArrow(cfg, thetaAt) {
  const a0 = thetaAt, a1 = thetaAt + ARROW_SPAN * cfg.dir;
  return { a0, a1, cw: cfg.dir > 0, span: ARROW_SPAN };
}
// The grip ring's color: brass at a full pool, sliding to the red as it drains, and a
// `low` flag under a quarter pool so the caller can pulse it. Pure read, no state.
function gripRing(frac) {
  const f = Math.min(1, Math.max(0, frac));
  const mix = (a, b) => Math.round(a + (b - a) * (1 - f));
  return { r: mix(201, 217), g: mix(161, 69), b: mix(74, 42), low: f < 0.25 };
}
// s1504: telegraph occlusion (critic s1503 rank 1). The telegraph belongs to the ratchet
// wheel, so where a meshing gear's face covers the band the arc is CUT instead of painting
// over the platform: it reads as passing behind it. Pure geometry, no drawing. Returns the
// covered and visible sub-spans as t in [0,1] along the oriented sweep a0->a1.
function bandCuts(c, rr, a0, a1, gears) {
  const span = a1 - a0, TAU = Math.PI * 2;
  if (!isFinite(span) || Math.abs(span) < 1e-6 || !gears || !gears.length) return { vis: [[0, 1]], covered: [] };
  const raw = [];
  for (const g of gears) {
    const dx = g.x - c.x, dy = g.y - c.y, d = Math.hypot(dx, dy);
    if (d < 1e-6) { if (g.r + 10 >= rr) raw.push([0, 1]); continue; }  // centred on the band: full cover
    const R = g.r + 10;  // body + the 8 px ink halo + 2 px pad
    if (Math.abs(d - rr) >= R) continue;
    const cosb = Math.max(-1, Math.min(1, (d * d + rr * rr - R * R) / (2 * d * rr)));
    const b = Math.acos(cosb), base = Math.atan2(dy, dx);
    for (let k = -2; k <= 2; k++) {
      let t0 = (base - b + TAU * k - a0) / span, t1 = (base + b + TAU * k - a0) / span;
      if (t0 > t1) { const tmp = t0; t0 = t1; t1 = tmp; }
      t0 = Math.max(0, t0); t1 = Math.min(1, t1);
      if (t1 - t0 > 0.004) raw.push([t0, t1]);
    }
  }
  raw.sort((p, q) => p[0] - q[0]);
  const covered = [];
  for (const it of raw) { const last = covered[covered.length - 1]; if (last && it[0] <= last[1] + 0.004) last[1] = Math.max(last[1], it[1]); else covered.push([it[0], it[1]]); }
  const vis = [];
  let cur = 0;
  for (const it of covered) { if (it[0] > cur + 0.004) vis.push([cur, it[0]]); cur = Math.max(cur, it[1]); }
  if (cur < 1 - 0.004) vis.push([cur, 1]);
  const kept = vis.filter(sp => sp[1] - sp[0] >= 0.06);  // s1504b: sub-stub fragments read as broken-off arc pieces; fold them away
  return { vis: kept, covered };
}
const MSP_API2 = { ratchetCfg, surfDir, surfSpeed, againstPx, gripDrag, pawlArrow, gripRing, bandCuts };
if (typeof module !== 'undefined' && module.exports) module.exports = MSP_API2;
else if (typeof window !== 'undefined') window.MRT = MSP_API2;
