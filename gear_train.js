// s137: Canvas-port spike, step 2. Line-for-line port of core/gear_train.gd and the
// clock-rate / advance_clock parts of core/level.gd. Pure logic, no drawing. Works as a
// browser script (window.MS) and in node (module.exports). Godot build untouched.
(function (root) {
  const IDLER_RAMP = 0.25, IDLER_COOL = 1.5;
  const moveToward = (a, b, d) => (Math.abs(b - a) <= d ? b : a + Math.sign(b - a) * d);
  class GearTrain {
    constructor() {
      this.teeth = []; this.parent = []; this.jamThreshold = []; this.driverRpm = 6.0;
      this.idlerChild = -1; this.idlerIn = false; this.idlerFactor = 1.0; this.idlerCool = 0.0;
      this.escapFrozen = false;  // s1358: set by Hour.step each tick while the escapement lock holds
    }
    addGear(t, p = -1) {
      if (!(t > 0)) throw new Error('teeth must be > 0');
      this.teeth.push(t); this.parent.push(p);
      this.jamThreshold.push(Math.max(4, Math.trunc(t * 0.5)));
      return this.teeth.length - 1;
    }
    setTeeth(i, t) { this.teeth[i] = Math.max(0, t); }
    isJammed(i) { return this.teeth[i] < this.jamThreshold[i]; }
    // s175: hour seven's riveted flywheel (empty set = hours one to six, all free)
    rpm(i) {
      if (this.isJammed(i)) return 0.0;
      const p = this.parent[i];
      if (p === -1) return this.driverRpm;
      const prpm = this.rpm(p);
      if (prpm === 0.0) return 0.0;
      let v = -prpm * this.teeth[p] / this.teeth[i];
      if (i === this.idlerChild) v *= this.idlerFactor;
      return v;
    }
    rpmView(i) { return this.escapFrozen ? 0.0 : this.rpm(i); }  // s1358: the frozen view the lock world reads; clockRate and the lap clock keep true rpm()
    throwIdler() {
      if (this.idlerChild < 0 || this.idlerCool > 0.0) return false;
      this.idlerIn = !this.idlerIn; this.idlerCool = IDLER_COOL; return true;
    }
    stepIdler(dt) {
      this.idlerCool = Math.max(0.0, this.idlerCool - dt);
      this.idlerFactor = moveToward(this.idlerFactor, this.idlerIn ? -1.0 : 1.0, dt * 2.0 / IDLER_RAMP);
    }
    idlerDrives(i) {
      if (this.idlerChild < 0) return false;
      for (let k = i; k >= 0; k = this.parent[k]) if (k === this.idlerChild) return true;
      return false;
    }
    allRpm() { return this.teeth.map((_, i) => this.rpm(i)); }
  }
  // Level subset: the data a train is built from, plus the clock rate rule.
  class Level {
    constructor(d) { this.teeth = d.teeth; this.parent = d.parent; this.driverRpm = d.driver_rpm; this.goal = d.goal; this.idler = d.idler || []; this.startTeeth = d.start_teeth || null; this.riveted = d.riveted || null; this.flingTransplant = !!d.fling_transplant; this.handMin = d.handMin ?? -1; this.handHour = d.handHour ?? -1; this.waveEscalate = !!d.wave_escalate; }
    // s175: hour seven's riveted flywheel (empty set = hours one to six, all free)
    isRiveted(i) { return !!this.riveted && !!this.riveted[i]; }
    makeTrain() {
      const g = new GearTrain(); g.driverRpm = this.driverRpm;
      this.teeth.forEach((t, i) => g.addGear(t, this.parent[i]));
      // s173: wheels the hour opens with mis-meshed (the contagion's seed), same spot as make_train.
      const st = this.startTeeth || {};
      for (const k in st) g.setTeeth(+k, st[k]);
      // s177: a riveted wheel is a patchwork repair: its teeth shear loose at 30% chewed
      // (the train's own jam line is 50%), so neglect seizes it before the fling line can.
      if (this.riveted) for (const k in this.riveted) { const i = +k;
        if (i >= 0 && i < g.teeth.length) g.jamThreshold[i] = Math.max(4, Math.trunc(this.teeth[i] * 0.7)); }
      const id = this.idler;
      if (id.length >= 2 && id[1] < this.teeth.length && this.parent[id[1]] === id[0]) g.idlerChild = id[1];
      return g;
    }
    clockRate(g) {
      const built = this.makeTrain(); let sum = 0, n = 0;
      for (let i = 0; i < g.teeth.length; i++) {
        if (g.parent[i] < 0) continue;
        const b = Math.abs(built.rpm(i)); if (b === 0) continue;
        sum += Math.abs(g.rpm(i)) / b; n++;
      }
      let r = n === 0 ? 1.0 : sum / n;
      if (this.goal >= 0 && this.goal < g.teeth.length && g.idlerDrives(this.goal) && g.idlerFactor < 0.0) r = -r;
      return r;
    }
    static advanceClock(c, dt, rate) { return Math.max(0.0, c + dt * rate); }
  }
  const api = { GearTrain, Level, IDLER_RAMP, IDLER_COOL };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MS = api;
})(typeof window !== 'undefined' ? window : globalThis);
