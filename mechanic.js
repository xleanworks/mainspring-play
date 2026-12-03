// s138: Canvas-port spike, step 3. Line-for-line port of core/mechanic.gd (rim riding, pinch,
// solid-disc and ledge collision, coyote/buffer jumps, death and respawn) and Level.lay_out.
// Points are plain {x, y}. Works as a browser script (window.MSM) or node module.
(function (root) {
  const TAU = Math.PI * 2, UP = -Math.PI / 2, PITCH = 9.0;
  const V = (x, y) => ({ x, y });
  const add = (a, b) => V(a.x + b.x, a.y + b.y), sub = (a, b) => V(a.x - b.x, a.y - b.y);
  const mul = (a, k) => V(a.x * k, a.y * k), len = (a) => Math.hypot(a.x, a.y);
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y), dot = (a, b) => a.x * b.x + a.y * b.y;
  const norm = (a) => { const l = len(a); return l === 0 ? V(0, 0) : V(a.x / l, a.y / l); };
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
  const wrapf = (v, a, b) => { const r = b - a; return a + (((v - a) % r) + r) % r; };
  const lerp = (a, b, t) => a + (b - a) * t;
  const arcDist = (a, b) => Math.abs(wrapf(a - b, -Math.PI, Math.PI));
  // ledge: {x, y, w, h}; top edge y is the walking surface
  function layOut(lv, g) {
    const pos = [], r = [];
    for (let i = 0; i < g.teeth.length; i++) {
      r[i] = g.teeth[i] * PITCH / TAU;
      if (g.parent[i] < 0) pos[i] = (lv.anchor && lv.anchor[i]) ? lv.anchor[i] : lv.base;
      else { const p = g.parent[i], a = lv.dirDeg[i] * Math.PI / 180; pos[i] = add(pos[p], mul(V(Math.cos(a), Math.sin(a)), r[p] + r[i])); }
    }
    return { pos, r };
  }
  class Mechanic {
    constructor(train) {
      this.train = train; this.gearPos = []; this.gearR = []; this.ledges = []; this.onLedge = -1;
      this.pos = V(0, 0); this.vel = V(0, 0); this.onGear = -1; this.theta = 0;
      this.runSpeed = 120; this.jumpSpeed = 340; this.gravity = 900; this.walkArc = 1.0;
      this.coyoteTime = 0.10; this.jumpBuffer = 0.12; this.coyote = 0; this.buffered = 0;
      this.killY = 2000; this.fell = false; this.airCarry = 0; this.bodyR = 8; this.crushed = false;
      this.lastSafe = 0; this.gripRpm = 0; this.deaths = 0; this.probeLog = []; this.autoRespawn = false; this.pinTime = 0.35; this.pinned = 0;  // s229: gripRpm rides the mechanic
      this.t = 0; this.deathLog = [];  // s238: fell-loop telemetry - every death logged with t, cause, spot, gear
      this.respawnDelay = 0; this.respawnWait = 0;
    }
    omega(i) { return this.rpmView(i) / 60 * TAU; }  rpmView(i) { return this.escapOwn === undefined ? this.train.rpmView(i) : (this.escapOwn ? 0.0 : this.train.rpm(i)); }  // s1360: a trial mech (escapOwn set by escTick) reads its OWN clock: frozen reads 0, unfrozen reads true rpm - the old fallback leaked the live train's flag into trials whose clock had wrapped past the release, so doomed landings looked legal in-trial and got committed (s1359 probe deaths)  // s1359: a trial mech carries its own lock flag (escapOwn), so a trial never stomps the live train's flag; the live mech has none and reads the train's truth
  // s1358: the lock freezes carry
    surfaceVelocity(i, a) { return mul(V(-Math.sin(a), Math.cos(a)), this.omega(i) * this.gearR[i]); }
    rim(i, a) { return add(this.gearPos[i], mul(V(Math.cos(a), Math.sin(a)), this.gearR[i])); }
    placeOn(i, a = UP) { this.onLedge = -1; this.onGear = i;
      // s229: a wheel above the grip line cannot be stood on, so it is never the respawn point.
      if (!(this.gripRpm > 0 && Math.abs(this.rpmView(i)) >= this.gripRpm)) this.lastSafe = i; this.theta = a; this.vel = V(0, 0); this.pos = this.rim(i, a); }  // s1358: rpmView - fast wheels are standable during the lock
    pressJump() { this.buffered = this.jumpBuffer; }
    step(dt, runDir, braced = false) {
      this.t += dt;
      if (this.fell || this.crushed) {
        if (this.autoRespawn) { this.respawnWait -= dt; if (this.respawnWait <= 0) this.respawn(); }
        return;
      }
      this.buffered = Math.max(0, this.buffered - dt);
      if (this.onLedge >= 0) { this.stepLedge(dt, runDir); return; }
      if (this.onGear >= 0) {
        const i = this.onGear, prev = this.theta;
        this.theta += (braced ? 0 : this.omega(i) * dt) + runDir * this.runSpeed / this.gearR[i] * dt;
        if (this.pinchGear() >= 0) {
          const j = this.pinchGear(), before = this.overlapAt(prev, j);
          if (this.overlapAt(this.theta, j) >= before) this.theta = prev;
          this.pinned += dt;
          if (this.pinned >= this.pinTime) { this.pos = this.rim(i, this.theta); this.die(true); return; }
        } else this.pinned = 0;
        this.pos = this.rim(i, this.theta);
        if (this.buffered > 0) { this.jumpFrom(i); return; }
        if (arcDist(this.theta, UP) > this.walkArc) {
          this.vel = add(this.surfaceVelocity(i, this.theta), V(runDir * this.runSpeed, 0));
          this.airCarry = this.vel.x - runDir * this.runSpeed; this.onGear = -1; this.coyote = this.coyoteTime;
        }
        return;
      }
      this.coyote = Math.max(0, this.coyote - dt);
      if (this.buffered > 0 && this.coyote > 0) { this.buffered = 0; this.coyote = 0; this.vel = V(this.vel.x, -this.jumpSpeed); }
      this.vel = V(lerp(this.vel.x, runDir * this.runSpeed + this.airCarry, 1 - Math.exp(-4 * dt)), this.vel.y + this.gravity * dt);
      this.pos = add(this.pos, mul(this.vel, dt));
      if (this.collide()) return;
      if (this.pos.y > this.killY) this.die(false);
    }
    jumpFrom(i) { const sv = this.surfaceVelocity(i, this.theta); this.vel = add(sv, V(0, -this.jumpSpeed)); this.airCarry = sv.x; this.onGear = -1; this.buffered = 0; this.coyote = 0; this.jumpCount = (this.jumpCount || 0) + 1; if (typeof window !== 'undefined' && window.__PROBE && this.probeLog.length < 400) if (this.probeLog.length >= 400) this.probeLog.shift(); this.probeLog.push({t:Math.round(this.t*100)/100, src:this.isClone?'c':'r', jump:i, theta:Math.round(this.theta*57.3), vx:Math.round(this.vel.x), vy:Math.round(this.vel.y), px:Math.round(this.pos.x), py:Math.round(this.pos.y)}); }
    bodyCenter() { return this.onGear >= 0 ? add(this.pos, mul(V(Math.cos(this.theta), Math.sin(this.theta)), this.bodyR)) : add(this.pos, V(0, -this.bodyR)); }
    pinchGear() {
      if (this.onGear < 0) return -1;
      const bc = this.bodyCenter();
      for (let j = 0; j < this.gearPos.length; j++) if (j !== this.onGear && dist(bc, this.gearPos[j]) < this.gearR[j] + this.bodyR) return j;
      return -1;
    }
    collide() {
      for (let it = 0; it < 3; it++) {
        let hit = false;
        for (let i = 0; i < this.gearPos.length; i++) {
          let bc = add(this.pos, V(0, -this.bodyR));
          const d = sub(bc, this.gearPos[i]), lim = this.gearR[i] + this.bodyR;
          if (len(d) >= lim) continue;
          const n = len(d) > 0.001 ? norm(d) : V(0, -1), a = Math.atan2(n.y, n.x);
          if (typeof window !== 'undefined' && window.__PROBE && (this.probeLog.length < 400)) if (this.probeLog.length >= 400) this.probeLog.shift(); this.probeLog.push({t:Math.round(this.t*100)/100, src:this.isClone?'c':'r', g:i, a:Math.round(a*57.3), arc:Math.round(arcDist(a,UP)*57.3), vy:Math.round(this.vel.y), land:!!(this.vel.y >= 0 && arcDist(a, UP) <= this.walkArc)});
          if (this.vel.y >= 0 && arcDist(a, UP) <= this.walkArc) {
            this.onGear = i; if (!(this.gripRpm > 0 && Math.abs(this.rpmView(i)) >= this.gripRpm)) this.lastSafe = i; this.theta = a; this.pos = add(this.gearPos[i], mul(n, this.gearR[i]));  // s1358: rpmView - fast wheels are landable during the lock
            this.vel = V(0, 0); this.airCarry = 0;
            if (this.buffered > 0) this.jumpFrom(i);
            return true;
          }
          bc = add(this.gearPos[i], mul(n, lim)); this.pos = add(bc, V(0, this.bodyR));
          const into = dot(this.vel, n);
          if (into < 0) { this.vel = sub(this.vel, mul(n, into)); if (Math.abs(n.x) > 0.5) this.airCarry = 0; }
          hit = true;
        }
        for (let k = 0; k < this.ledges.length; k++) {
          const L = this.ledges[k], bc2 = add(this.pos, V(0, -this.bodyR));
          const cp = V(clamp(bc2.x, L.x, L.x + L.w), clamp(bc2.y, L.y, L.y + L.h)), dv = sub(bc2, cp);
          if (len(dv) >= this.bodyR) continue;
          if (this.vel.y >= 0 && bc2.y <= L.y && bc2.x >= L.x && bc2.x <= L.x + L.w) {
            this.placeOnLedge(k, bc2.x); if (this.buffered > 0) this.jumpLedge(0); return true;
          }
          const n2 = len(dv) > 0.001 ? norm(dv) : V(0, 1);
          this.pos = add(add(cp, mul(n2, this.bodyR)), V(0, this.bodyR));
          const into2 = dot(this.vel, n2);
          if (into2 < 0) { this.vel = sub(this.vel, mul(n2, into2)); if (Math.abs(n2.x) > 0.5) this.airCarry = 0; }
          hit = true;
        }
        if (!hit) break;
      }
      return false;
    }
    die(byPinch) {
      if (typeof window !== 'undefined' && window.__CBR2 && this.isClone) console.log('KILL', byPinch?1:0, 't', this.t.toFixed(4), 'pos', this.pos.x.toFixed(6), this.pos.y.toFixed(6), 'vel', this.vel.x.toFixed(6), this.vel.y.toFixed(6), 'og', this.onGear, 'pinned', this.pinned.toFixed(4), 'killY', this.killY, 'fell', this.fell, 'crushed', this.crushed);
      const dg = this.onGear, dl = this.onLedge;
      this.deaths++; if (byPinch) this.crushed = true; else this.fell = true;
      // s238: a fell-loop shows here as repeated fells close in t at the same last_safe spot
      if (this.deathLog.length < 40) this.deathLog.push({ t: Math.round(this.t * 100) / 100, cause: byPinch ? 'crushed' : 'fell', x: Math.round(this.pos.x * 10) / 10, y: Math.round(this.pos.y * 10) / 10, g: dg, l: dl });
      this.onGear = -1; this.onLedge = -1; this.pinned = 0; this.respawnWait = this.respawnDelay;
      if (this.autoRespawn && this.respawnDelay <= 0) this.respawn();
    }
    respawn() {
      this.fell = false; this.crushed = false; this.coyote = 0; this.buffered = 0; this.airCarry = 0; this.pinned = 0;
      if (this.lastSafe >= this.gearPos.length) { const k = this.lastSafe - this.gearPos.length, L = this.ledges[k]; this.placeOnLedge(k, L.x + L.w / 2); }
      else this.placeOn(this.lastSafe, this.safeAngle(this.lastSafe));
    }
    overlapAt(a, j) { const bc = add(this.gearPos[this.onGear], mul(V(Math.cos(a), Math.sin(a)), this.gearR[this.onGear] + this.bodyR)); return this.gearR[j] + this.bodyR - dist(bc, this.gearPos[j]); }
    timeToDanger(i, a) {
      const w = this.omega(i); if (Math.abs(w) < 0.0001) return 1e9;
      let t = 0, ang = a;
      while (t < 30) {
        const bc = add(this.gearPos[i], mul(V(Math.cos(ang), Math.sin(ang)), this.gearR[i] + this.bodyR));
        for (let j = 0; j < this.gearPos.length; j++) if (j !== i && dist(bc, this.gearPos[j]) < this.gearR[j] + this.bodyR) return t;
        if (arcDist(ang, UP) > this.walkArc) return t;
        ang += w * 0.02; t += 0.02;
      }
      return t;
    }
    safeAngle(i) {
      let best = UP, bestT = -1;
      for (let k = 0; k < 13; k++) {
        const a = UP + lerp(-0.85, 0.85, k / 12) * this.walkArc;
        const bc = add(this.gearPos[i], mul(V(Math.cos(a), Math.sin(a)), this.gearR[i] + this.bodyR));
        let clear = true;
        for (let j = 0; j < this.gearPos.length; j++) if (j !== i && dist(bc, this.gearPos[j]) < this.gearR[j] + this.bodyR) clear = false;
        if (!clear) continue;
        const t = this.timeToDanger(i, a); if (t > bestT) { bestT = t; best = a; }
      }
      return best;
    }
    node() { return this.onGear >= 0 ? this.onGear : this.onLedge >= 0 ? this.gearPos.length + this.onLedge : -1; }
    placeOnLedge(k, x) { const L = this.ledges[k]; this.onGear = -1; this.onLedge = k; this.lastSafe = this.gearPos.length + k; this.vel = V(0, 0); this.airCarry = 0; this.pos = V(clamp(x, L.x, L.x + L.w), L.y); }
    stepLedge(dt, runDir) {
      const L = this.ledges[this.onLedge]; let nx = this.pos.x + runDir * this.runSpeed * dt;
      const bc = V(nx, L.y - this.bodyR);
      for (let i = 0; i < this.gearPos.length; i++)
        if (dist(bc, this.gearPos[i]) < this.gearR[i] + this.bodyR && Math.abs(bc.x - this.gearPos[i].x) < Math.abs(this.pos.x - this.gearPos[i].x)) nx = this.pos.x;
      this.pos = V(nx, L.y);
      if (this.buffered > 0) { this.jumpLedge(runDir); return; }
      if (this.pos.x < L.x || this.pos.x > L.x + L.w) { this.onLedge = -1; this.vel = V(runDir * this.runSpeed, 0); this.airCarry = 0; this.coyote = this.coyoteTime; }
    }
    jumpLedge(runDir) { this.vel = V(runDir * this.runSpeed, -this.jumpSpeed); this.airCarry = 0; this.onLedge = -1; this.buffered = 0; this.coyote = 0; }
  }
  const api = { Mechanic, layOut, arcDist, wrapf, PITCH };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MSM = api;
})(typeof window !== 'undefined' ? window : globalThis);
