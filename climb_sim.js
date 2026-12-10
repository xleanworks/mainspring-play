// s139: Canvas-port spike, step 4. Ports core/climb_rust.gd (rust beetles: ride, rust fill,
// stomp, fling at fling_rpm, chewers biting teeth with the stagger gap, jam), core/climb_stomper.gd,
// Level.overlaps / hour_state, and climb.gd's lockstep hour loop and re-mesh tap.
// Browser script (window.MSC) or node module.
(function (root) {
  const TAU = Math.PI * 2;
  const MSM = (typeof module !== 'undefined' && module.exports) ? require('./mechanic.js') : root.MSM;
  const MSP = (typeof module !== 'undefined' && module.exports) ? require('./pend.js') : root.MSP;
  const MRT = (typeof module !== 'undefined' && module.exports) ? require('./ratchet.js') : root.MRT;
  const fromAngle = (a) => ({ x: Math.cos(a), y: Math.sin(a) });
  const fposmod = (v, m) => ((v % m) + m) % m;
  class ClimbRust {
    constructor() { this.beetles = []; this.flingRpm = 9; this.stompReach = 13; this.bounce = 0.75; this.seizedBy = -1;
      this.stomps = 0; this.flings = 0; this.bites = 0; this.jammedBy = -1; this.minBiteGap = 0.35; this.t = 0; this.lastBiteT = -1e9; this.biteTimes = [];
      this.respawnS = 0; this.respawns = 0; this.chewerQueue = []; this.waveEscalate = false;
      // s192: the rust clock comes back (hour nine): a plain rust beetle respawns on its own
      // gear and angle after rustRespawnS (0 = off, hours one to eight untouched)
      this.rustRespawnS = 0; this.rustRespawns = 0; // s190b: each queue wrap cuts the wave interval by 0.75, floor 8 s
      // s176: hour seven. A chewer flung off a fast wheel lands on a mesh neighbor and
      // starts eating IT: your own anti-beetle tool becomes the contagion's vector.
      this.transplant = false; this.transplants = 0; this.tapReach = 26; this.respawnToRust = false; this.reverseTransplant = false; this.transplantKeepsChew = false;  // s1007/s1009  // s207: hour eleven - what crawls back after the toll can't chew
      // s173: the contagion (hour six on). State built by enableSpread, mirrors core/climb_rust.gd.
      this.spreadRpm = 0; this.spreadTime = 0; this.spreadEat = 0;
      this.fastT = []; this.infect = []; this.conta = []; this.eatAcc = []; this.spreadMin = [];
      this.spreadDirty = false; this.infected = 0; }
    add(gear, a, rustTime, crawl = 0, chew = 0) { this.beetles.push({ gear, a, spawnA: a, crawl, rustTime, rust: 0, state: 'alive', pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 }, goneT: 0, warn: false, chew, chewT: 0, bites: 0 }); return this.beetles.length - 1; }
    knock(k, m, push) { const b = this.beetles[k]; if (b.state !== 'alive') return; b.state = 'flung'; this.flings++; b.vel = { x: -push.x * 220, y: -push.y * 220 - 120 }; }
    biteDue(b) { return b.chew <= 0 ? Infinity : Math.max(b.chew - b.chewT, 0); }
    seized() { return this.seizedBy >= 0; }
    jammed() { return this.jammedBy >= 0; }
    aliveCount() { return this.beetles.filter((b) => b.state === 'alive').length; }
    rimPos(m, b) { const u = fromAngle(b.a), r = m.gearR[b.gear] + 5; return { x: m.gearPos[b.gear].x + u.x * r, y: m.gearPos[b.gear].y + u.y * r }; }
    // s186c: where the next chewer respawn will land (queue pairs carry their own angle);
    // returns {left, x, y} for the dead chew beetle closest to coming back, or null.
    // s190b: effective wave interval, each full pass of the queue escalates (mul 0.75, floor 8 s)
    waveRespawnS() {
      if (!this.waveEscalate || this.chewerQueue.length === 0) return this.respawnS;
      const wrap = Math.floor(this.respawns / this.chewerQueue.length);
      return Math.max(8, this.respawnS * Math.pow(0.75, wrap));
    }
    pendingSpawn(m) {
      const wrS = this.waveRespawnS();
      let best = null, deadCount = 0;
      for (const b of this.beetles) {
        if (b.state === 'alive' || b.chew <= 0 || this.respawnS <= 0 || this.seizedBy >= 0 || this.jammedBy >= 0) continue;
        deadCount++;
        const left = Math.max(0, wrS - b.goneT);
        if (!best || left < best.left) best = { left, b };
      }
      if (!best) return null;
      const q = this.chewerQueue.length > 0 ? this.chewerQueue[this.respawns % this.chewerQueue.length] : null;
      const pb = { gear: Array.isArray(q) ? q[0] : best.b.gear, a: (Array.isArray(q) && q.length > 1) ? q[1] : best.b.spawnA, pos: { x: 0, y: 0 } };
      const p = this.rimPos(m, pb);
      // s238: the wave lands whole (s217) - forecast the chewers landing on this tick and every gear
      // they hit, so the drum's forecast read sees the whole front, not the closest single landing
      const companions = (!this.respawnToRust && this.waveSize > 1) ? Math.min(this.waveSize - 1, deadCount - 1) : 0;
      const gears = [pb.gear];
      for (let w = 1; w <= companions; w++) {
        const qw = this.chewerQueue.length > 0 ? this.chewerQueue[(this.respawns + w) % this.chewerQueue.length] : null;
        gears.push(qw == null ? best.b.gear : (Array.isArray(qw) ? qw[0] : qw));
      }
      return { left: best.left, x: p.x, y: p.y, gear: pb.gear, wave: 1 + companions, gears };  // s214: the landing gear, the drum's forecast read
    }
    place(m) { for (const b of this.beetles) if (b.state === 'alive') b.pos = this.rimPos(m, b); }
    step(dt, m, phase) {
      this.t += dt;
      const wrS = this.waveRespawnS(); // s190b
      for (let k = 0; k < this.beetles.length; k++) {
        const b = this.beetles[k];
        if (b.state !== 'alive') {
          b.goneT += dt;
          // s186c: the respawn warning — warn=true for the last 2 s before it lands back
          if (b.chew > 0 && this.respawnS > 0 && this.seizedBy < 0 && this.jammedBy < 0 && !b.warn && b.goneT >= wrS - 2) b.warn = true;
          // s165: chewer respawn, mirrors core/climb_rust.gd (spawn angle, guards on seize/jam, queue)
          if (b.chew > 0 && this.respawnS > 0 && this.seizedBy < 0 && this.jammedBy < 0 && b.goneT >= wrS) {
            b.state = 'alive'; b.rust = 0; b.a = b.spawnA; b.pos = this.rimPos(m, b);
            b.vel = { x: 0, y: 0 }; b.chewT = 0; b.goneT = 0; b.warn = false; this.respawns++;
            if (this.respawnToRust) b.chew = 0;  // s207: the toll breaks its jaw - the respawn rusts, never chews
            if (this.chewerQueue.length > 0) { const q = this.chewerQueue[(this.respawns - 1) % this.chewerQueue.length];
              // s186: an entry may be [gear, angle] to land the wave where the player can see it
              if (Array.isArray(q)) { if (q[0] >= 0 && q[0] < m.train.teeth.length) { b.gear = q[0];
                if (q.length > 1) { b.a = q[1]; b.spawnA = q[1]; b.pos = this.rimPos(m, b); } } }
              else if (q >= 0 && q < m.train.teeth.length) b.gear = q; }
            // s217: the wave lands whole: the next waveSize-1 dead chewers come back at the
            // same tick on the queue's next entries, so two fronts can demand cover at once
            for (let w = 1; w < this.waveSize && this.seizedBy < 0 && this.jammedBy < 0; w++) {
              const o = this.beetles.find((x) => x.state !== 'alive' && x.chew > 0);
              if (!o) break;
              o.state = 'alive'; o.rust = 0; o.a = o.spawnA; o.vel = { x: 0, y: 0 };
              o.chewT = 0; o.goneT = 0; o.warn = false; this.respawns++;
              if (this.respawnToRust) o.chew = 0;
              if (this.chewerQueue.length > 0) { const q2 = this.chewerQueue[(this.respawns - 1) % this.chewerQueue.length];
                if (Array.isArray(q2)) { if (q2[0] >= 0 && q2[0] < m.train.teeth.length) { o.gear = q2[0];
                  if (q2.length > 1) { o.a = q2[1]; o.spawnA = q2[1]; } } }
                else if (q2 >= 0 && q2 < m.train.teeth.length) o.gear = q2; }
              o.pos = this.rimPos(m, o);
            }
          }
          // s192: plain rust beetle respawn: own gear, own angle, ring reset, same seize/jam guards
          if (b.chew <= 0 && this.rustRespawnS > 0 && this.seizedBy < 0 && this.jammedBy < 0 && b.goneT >= this.rustRespawnS) {
            b.state = 'alive'; b.rust = 0; b.a = b.spawnA; b.pos = this.rimPos(m, b);
            b.vel = { x: 0, y: 0 }; b.goneT = 0; b.warn = false; b.transplanted = false; this.rustRespawns++;  // s1010
          }
          if (b.state === 'flung') { b.vel.y += 900 * dt; b.pos = { x: b.pos.x + b.vel.x * dt, y: b.pos.y + b.vel.y * dt }; }
          continue;
        }
        const rpm = m.train.rpm(b.gear);
        b.a = fposmod(b.a + m.omega(b.gear) * dt + b.crawl * dt, TAU);
        b.pos = this.rimPos(m, b);
        if (Math.abs(rpm) >= this.flingRpm) {
          // s176: a thrown chewer keeps working, on the wheel next door
          if (this.transplant && b.chew > 0) {
            const t = this.transplantTarget(m.train, b.gear);
            if (t >= 0) { b.gear = t; b.spawnA = b.a; b.rust = 0; b.chewT = 0; if (!this.transplantKeepsChew) b.chew = 0; b.goneT = 0; b.warn = false; b.transplanted = true; this.transplants++; continue; }  // s1010: mark the survivor so the pilot can hunt it
          }
          b.state = 'flung'; this.flings++; const o = fromAngle(b.a), sv = m.surfaceVelocity(b.gear, b.a);
          b.vel = { x: sv.x * 1.4 + o.x * 160, y: sv.y * 1.4 + o.y * 160 }; continue;
        }
        if (this.stompedBy(m, b)) { b.state = 'stomped'; this.stomps++; if(typeof window!=='undefined'){window.__TRIP=window.__TRIP||[];if(window.__TRIP.length<600)window.__TRIP.push(['st',+this.t.toFixed(2),b.gear]);} m.vel = { x: m.vel.x, y: -m.jumpSpeed * this.bounce }; continue; }
        if (b.chew > 0 && this.jammedBy < 0 && !(phase && phase.ghost && phase.gear === b.gear)) {  // s1386: a chewer on the ghost cog has nothing to bite
          b.chewT += dt;
          while (b.chewT >= b.chew && this.jammedBy < 0 && this.t - this.lastBiteT >= this.minBiteGap) {
            b.chewT -= b.chew; m.train.setTeeth(b.gear, m.train.teeth[b.gear] - 1); b.bites++; this.bites++;  // s1263: the engine keeps beetle bites even above the grip line (the slide is the cost); the s1156 bite-revert was a JS-only divergence
            this.lastBiteT = this.t; this.biteTimes.push(this.t); if (m.train.isJammed(b.gear)) this.jammedBy = k;
            if (this.chewEscalate < 1) b.chew = Math.max(0.4, b.chew * this.chewEscalate);  // s217
          }
        }
        b.rust = Math.min(1, b.rust + dt / b.rustTime);
        if (b.rust >= 1 && this.seizedBy < 0) this.seizedBy = k;
      }
      this.spreadStep(dt, m);
    }
    // s173: build per-wheel spread state from the hour's built teeth (the train's own jam threshold is the shed floor).
    // s176: the first healthy wheel a thrown chewer can land on (mesh order: parent, then
    // children by index). -1 when every neighbor is jammed or there are none.
    transplantTarget(g, i) {
      const out = []; if (g.parent[i] >= 0) out.push(g.parent[i]);
      for (let j = 0; j < g.teeth.length; j++) if (g.parent[j] === i) out.push(j);
      if (this.reverseTransplant) out.reverse();  // s1007: the reversed train walks the chain backwards
      for (const n of out) if (!g.isJammed(n)) return n;
      return -1;
    }
    enableSpread(rpm, timeS, eat, builtTeeth) {
      this.spreadRpm = rpm; this.spreadTime = Math.max(0.01, timeS); this.spreadEat = eat;
      const n = builtTeeth.length;
      this.fastT = new Array(n).fill(0); this.infect = new Array(n).fill(false);
      this.conta = new Array(n).fill(0); this.eatAcc = new Array(n).fill(0);
      this.spreadMin = builtTeeth.map((t) => Math.max(4, Math.trunc(t * 0.5)));
    }
    reset() {
      if (this.spreadRpm > 0) { this.fastT.fill(0); this.infect.fill(false); this.conta.fill(0); this.eatAcc.fill(0); this.spreadDirty = false; this.infected = 0; }
      this.seizedBy = -1; this.stomps = 0; this.flings = 0; this.bites = 0; this.transplants = 0; this.jammedBy = -1; this.t = 0; this.lastBiteT = -1e9;
    }
    // s173: the contagion tick, run AFTER the beetles so a wheel's rpm is read post-chew.
    // Order inside the tick (parity-critical): 1) fast-hold, 2) infect on hold,
    // 3) breath across mesh edges, 4) shedding.
    spreadStep(dt, m) {
      if (this.spreadRpm <= 0) return;
      const g = m.train, n = g.teeth.length;
      const neighbors = (i) => { const out = []; if (g.parent[i] >= 0) out.push(g.parent[i]);
        for (let j = 0; j < n; j++) if (g.parent[j] === i) out.push(j); return out; };
      for (let i = 0; i < n; i++) {
        if (Math.abs(g.rpm(i)) >= this.spreadRpm) this.fastT[i] += dt; else this.fastT[i] = 0;
        if (!this.infect[i] && this.fastT[i] >= this.spreadTime) { this.infect[i] = true; this.infected++; }
      }
      for (let i = 0; i < n; i++) {
        if (!this.infect[i]) continue;
        for (const j of neighbors(i)) {
          if (!this.infect[j]) { this.conta[j] += dt / this.spreadTime;
            if (this.conta[j] >= 1) { this.infect[j] = true; this.infected++; } }
        }
      }
      for (let i = 0; i < n; i++) {
        if (!this.infect[i] || this.spreadEat <= 0) continue;
        this.eatAcc[i] += this.spreadEat * dt;
        while (this.eatAcc[i] >= 1 && g.teeth[i] > this.spreadMin[i]) { g.setTeeth(i, g.teeth[i] - 1);let sg = false; if (this.mechGripRpm > 0) { for (let gk = 0; gk < g.teeth.length; gk++) { if (Math.abs(g.rpm(gk)) >= this.mechGripRpm) { sg = true; break; } } }if (sg) { g.setTeeth(i, g.teeth[i] + 1); break; }this.eatAcc[i] -= 1; this.spreadDirty = true; }
      }
    }
    // s180: tap-stomp, mirrors core/climb_rust.gd: a tap within tapReach of a live
    // beetle, while riding its gear, clears it where it stands (no bounce).
    tapStomp(m, p) {
      for (let k = 0; k < this.beetles.length; k++) { const b = this.beetles[k];
        if (this.mechGripRpm > 0 && m.onGear >= 0 && Math.abs(m.train.rpmView(m.onGear)) >= this.mechGripRpm) return false;  // s218: no grip, no tap; s1358: taps work during the lock
        if (b.state !== 'alive' || m.onGear !== b.gear) continue;
        if (Math.hypot(p.x - b.pos.x, p.y - b.pos.y) > this.tapReach) continue;
        b.state = 'stomped'; this.stomps++; if(typeof window!=='undefined'){window.__TRIP=window.__TRIP||[];if(window.__TRIP.length<600)window.__TRIP.push(['ts',+this.t.toFixed(2),b.gear]);} return true; }
      return false;
    }
    stompedBy(m, b) {
      if (m.fell || m.crushed || m.onGear >= 0 || m.onLedge >= 0) return false;
      if (m.vel.y <= 0) return false;
      const f = m.pos, c = m.gearPos[b.gear];
      if (Math.hypot(f.x - b.pos.x, f.y - b.pos.y) > this.stompReach) return false;
      return Math.hypot(f.x - c.x, f.y - c.y) >= Math.hypot(b.pos.x - c.x, b.pos.y - c.y) - 4;
    }
  }
  class Stomper {
    constructor(d, t, a, minRpm = 0) { this.drive = d; this.target = t; this.hitAngle = a; this.minRpm = minRpm; this.turnsPerShot = 0.5; this.reach = 0.55; this.progress = 0; this.shots = 0; this.hits = 0; this.sinceShot = 99; }
    step(dt, m, rust) {
      this.sinceShot += dt; if (Math.abs(m.train.rpmView(this.drive)) < this.minRpm) return 0; this.progress += Math.abs(m.train.rpmView(this.drive)) / 60 * dt / this.turnsPerShot; let fired = 0;  // s1358: the drive pauses in the lock
      while (this.progress >= 1) {
        let targetK = -1;
        for (let k = 0; k < rust.beetles.length; k++) { const b = rust.beetles[k];
          if (b.state === 'alive' && b.gear === this.target && MSM.arcDist(b.a, this.hitAngle) <= this.reach) { targetK = k; break; } }
        if (targetK < 0) { this.progress = 1; return fired; }
        this.progress -= 1; fired++; this.shots++; this.sinceShot = 0;
        const u = fromAngle(this.hitAngle); rust.knock(targetK, m, { x: -u.x, y: -u.y }); this.hits++;
      }
      return fired;
    }
  }
  function overlaps(m, g) {
    const bad = [];
    for (let i = 0; i < m.gearPos.length; i++) {
      for (let j = i + 1; j < m.gearPos.length; j++) {
        if (g.parent[j] === i || g.parent[i] === j) continue;
        if (Math.hypot(m.gearPos[i].x - m.gearPos[j].x, m.gearPos[i].y - m.gearPos[j].y) < m.gearR[i] + m.gearR[j] + 6) bad.push([i, j]);
      }
      for (let k = 0; k < m.ledges.length; k++) { const L = m.ledges[k], p = m.gearPos[i];
        const cx = Math.min(Math.max(p.x, L.x), L.x + L.w), cy = Math.min(Math.max(p.y, L.y), L.y + L.h);
        if (Math.hypot(cx - p.x, cy - p.y) < m.gearR[i] + 4) bad.push([i, 'L' + k]); }
    }
    return bad;
  }
  const hourState = (t, seconds, wound) => (t < seconds ? 'running' : wound ? 'won' : 'lost');
  // s188: hour-eight lap, mirrors core/level.gd advance_lap/lap_tick. Both hands advance
  // clockwise at their wheel's absolute speed; the minute hand laps by gaining one full
  // turn. Absent hands (-1) leave gain untouched, so hours one to seven never lap.
  const advanceLap = (gain, dt, g, m, h) => (m < 0 || h < 0 ? gain : gain + Math.max(0.0, (Math.abs(g.rpm(m)) - Math.abs(g.rpm(h))) * dt / 60.0));
  const lapTick = (gain, laps, t, seconds, wound) => {
    if (gain >= laps + 1.0) return wound ? { state: 'won', laps } : { state: 'running', laps: laps + 1 };
    if (t >= seconds) return { state: 'lost', laps };
    return { state: 'running', laps };
  };
  // s162 port of Level.governor_rate: band 0 = no governor (hours one to four)
  // s693: the overwound-spring multiplier, the mirror of Level.ramp_mult (core/level.gd:152).
  const rampMult = (c, k) => 1.0 + Math.max(0.0, k) * Math.max(0.0, c);
  const governorRate = (h, r) => {
    if (!h.band_lo || h.band_lo <= 0 || r < 0) return r;
    if (r < h.band_lo) return r * (h.out_slow_mult != null ? h.out_slow_mult : 0.5);
    if (r > h.band_hi) return r * (h.out_fast_mult != null ? h.out_fast_mult : 1.0);
    return r;
  };
  // One hour of play: the same lockstep order as climb.gd _drive_step / _tower_step / _hour_check.
  class Hour {
    constructor(lv, h) {
      this.lv = lv; this.h = h; this.train = lv.makeTrain(); this.mech = new MSM.Mechanic(this.train);
      const m = this.mech; m.ledges = h.ledges.map(([x, y, w, hh]) => ({ x, y, w, h: hh })); m.jumpSpeed = h.jump_speed; m.killY = h.kill_y;
      m.autoRespawn = true; m.respawnDelay = 0.8;
      this.mechGripRpm = h.mech_grip_rpm || 0; m.gripRpm = this.mechGripRpm;  // s229: the mechanic reads the line too
      this.relayout();
      if (h.start_ledge >= 0) { const L = m.ledges[h.start_ledge]; m.placeOnLedge(h.start_ledge, L.x + L.w / 2 + (h.start_offset || 0)); } else m.placeOn(0);
      // s173: Level.make_rust's wiring order: respawn, queue, spread, then the beetles.
      this.rust = new ClimbRust();
      if (h.chewer_respawn_s) this.rust.respawnS = h.chewer_respawn_s;
      this.rust.waveSize = h.wave_size || 1;  // s217: chewers landing together - a wave of 2 is two fronts at once
      this.rust.chewEscalate = h.chew_escalate || 1;  // s217: latency punishment - an un-stomped chewer eats faster the longer it works
      if (h.rust_respawn_s) this.rust.rustRespawnS = h.rust_respawn_s;
      if (h.chewer_queue) this.rust.chewerQueue = h.chewer_queue;
      if (h.wave_escalate) this.rust.waveEscalate = true;
      if (h.respawn_to_rust) this.rust.respawnToRust = true;
      if (h.fling_transplant) this.rust.transplant = true;
      if (h.reverse_transplant) this.rust.reverseTransplant = true;
      if (h.transplant_keeps_chew) this.rust.transplantKeepsChew = true;
      if (h.spread_rpm) this.rust.enableSpread(h.spread_rpm, h.spread_time, h.spread_eat, lv.teeth);
      for (const b of h.beetles) this.rust.add(b[0], b[1], b[2], b[3] || 0, b[4] || 0);
      this.rust.place(m);
      this.stompers = h.stompers.map((s) => new Stomper(s[0], s[1], s[2], s[3] || 0));
      if (h.escap_period_s) this.escap = { p: h.escap_period_s, lock: h.escap_lock_s || 1.2, cue: h.escap_cue_s || 0.6, ph: 0 };  // s1358: the locked escapement, solo fields (h14 sketch, PLAN.md)
      this.pend = MSP.pendCfg(h); this.pendPh = 0; this.pendState = null; this.pendKills = 0; this.pendShoves = 0;  // s1477: hour seventeen's great pendulum, wired into the sim (PLAN.md h17)
      this.rat = MRT.ratchetCfg(h); this.ratPool = h.ratchet_grip_pool || 100; this.ratGrip = this.ratPool; this.ratAgainst = 0; this.ratSlips = 0; this.ratState = null;  // s1486: hour eighteen's ratchet, wired into the sim (PLAN.md h18)
      if (this.rat) m.rat = this.rat;  // s1490: the pilot reads the ratchet off the mech (bot.js policy hook)
      m.mustClear = !!h.must_clear;  // s1531: h19's flag opens the pilot's must-clear hunt
      m.restAfterWind = !!h.count_target;  // s1531: count hours tell the pilot to rest off the gears after the wind
      if (h.wind_decay_s) this.windDecay = h.wind_decay_s;  // s195: hour ten's falling weight
      if (h.early_strike_s) { this.earlyStrike = h.early_strike_s; this.cockS = h.hammer_cock_s || 0; this.cocked = true; this.cockT = 0; this.shocks = 0; }  // s202: hour eleven's early-strike verb, THE RACK
      if (h.barrel_slots) {  // s215: hour twelve's chime drum, THE CARILLON
        this.slots = new Array(h.barrel_slots).fill(null); this.barrelGear = (h.barrel_gear != null) ? h.barrel_gear : -1;
        this.pinWriteS = h.pin_write_s || 2.0; this.writeT = 0; this.writeReq = null; this.written = 0; this.firedLog = []; this.writeAborts = { fell: 0, crushed: 0, left: 0 }; }
        this.rainActive = false; this.rainPending = false; this.rainMarked = false; this.rainRetake = -1; this.rainAfterS = 8.0; this.slips = 0; this.retakes = 0; if (h.storm === 'rain') { this.rainActive = true; this.rainPending = true; }  // s889: storm nights v1, RAIN (mirror of core/drum.gd)
      this.rate = 1; this.clock = 0; this.wound = false; this.seenBites = 0; this.result = 'running'; this.t = 0; this.lapGain = 0; this.lapLaps = 0; this.wind = 0;
      this.count = 0; this.loadT = 0; this.loadBeats = 0; if (h.count_target) { this.countTarget = h.count_target; this.loadBeats = h.load_beats_s || 6; }  // s1530: hour nineteen's counterpoise
      this.phase = this.phaseState(0);  // s1386: the slipping cog (hour sixteen solo)
    }
    relayout() { const lay = MSM.layOut(this.lv, this.train), m = this.mech; m.gearPos = lay.pos; m.gearR = lay.r; if (m.onGear >= 0) m.pos = m.rim(m.onGear, m.theta); }
    phaseState(clock) {  // s1386: the cycle runs on CLOCK time, not wall time, so the speed levers shrink the safe windows
      const pg = this.h.phase_gear;
      if (pg == null) return null;
      const per = this.h.phase_period_s || 6.0, duty = this.h.phase_duty || 0.6, warnS = this.h.phase_warn_s || 0.8;
      const cyc = ((clock % per) + per) % per, solidLen = duty * per;
      const ghost = cyc >= solidLen;
      return { gear: pg, ghost, warn: !ghost && (solidLen - cyc) <= warnS, cyc: +cyc.toFixed(3), solidLen: +solidLen.toFixed(3) };
    }
    tapCurrent() {
      const m = this.mech, g = this.train, lv = this.lv, i = m.onGear, opts = this.h.options;
      if (i < 0 || g.parent[i] < 0) return -1;
      if (lv.isRiveted && lv.isRiveted(i)) return g.teeth[i]; // s175: the riveted flywheel never re-meshes
      const k = opts.indexOf(g.teeth[i]), old = g.teeth[i], cand = [];
      if (k < 0) { cand.push(lv.teeth[i]); for (const o of opts) if (o !== lv.teeth[i]) cand.push(o); }
      else for (let s = 1; s < opts.length; s++) cand.push(opts[(k + s) % opts.length]);
      const rpmPre = Math.abs(g.rpm(i));  // s1052: captured pre-tap for the predictive tap guard
      // s1472: RELATIVE overlap guard. h15's baseline layout already violates the
      // clearance test (g0 vs ledge 0 by ~2px of margin), so an absolute
      // "overlaps() must be empty" guard refused EVERY remesh on EVERY gear, dead
      // level. Refuse only a candidate that introduces an overlap the baseline
      // does not already have; the pre-existing pair is not the tapper's fault.
      const bad0 = overlaps(m, g);
      const has = (arr, pair) => arr.some(q => q[0] === pair[0] && String(q[1]) === String(pair[1]));
      for (const c of cand) { g.setTeeth(i, c); this.relayout(); if (overlaps(m, g).every(pr => has(bad0, pr))) break; g.setTeeth(i, old); this.relayout(); }
      // s1263: the s1052 predictive tap guard removed - the engine's remesh tap (dump_bot.gd
      // tap_current, and the game's own) has NO grip refusal; the tap lands and the grip
      // throws the tapper in the mechanic step. The s218 "no grip, no tap" refusal lives on
      // the STOMP (tap_stomp, rpm checked pre-stomp), not on re-mesh.
      this.rate = lv.clockRate(g); return g.teeth[i];
    }
    // s202: THE RACK. Pull the striking train's rope: the hammer falls now and the toll shock
    // dislodges every live chewer (the stomp path minus the bounce, stomps untouched; they
    // respawn on the existing chewer_respawn_s clock). The cost is the hour itself: the strike
    // countdown restarts SHORT (hour_seconds - early_strike_s), and the rope re-cocks only
    // after hammer_cock_s of clock time. Refused when the verb is off, the hour is over, or
    // the hammer is still rising.
    pullRope() {
      if (!this.earlyStrike) return 'off';
      if (this.result !== 'running') return 'done';
      if (!this.cocked) return 'uncocked';
      this.cocked = false; this.cockT = 0; this.shocks++;
      for (const b of this.rust.beetles) if (b.chew > 0 && b.state === 'alive') b.state = 'stomped';
      this.clock = Math.max(0, this.h.hour_seconds - this.earlyStrike);
      this.wound = true;  // s203: the pull IS the winding ritual - the hammer, once fired, primes the hour (the s203 probe found hour eleven unwinnable without it)
      return 'fired';
    }
    // s215: THE CARILLON. Request a pin: needs a free slot and full commitment at the barrel
    // station; the write completes after pin_write_s of standing there (leaving aborts it).
    requestWrite(beat, act) {
      if (!this.slots) return 'off';
      if (this.result !== 'running') return 'done';
      if (this.slots.findIndex((x) => x === null) < 0) return 'full';
      if (this.mech.onGear !== this.barrelGear) return 'not-at-barrel';
      if (this.rainActive && this.rainRetake > 0) { const free = this.slots.findIndex((x) => x === null); this.slots[free] = { beat, act, fired: false }; this.written++; this.retakes++; this.rainRetake = -1; return 'written'; }  // s889: RAIN re-take commits instantly
      this.writeReq = { beat, act, gear: this.barrelGear }; this.leaveT = 0;
      this.rainMarked = this.rainActive && this.rainPending && beat >= this.rainAfterS;
      return 'writing';
    }
    // s889: true while a doomed (slip-marked) write is inside its last 2 s: the drip-arc window.
    slipRead() { return this.rainActive && this.rainMarked && this.writeReq != null && this.writeT >= Math.max(0, this.pinWriteS - 2.0); }
    // s215: fire each due pin once, then the slot is SPENT. Stomp pulse: the live chewers on
    // the pinned gear drop (stomp path). Re-mesh: +4 teeth, capped at the built count.
    fireSlots() {
      if (!this.slots) return;
      for (let i = 0; i < this.slots.length; i++) {
        const p = this.slots[i];
        if (!p || p.fired || this.clock < p.beat) continue;
        this.slots[i] = null;
        if (p.act.kind === 'stomp') { for (const b of this.rust.beetles) if (b.state === 'alive' && b.gear === p.act.gear) { b.state = 'stomped'; this.rust.stomps++; } }  // s1129: a drum stomp drops every beetle standing on the pinned gear, chewing or not (five pins on gear1 killed nothing while it rested between bites)
        else { const built = this.lv.teeth[p.act.gear], nt = Math.min(built, this.train.teeth[p.act.gear] + 4);if (nt !== this.train.teeth[p.act.gear]) {this.train.setTeeth(p.act.gear, nt); this.relayout();}this.rate = this.lv.clockRate(this.train); }  // s1211: drum pin fires are engine-true now (core/drum.gd:143 has no grip revert); the s1157 fire-time guard was an over-port of the s1052 tap-level refusal, which stays
        this.firedLog.push({ clock: +this.clock.toFixed(2), kind: p.act.kind, gear: p.act.gear });
      }
    }
    step(dt, runDir) {
      // s693: hour thirteen's overwound spring, the exact mirror of scenes/climb.gd:1431:
      // clock += dt * governor * ramp_mult(clock, clock_ramp); 1 + max(0,k) * max(0,c), so
      // hours one to twelve (clock_ramp 0) stay byte-identical.
      const m = this.mech, g = this.train, lv = this.lv;
      // s1358: the locked escapement solo (h14 sketch). Each period the train locks for
      // lock seconds: gears stop (rpmView reads 0, so the mechanic can run and land on
      // fast wheels), rust and stompers pause, and the strike countdown keeps running.
      // A cue window telegraphs the lock just before it (escapCue, for the renderer).
      const esc = this.escap;
      let frozen = false, cue = false;
      if (esc) { esc.ph += dt; if (esc.ph >= esc.p) esc.ph -= esc.p; const lockStart = esc.p - esc.lock; frozen = esc.ph >= lockStart; cue = esc.ph >= lockStart - esc.cue && esc.ph < lockStart; }
      g.escapFrozen = frozen; g.escapPhase = esc ? esc.ph : -1; this.escapFrozen = frozen; this.escapCue = cue; if (esc && g.escap !== esc) g.escap = esc;  // s1359: the train carries the escap clock so trial replays can advance an honest copy
      m.step(dt, runDir, !!this.writeReq || (runDir === 0 && m.onGear === this.barrelGear)); if (!frozen) this.rust.step(dt, m, this.phase);  // s1358: chew pauses in the lock; s1386: and on the ghost cog
      // s218/s229: the grip line flings the mechanic off the wheel (rim speed + outward
      // push), never a silent fell: the old fell here froze the body at its respawn point
      // (last_safe, the same fast wheel) with deaths at 0. A real fall still counts via _die.
      if (this.rat && m.onGear === this.rat.gear && !m.fell && !m.crushed && m.respawnWait <= 0 && !frozen) {  // s1486: the ratchet - riding WITH the spin is the free ride (theta already follows the gear); WALKING against it drains grip over the ramp, and an empty pool slips you off (the s218 fling, a real fall)
        const om = m.omega(this.rat.gear), r = m.gearR[this.rat.gear];
        const against = Math.max(0, -Math.sign(om || 1) * (runDir * m.runSpeed / r)) * r;  // px/s fought against the belt: 0 riding or still, runSpeed walking into it
        if (against > 0.5) { this.ratAgainst += dt; this.ratGrip -= MRT.gripDrag(this.rat, this.ratAgainst) * dt;
          if (this.ratGrip <= 0) { const svx = m.surfaceVelocity(this.rat.gear, m.theta); m.vel = { x: svx.x + Math.cos(m.theta) * 90, y: svx.y + Math.sin(m.theta) * 90 }; m.airCarry = svx.x; m.onGear = -1; m.coyote = m.coyoteTime; this.ratSlips++; this.ratAgainst = 0; this.ratGrip = this.ratPool; this.ratState = null; }
          else this.ratState = { against: +against.toFixed(1), grip: +this.ratGrip.toFixed(1), frac: +(this.ratGrip / this.ratPool).toFixed(3) };
        } else { this.ratAgainst = 0; this.ratGrip = Math.min(this.ratPool, this.ratGrip + dt * this.ratPool / 10); this.ratState = { against: 0, grip: +this.ratGrip.toFixed(1), frac: +(this.ratGrip / this.ratPool).toFixed(3) }; }
      } else if (this.rat && !frozen) { this.ratAgainst = 0; this.ratGrip = Math.min(this.ratPool, this.ratGrip + dt * this.ratPool / 10); this.ratState = null; }
      if (this.rat) { m.ratFrac = this.ratState ? this.ratState.frac : this.ratGrip / this.ratPool; m.ratAgainst = this.ratAgainst; }  // s1490: live grip frac + drain flag for the pilot
      if (this.mechGripRpm > 0 && m.onGear >= 0 && !m.fell && !this.writeReq && Math.abs(m.train.rpmView(m.onGear)) >= this.mechGripRpm) {  // s1358: rpmView - no fling in the lock
        const sv = m.surfaceVelocity(m.onGear, m.theta);
        m.vel = { x: sv.x + Math.cos(m.theta) * 90, y: sv.y + Math.sin(m.theta) * 90 };
        m.airCarry = sv.x; m.onGear = -1; m.coyote = m.coyoteTime;
      }
      if (this.phase && this.phase.ghost && m.onGear >= 0 && m.onGear === this.h.phase_gear && !m.fell && !m.crushed) { m.onGear = -1; m.coyote = 0; }  // s1386: the cog is gone underfoot: fall through, no coyote re-land
      if (this.rust.spreadDirty) { this.rust.spreadDirty = false; this.relayout(); this.rate = lv.clockRate(g); }
      if (this.rust.bites !== this.seenBites) { this.seenBites = this.rust.bites; this.relayout(); this.rate = lv.clockRate(g); }
      if (this.rainActive && this.rainRetake > 0) { this.rainRetake -= dt; if (this.rainRetake <= 0) this.rainRetake = -1; }  // s889: the retake window ticks down even with no write in flight
      if (this.writeReq) {  // s215 + s1108: the pin-write commitment - stand on the gear the write was REQUESTED on (not a re-selected barrel), or it aborts
        window.__S1109=window.__S1109||[];if(window.__S1109.length<600)window.__S1109.push([+this.t.toFixed(2), m.onGear, +m.pos.x.toFixed(0), +m.pos.y.toFixed(0), +m.vel.x.toFixed(0), +m.vel.y.toFixed(0), m.onGear>=0?+m.theta.toFixed(2):'-']);
        if (m.onGear !== this.writeReq.gear || m.fell || m.crushed || m.pinned > 0.12) { if (m.fell) this.writeAborts.fell++; else if (m.crushed) this.writeAborts.crushed++; else if (m.pinned > 0.12) this.writeAborts.pinned = (this.writeAborts.pinned || 0) + 1; else { this.writeAborts.left++; window.__S1108=window.__S1108||[]; if(window.__S1108.length<40)window.__S1108.push([+this.t.toFixed(2), m.onGear, +m.pos.x.toFixed(0), +m.pos.y.toFixed(0), +this.writeReq.gear, +(m.train.rpm(this.writeReq.gear)||0).toFixed(2), +m.vel.y.toFixed(0), m.fell?1:0]); } this.writeReq = null; this.writeT = 0; this.rainMarked = false; }
        else { this.writeT += dt;
          if (this.writeT >= this.pinWriteS) {
            if (this.rainMarked) { this.rainMarked = false; this.rainPending = false; this.rainRetake = 0.3; this.slips++; this.writeReq = null; this.writeT = 0; }  // s889: the wet slip, the RAIN_RETAKE_S window opens
            else { const free = this.slots.findIndex((x) => x === null); this.slots[free] = { beat: this.writeReq.beat, act: this.writeReq.act, fired: false }; this.written++; this.writeReq = null; this.writeT = 0; } } }
      }
      if (!frozen) for (const s of this.stompers) s.step(dt, m, this.rust);  // s1358: stompers pause in the lock
      if (g.idlerChild >= 0 && !frozen) { const f0 = g.idlerFactor; g.stepIdler(dt); if (g.idlerFactor !== f0) this.rate = lv.clockRate(g); }  // s1358: the idler ramp pauses in the lock
      this.clock = Math.max(0, this.clock + dt * governorRate(this.h, this.rate) * rampMult(this.clock, this.h.clock_ramp || 0)); this.t += dt;
      this.phase = this.phaseState(this.clock);
      if (this.pend && !frozen) {  // s1477: the great pendulum - phase accumulates on CLOCK time, so the speed levers swing it harder (PLAN.md h17: period = base / clock rate)
        const cfg = this.pend, mult = governorRate(this.h, this.rate) * rampMult(this.clock, this.h.clock_ramp || 0);
        this.pendPh += dt * mult;
        const ang = cfg.arcRad * Math.sin(TAU * this.pendPh / cfg.basePeriod);
        const pivot = m.gearPos[cfg.gear] || m.gearPos[0];
        const bob = MSP.bobPos(pivot, ang, cfg);
        const alive = !(m.fell || m.crushed || m.respawnWait > 0);
        if (alive && MSP.bobHits(bob, m.pos, cfg.bobR, 6)) {
          if (cfg.kill) { m.die(true); this.pendKills++; }
          else { const dx = m.pos.x - bob.x, dy = m.pos.y - bob.y, d = Math.hypot(dx, dy) || 1; m.vel = { x: dx / d * 260, y: dy / d * 260 - 60 }; this.pendShoves++; }
        }
        const warn = alive ? MSP.warnLookahead(cfg, this.pendPh, mult, pivot, m.pos, m.vel, this.h.pend_warn_s || 0.9) : false;  // s1482: motion-aware
        this.pendState = { angle: +ang.toFixed(4), pos: bob, warn, period: +(cfg.basePeriod / Math.max(mult, 0.05)).toFixed(3), ahead: MSP.sweepAhead(cfg, this.pendPh, mult, this.h.pend_cue_s || 1.6) };  // s1484: time-to-strike cue rides the state
      }
      if (this.earlyStrike && !this.cocked) { this.cockT += dt * governorRate(this.h, this.rate); if (this.cockT + 1e-9 >= this.cockS) this.cocked = true; }  // s202: the hammer lifts again on clock time
      this.fireSlots();  // s215: the drum plays its due pins
      if (this.rust.seized()) this.result = 'rust';
      else if (this.rust.jammed()) this.result = 'jam';
      else { if (this.windDecay) {
          if (m.onGear === lv.goal) { this.wind = Math.min(1, this.wind + dt / 2.0); this.wound = true; }  // s195: the probe's strict fill, 2 s to full
          else { this.wind = Math.max(0, this.wind - dt * this.rate / this.windDecay); this.wound = this.wind > 0; }  // the drain follows the live clock rate
        } else if (!this.wound && m.onGear === lv.goal) this.wound = true;
        m.wound = this.wound;  // s1531: the pilot reads the wound flag for the post-wind rest
        if (this.countTarget) { this.count += 10 * this.rate * dt - (m.onGear >= 0 ? this.loadBeats : 0) * dt; if (m.onGear >= 0) this.loadT += dt; }  // s1530: the escapement counts 10 beats/s at the shipped 6 rpm; a mech standing on a turning gear drags it
        const hm = lv.handMin ?? -1, hh = lv.handHour ?? -1; let hs = 'running';
        if (hm >= 0 && hh >= 0) { this.lapGain = advanceLap(this.lapGain, dt, g, hm, hh);
          const lt = lapTick(this.lapGain, this.lapLaps, this.clock, this.h.hour_seconds, this.wound);
          this.lapLaps = lt.laps; hs = lt.state; }
        else if (!(this.earlyStrike && this.clock >= this.h.hour_seconds && this.rust.beetles.some((b) => b.state === 'alive' && b.chew > 0))) hs = hourState(this.clock, this.h.hour_seconds, this.wound);  // s203: on a chewed train the strike hangs (the hammer can't fall through a jaw) until the fronts are clear
        if (hs !== 'running') this.result = (hs === 'won' && this.countTarget && this.count < this.countTarget) ? 'short' : hs; }  // s1530: a wound strike over a short count rings flat
    }
  }
  const api = { ClimbRust, Stomper, overlaps, hourState, advanceLap, lapTick, governorRate, Hour };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MSC = api;
})(typeof window !== 'undefined' ? window : globalThis);
