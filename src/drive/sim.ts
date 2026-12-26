import { G, rollerAt, type DriveModel, type MotorDrive, type RollerSpec } from './model';
import { insideBody, radiusAt, type HullPoint } from './shape';
import { SURFACE_NAME, Terrain, type Ridge, type Station, type Surface, type Zone } from './terrain';

/**
 * The test drive's physics: one rigid body on wheels, tracks or screw drums. Every step finds where they and
 * the body touch the ground, turns the contacts, springs and motors into velocity constraints and solves them
 * with a few sweeps of impulses, so a wheel climbs a step's edge only as far as its radius, grip and motor let it.
 * Units as in model.ts: mm, kg, s, mN.
 */

export interface DriveInput {
  /** -1 … 1: ahead / back; for two sides at once when there are no `levers` */
  throttle: number;
  /** -1 … 1, + = left */
  steer: number;
  brake: boolean;
  /** share of full throttle, 0 … 1 */
  limit: number;
  /** the two sides on their own (tank, skid, screw), -1 … 1 */
  levers: { l: number; r: number } | null;
  /** sideways, + = left: four screws only (`DriveModel.crab`) */
  crab: number;
}

export const IDLE: DriveInput = { throttle: 0, steer: 0, brake: false, limit: 1, levers: null, crab: 0 };

/** Grip and drag of the ground: friction, rolling resistance, and the friction of the bare body on it. */
const SURFACE: Record<Surface, { mu: number; roll: number; body: number }> = {
  floor: { mu: 0.9, roll: 0.018, body: 0.3 },
  snow: { mu: 0.32, roll: 0.05, body: 0.1 },
  wood: { mu: 0.85, roll: 0.018, body: 0.32 },
  stone: { mu: 0.8, roll: 0.03, body: 0.4 },
  sand: { mu: 0.6, roll: 0.03, body: 0.5 },
  carpet: { mu: 0.95, roll: 0.09, body: 0.45 },
  ice: { mu: 0.1, roll: 0.01, body: 0.06 },
  bottom: { mu: 0.55, roll: 0.02, body: 0.25 },
};
/** Ground that a screw's blade cuts into. */
const SOFT = new Set<Surface>(['snow', 'sand', 'carpet']);
/** Pressure a sand of the box carries per mm of depth, mN/mm² per mm (Bekker's k for dry sand). */
const SAND_K = 1.5;
const WATER = 1e-6; // kg/mm³
const HARD_STEP = 1 / 500;
/** Twelve directions round a point. */
const ROSE = Array.from({ length: 12 }, (_, i) => [Math.cos((i * Math.PI) / 6), Math.sin((i * Math.PI) / 6)] as const);
const SWEEPS = 12;
/** A drum's outline is followed in one plane through its axis. */
const MIDDLE = [{ off: 0, r: 0 }];
const AHEAD = [1, 0, 0] as const;
/** Fastest turn on the spot, rad/s. */
const TURN = 5.5;
/** The same of two screws, whose long blades scrape the ground all the way round. */
const SCREW_TURN = 2.5;
/** Two screws turning against each other on a hard floor roll the vehicle sideways: no faster than this, mm/s. */
const SCREW_SIDE = 350;
/** How deep wheels and blades press packed snow and a carpet, mm. */
const GIVE: Partial<Record<Surface, number>> = { snow: 4, carpet: 3 };

interface Contact {
  key: number;
  /** index of the roller, or -1 = the body, -2 / -3 = front / rear axle */
  who: number;
  part: number;
  nx: number; ny: number; nz: number;
  px: number; py: number; pz: number;
  /** overlap; negative = still apart */
  depth: number;
  surf: Surface;
}

/** One line of the solver: a direction of relative velocity and the impulse along it. */
class Row {
  nx = 0; ny = 0; nz = 0;
  wx = 0; wy = 0; wz = 0;
  ix = 0; iy = 0; iz = 0;
  d: [number, number, number, number] = [0, 0, 0, 0];
  c: [number, number, number, number] = [0, 0, 0, 0];
  nd = 0;
  k = 0; gamma = 0; bias = 0; lo = 0; hi = 0; lam = 0;
  /** friction: bounds follow row `of` times `mu`; `pair` shares one circle with the next row, its `second` */
  of = -1; mu = 0; pair = false; second = false;
  key = 0;
}

export type StuckWhy = { text: string } | null;

export interface DriveInfo {
  /** along the vehicle, km/h */
  speed: number;
  /** nose up, and left side up, deg */
  pitch: number;
  roll: number;
  surface: string;
  station: Station | null;
  /** water above the lowest electronics, mm (0 = dry) */
  wet: number;
  passed: string[];
  stuck: StuckWhy;
  over: boolean;
}

export class DriveSim {
  /** centre of gravity, world; attitude as a rotation matrix by columns (vehicle's X, Y, Z in the world) */
  x = 0; y = 0; z = 0;
  q: [number, number, number, number] = [1, 0, 0, 0];
  readonly R = new Float64Array(9);
  vx = 0; vy = 0; vz = 0;
  ox = 0; oy = 0; oz = 0;
  /** speeds of the shafts (mm/s at the surface), then of the sprung wheels (along the vehicle's Z) */
  readonly gv: Float64Array;
  private readonly gi: Float64Array;
  /** wheel travel, how far each roller has rolled, how deep it stands in sand */
  readonly travel: Float64Array;
  readonly path: Float64Array;
  readonly sink: Float64Array;
  private readonly dig: Float64Array;
  /** load on every roller, mN (smoothed) */
  readonly pressed: Float64Array;
  steer = 0;
  time = 0;
  readonly passed: string[] = [];
  private at: { at: [number, number, number]; axis: [number, number, number] }[] = [];
  private atDeg = NaN;
  private readonly massB: number;
  private readonly Iinv: number[];
  private readonly rows: Row[] = [];
  private n = 0;
  private warm = new Map<number, number>();
  /** the kept impulses are of a step this long */
  private warmH = HARD_STEP;
  private near: Station[] = [];
  private contacts: Contact[] = [];
  private left = 0;
  private zoneIn = new Map<Zone, -1 | 1 | 0>();
  private zoneU = new Map<Station, number>();
  private stuckFor = 0;
  /** seconds the driver has asked for sideways only and not got it */
  private aside = 0;
  private stuckAt = { x: 0, y: 0, a: 0 };
  private hold = { hull: new Map<number, number>(), wall: 0, blunt: 0 };
  private last: DriveInput = IDLE;
  private wet = 0;

  /** the rear wheels behind the centre of gravity; half the track */
  private readonly tail: number;
  private readonly halfTrack: number;

  constructor(readonly m: DriveModel, readonly ground: Terrain) {
    this.tail = Math.min(...m.rollers.map((r) => r.x)) - m.cg[0];
    this.halfTrack = Math.max(...m.rollers.map((r) => Math.abs(r.y)));
    const S = m.shafts.length;
    const nr = m.rollers.length;
    this.gv = new Float64Array(S + nr);
    this.gi = new Float64Array(S + nr);
    m.shafts.forEach((s, i) => (this.gi[i] = 1 / s.mass));
    let sprung = m.mass;
    m.rollers.forEach((r, i) => {
      if (!r.susp) return;
      this.gi[S + i] = 1 / r.susp.mass;
      sprung -= r.susp.mass;
    });
    this.massB = Math.max(sprung, m.mass * 0.3);
    this.travel = new Float64Array(nr);
    this.path = new Float64Array(nr);
    this.sink = new Float64Array(nr);
    this.dig = new Float64Array(nr);
    this.pressed = new Float64Array(nr);
    this.Iinv = invert3(m.inertia);
    this.place(0, 0, 0);
  }

  /** Stand the vehicle upright and still with its origin over (x, y), heading `yaw` rad. */
  place(x: number, y: number, yaw: number): void {
    this.q = [Math.cos(yaw / 2), 0, 0, Math.sin(yaw / 2)];
    this.vx = this.vy = this.vz = this.ox = this.oy = this.oz = 0;
    this.gv.fill(0);
    this.travel.fill(0);
    this.dig.fill(0);
    this.sink.fill(0);
    this.warm.clear();
    this.left = 0;
    this.stuckFor = 0;
    this.rotate();
    const R = this.R, c = this.m.cg;
    this.x = x + R[0] * c[0] + R[3] * c[1];
    this.y = y + R[1] * c[0] + R[4] * c[1];
    // the highest ground under it
    let top = -Infinity;
    for (const r of this.m.rollers) for (const o of r.circles) for (const s of [-0.5, 0.5]) for (let k = -2; k <= 2; k++) {
      const vx = o.x + (k / 2) * o.r * 0.8, vy = r.y + (r.kind === 'drum' ? 0 : s * r.w);
      const lift = o.r - Math.sqrt(o.r ** 2 - (k * 0.4 * o.r) ** 2);
      top = Math.max(top, this.ground.height(x + R[0] * vx + R[3] * vy, y + R[1] * vx + R[4] * vy) - lift - (o.z - o.r));
    }
    this.z = top + c[2] + 1;
    this.stuckAt = { x: this.x, y: this.y, a: this.heading };
  }

  /** Back on its wheels where it is. */
  upright(): void {
    const o = this.origin();
    this.place(o[0], o[1], Math.atan2(this.R[1], this.R[0]));
  }

  /** World position of the vehicle frame's origin (on the ground under its middle, as it stands). */
  origin(): [number, number, number] {
    const R = this.R, c = this.m.cg;
    return [
      this.x - R[0] * c[0] - R[3] * c[1] - R[6] * c[2],
      this.y - R[1] * c[0] - R[4] * c[1] - R[7] * c[2],
      this.z - R[2] * c[0] - R[5] * c[1] - R[8] * c[2],
    ];
  }

  /** Vehicle frame to world, column-major 4×4. */
  matrix(): number[] {
    const R = this.R, o = this.origin();
    return [R[0], R[1], R[2], 0, R[3], R[4], R[5], 0, R[6], R[7], R[8], 0, o[0], o[1], o[2], 1];
  }

  /** Speed along the vehicle, mm/s. */
  get forward(): number {
    return this.vx * this.R[0] + this.vy * this.R[1] + this.vz * this.R[2];
  }

  get heading(): number {
    return Math.atan2(this.R[1], this.R[0]);
  }

  /** How fast a roller would carry the vehicle ahead (its own forward) if it did not slip, mm/s. */
  ahead(r: RollerSpec): number {
    return this.gv[r.shaft] * (r.kind === 'drum' ? r.pitch : this.R[8] < 0 ? -1 : 1);
  }

  /** Go on by `dt` s (any frame time). */
  advance(dt: number, keys: DriveInput): void {
    this.left += Math.min(dt, 0.1);
    while (this.left >= HARD_STEP) {
      this.left -= HARD_STEP;
      const input = this.handsOver(keys);
      let v = Math.hypot(this.vx, this.vy, this.vz) + Math.hypot(this.ox, this.oy, this.oz) * 150;
      for (let i = 0; i < this.m.rollers.length; i++) v = Math.max(v, 0.3 * Math.abs(this.gv[this.m.rollers[i].shaft]));
      const parts = v > 9000 ? 4 : v > 3000 ? 2 : 1;
      for (let i = 0; i < parts; i++) this.step(HARD_STEP / parts, input);
      this.watch(HARD_STEP, input);
    }
  }

  // ---------------------------------------------------------------- one step

  private step(h: number, input: DriveInput): void {
    const { m, gv, R } = this;
    const S = m.shafts.length;
    this.last = input;
    this.time += h;
    this.turnWheels(h, input);

    // ---- free motion
    this.vz -= G * h;
    m.rollers.forEach((r, i) => {
      if (r.susp) gv[S + i] -= G * R[8] * h;
    });
    this.findNear();
    this.water(h);

    // ---- what touches
    this.contacts.length = 0;
    const reach = Math.min(12, 1 + 1.5 * h * (Math.hypot(this.vx, this.vy, this.vz) + 120 * Math.hypot(this.ox, this.oy, this.oz)));
    for (let i = 0; i < m.rollers.length; i++) this.touchRoller(i, reach);
    this.touchBody(this.touchRidges());

    this.n = 0;
    this.rowsOfMotors(h, input);
    this.rowsOfSprings(h);
    const first = this.n;
    for (const c of this.contacts) this.rowsOfContact(c, h);
    this.rowsOfDrag(h);

    // ---- solve
    this.warmH = h;
    for (let i = 0; i < this.n; i++) this.push(this.rows[i], this.rows[i].lam);
    // (there and back, so neither side of the vehicle is always the first)
    for (let k = 0; k < SWEEPS; k++) for (let j = 0; j < this.n; j++) {
      const i = k % 2 ? this.n - 1 - j : j;
      const r = this.rows[i];
      if (r.pair) this.solvePair(r, this.rows[i + 1]);
      else if (!r.second) this.solve(r);
    }
    this.warm.clear();
    for (let i = 0; i < this.n; i++) if (this.rows[i].key) this.warm.set(this.rows[i].key, this.rows[i].lam);
    this.read(first, h);

    // ---- move
    const vmax = 40000, wmax = 60;
    const v = Math.hypot(this.vx, this.vy, this.vz), w = Math.hypot(this.ox, this.oy, this.oz);
    if (!(v < 1e7) || !(w < 1e5)) {
      this.upright(); // (cannot happen; if it does, stand up again rather than fly off)
      return;
    }
    if (v > vmax) {
      this.vx *= vmax / v;
      this.vy *= vmax / v;
      this.vz *= vmax / v;
    }
    if (w > wmax) {
      this.ox *= wmax / w;
      this.oy *= wmax / w;
      this.oz *= wmax / w;
    }
    m.rollers.forEach((r, i) => {
      this.path[i] += gv[r.shaft] * h;
      if (!r.susp) return;
      const o = this.arm(this.at[i].at);
      const body = R[6] * (this.vx + this.oy * o[2] - this.oz * o[1]) + R[7] * (this.vy + this.oz * o[0] - this.ox * o[2]) + R[8] * (this.vz + this.ox * o[1] - this.oy * o[0]);
      this.travel[i] = Math.max(-r.susp.down - 2, Math.min(r.susp.up + 2, this.travel[i] + (gv[S + i] - body) * h));
    });
    this.x += this.vx * h;
    this.y += this.vy * h;
    this.z += this.vz * h;
    const [a, b, c, d] = this.q;
    const hx = (this.ox * h) / 2, hy = (this.oy * h) / 2, hz = (this.oz * h) / 2;
    const q: DriveSim['q'] = [a - hx * b - hy * c - hz * d, b + hx * a + hy * d - hz * c, c + hy * a + hz * b - hx * d, d + hz * a + hx * c - hy * b];
    const l = Math.hypot(...q);
    this.q = [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
    this.rotate();
  }

  private rotate(): void {
    const [w, x, y, z] = this.q;
    const R = this.R;
    R[0] = 1 - 2 * (y * y + z * z); R[1] = 2 * (x * y + w * z); R[2] = 2 * (x * z - w * y);
    R[3] = 2 * (x * y - w * z); R[4] = 1 - 2 * (x * x + z * z); R[5] = 2 * (y * z + w * x);
    R[6] = 2 * (x * z + w * y); R[7] = 2 * (y * z - w * x); R[8] = 1 - 2 * (x * x + y * y);
  }

  /** World offset from the centre of gravity to a point of the vehicle frame. */
  private arm(p: readonly number[]): [number, number, number] {
    const R = this.R, c = this.m.cg;
    const x = p[0] - c[0], y = p[1] - c[1], z = p[2] - c[2];
    return [R[0] * x + R[3] * y + R[6] * z, R[1] * x + R[4] * y + R[7] * z, R[2] * x + R[5] * y + R[8] * z];
  }

  private turnWheels(h: number, input: DriveInput): void {
    const { m } = this;
    const s = m.steer;
    if (s) {
      // at speed a hand on the stick gives less lock: about what 1.1 g of cornering needs
      const v = this.forward;
      const lim = v * v > 1e6 ? (Math.atan((1.1 * G * this.m.base) / (v * v)) * 180) / Math.PI + 1.5 : 90;
      // the driver's hands: a tail that slides out is caught by turning into the slide
      const [vl, vs] = [Math.abs(v), -this.vx * Math.sin(this.heading) + this.vy * Math.cos(this.heading)];
      const slide = v > 600 && this.R[8] > 0.5 ? (Math.atan((vs + this.oz * this.tail) / vl) * 180) / Math.PI : 0;
      const want = Math.max(-s.right, Math.min(s.left, input.steer * Math.min(lim, input.steer > 0 ? s.left : s.right) + slide));
      const d = s.rate * h;
      this.steer += Math.max(-d, Math.min(d, want - this.steer));
    }
    if (this.at.length && Math.abs(this.steer - this.atDeg) < 0.01) return;
    this.atDeg = this.steer;
    this.at = this.m.rollers.map((r) => rollerAt(this.m, r, this.steer));
  }

  /** On its back, but on the wheels, tracks or screws and not on the body: it drives on. */
  rides(): boolean {
    if (this.R[8] > -0.3) return false;
    let hull = 0;
    for (const v of this.hold.hull.values()) hull += v;
    return hull < 0.25 * this.m.mass * G;
  }

  /**
   * What the driver does about an overturned vehicle, so that the keys still mean ahead, back, left and right
   * of the ground: its wheels and tracks now pull the other way (screws do not), its sides have changed places.
   */
  private handsOver(input: DriveInput): DriveInput {
    if (this.R[8] > -0.3) return input;
    const screw = this.m.kind === 'screw', w = screw ? 1 : -1;
    const { levers: l } = input;
    const same = this.m.kind === 'tank' || (screw && !this.turns()); // (two screws on a hard floor roll sideways)
    return { ...input, throttle: w * input.throttle, steer: same ? input.steer : -input.steer, levers: l && { l: w * l.r, r: w * l.l } };
  }

  /** Throttle of a motor, -1 … 1. */
  private demand(mo: MotorDrive, input: DriveInput): number {
    const { m } = this;
    const { side } = mo;
    let k = input.limit;
    if (side === 0) return input.throttle * k;
    if (input.levers) return (side > 0 ? input.levers.l : input.levers.r) * k;
    const screw = m.kind === 'screw', turns = !screw || this.turns();
    // screws that lost their hold on a hard floor spin the vehicle like a top: the driver lets the gas go
    if (!turns) k *= Math.max(0, Math.min(1, input.steer ? 1.6 - Math.abs(this.oz) : 1.3 - 4 * Math.abs(this.oz)));
    // turning on the move slows the inner side down to a stop; on the spot the sides run against each other.
    // Fast ones turn with less than their full speed, like the mixer of a real one: nobody steers a top
    const t = input.throttle;
    const roll = screw ? SCREW_SIDE * m.rollers[0].pitch : 0;
    const rim = !screw ? TURN * this.halfTrack : turns ? SCREW_TURN * this.halfTrack : roll;
    const turn = (side > 0 ? -1 : 1) * input.steer * Math.min(k, rim / m.topSpeed);
    // sideways all four screws turn the same way round: their threads push against each other, their blades roll
    const crab = m.crab ? -mo.hand * input.crab * Math.min(k, roll / m.topSpeed) : 0;
    const u = (Math.abs(t) > 0.05 ? t * k + turn * Math.max(0.6, Math.abs(t)) * 0.85 : turn) + crab;
    return Math.max(-k, Math.min(k, u));
  }

  private findNear(): void {
    const reach = 420;
    this.near = this.ground.stations.filter((s) => {
      const [u, v] = Terrain.local(s, this.x, this.y);
      return u > -reach && u < s.len + reach && Math.abs(v) < s.wid / 2 + reach;
    });
  }

  private stationAt(x: number, y: number): Station | null {
    for (const s of this.near) {
      const dx = x - s.at[0], dy = y - s.at[1];
      const u = dx * s.dir[0] + dy * s.dir[1];
      if (u < 0 || u > s.len) continue;
      const v = -dx * s.dir[1] + dy * s.dir[0];
      if (v >= -s.wid / 2 && v <= s.wid / 2) return s;
    }
    return null;
  }

  private rut(surf: Surface, sink: number): number {
    return surf === 'sand' ? sink : Math.min(sink, GIVE[surf] ?? 0);
  }

  /** Can the screws turn the vehicle here? Two of them only where the blades bite: on a hard floor they roll it sideways. */
  turns(): boolean {
    return this.m.crossed || this.bites();
  }

  /** Do the screws' blades bite here? On a hard floor they only roll. */
  bites(): boolean {
    return this.m.rollers.every((_, i) => {
      const o = this.arm(this.at[i].at);
      const x = this.x + o[0], y = this.y + o[1];
      const level = this.stationAt(x, y)?.water;
      const surf = this.surfaceAt(x, y);
      return SOFT.has(surf) || (level !== undefined && this.height(x, y) < level - 20);
    });
  }

  /** Ground height, soft ground lowered by the rut `sink`. */
  private height(x: number, y: number, sink = 0): number {
    for (const s of this.near) {
      const dx = x - s.at[0], dy = y - s.at[1];
      const u = dx * s.dir[0] + dy * s.dir[1];
      if (u < 0 || u > s.len) continue;
      const v = -dx * s.dir[1] + dy * s.dir[0];
      if (v >= -s.wid / 2 && v <= s.wid / 2) return s.h(u, v) - this.rut(this.ground.kind(s), sink);
    }
    return -this.rut(this.ground.field, sink);
  }

  // ---------------------------------------------------------------- contacts of a wheel, a track, a drum

  private touchRoller(i: number, reach: number): void {
    const { R } = this;
    const r = this.m.rollers[i];
    const { at, axis } = this.at[i];
    const ax = R[0] * axis[0] + R[3] * axis[1] + R[6] * axis[2], ay = R[1] * axis[0] + R[4] * axis[1] + R[7] * axis[2], az = R[2] * axis[0] + R[5] * axis[1] + R[8] * axis[2];
    const flat = Math.hypot(ax, ay);
    if (r.rings.length) this.touchRings(i, reach, flat < 0.45);
    if (flat < 0.45) return; // on its side: its flank carries it
    const fx = ay / flat, fy = -ax / flat;
    // straight up in the wheel's plane
    const ux = fy * az, uy = -fx * az, uz = fx * ay - fy * ax;
    const o = this.arm(at);
    const q = this.travel[i];
    const cx = this.x + o[0] + R[6] * q, cy = this.y + o[1] + R[7] * q, cz = this.z + o[2] + R[8] * q;
    const stop = this.contacts.length;
    (r.kind === 'drum' ? MIDDLE : r.discs).forEach((d, p) => {
      const x = cx + ax * d.off, y = cy + ay * d.off, z = cz + az * d.off;
      const key = ((i + 1) * 8 + p) * 64, from = this.contacts.length;
      if (r.kind === 'wheel') this.touchDisc(i, d.r, key, x, y, z, fx, fy, ux, uy, uz, reach);
      else this.touchLoop(i, r, key, x, y, z, fx, fy, ux, uy, uz, reach);
      // between the tread's edges only what sticks up there matters
      if (p === (r.kind === 'wheel' ? 2 : 1)) this.onlyDeeper(stop, from);
    });
    // a wheel that would have to be lifted far stands beside a wall, not on it: push it off sideways
    const deep = Math.max(3.5, 0.16 * r.r) + reach;
    for (let k = stop; k < this.contacts.length; k++) {
      const c = this.contacts[k];
      if (c.depth < deep || c.nz < 0.6) continue;
      for (let e = 2; e < Math.min(c.depth, 24); e += 2) {
        const s = this.height(c.px + (ax / flat) * e, c.py + (ay / flat) * e, this.sink[i]) < c.pz - 0.6 * c.depth ? 1 : this.height(c.px - (ax / flat) * e, c.py - (ay / flat) * e, this.sink[i]) < c.pz - 0.6 * c.depth ? -1 : 0;
        if (!s) continue;
        c.nx = (s * ax) / flat;
        c.ny = (s * ay) / flat;
        c.nz = 0;
        c.depth = e;
        break;
      }
    }
  }

  /** Of the contacts from `from` on keep those deeper than all before them (from `first`). */
  private onlyDeeper(first: number, from: number): void {
    let most = -0.05;
    for (let k = first; k < from; k++) most = Math.max(most, this.contacts[k].depth);
    let n = from;
    for (let k = from; k < this.contacts.length; k++) if (this.contacts[k].depth > most + 0.5) this.contacts[n++] = this.contacts[k];
    this.contacts.length = n;
  }

  /**
   * A drum against what stands beside it: rounds across its axis. The ground straight under it is the loop's
   * (`touchLoop`), so only what pushes sideways counts, or everything when the vehicle lies on its side.
   */
  private touchRings(i: number, reach: number, alone: boolean): void {
    const { R, contacts } = this;
    const r = this.m.rollers[i];
    const flat = Math.hypot(R[0], R[1]);
    if (flat < 0.45) return;
    const o = this.arm(this.at[i].at);
    const fx = R[1] / flat, fy = -R[0] / flat;
    const ux = fy * R[2], uy = -fx * R[2], uz = flat;
    const from = contacts.length;
    r.rings.forEach((d, j) => {
      const key = (((i + 1) * 8 + 7) * 16 + j) * 4;
      this.touchDisc(i, d.r, key, this.x + o[0] + R[0] * d.off, this.y + o[1] + R[1] * d.off, this.z + o[2] + R[2] * d.off, fx, fy, ux, uy, uz, reach);
    });
    let n = from;
    for (let k = from; k < contacts.length; k++) {
      const c = contacts[k];
      if (alone || Math.abs(c.nx * fx + c.ny * fy) > 0.2) contacts[n++] = c;
    }
    contacts.length = n;
  }

  private readonly prof = { s: new Float64Array(400), h: new Float64Array(400), n: 0 };

  private readonly plane = { ux: 0, uy: 0, z: 0, w: 1, low: 0, top: 0 };

  /**
   * Height of the ground in a leaning wheel's plane, over the foot (x, y) of a line up that plane (`plane`): where
   * the line first goes into the ground on the way down from `top`.
   */
  private inPlane(x: number, y: number, sink: number): number {
    const { ux, uy, z, w, low, top } = this.plane;
    const gap = (v: number) => z + v * w - this.height(x + ux * (v - low), y + uy * (v - low), sink);
    let a = top, ga = gap(a);
    if (ga < 0) return z + top * w;
    const step = (top - low) / 6;
    for (let b = top - step; b > low - 3 * step; b -= step) {
      let gb = gap(b);
      if (gb > 0) {
        a = b;
        ga = gb;
        continue;
      }
      let lo = b;
      for (let i = 0; i < 5; i++) {
        // regula falsi, halved in between: exact at once on level ground, sure at an edge
        const c = i % 2 ? (a + lo) / 2 : a + ((lo - a) * ga) / (ga - gb);
        const g = gap(c);
        if (g > 0) {
          a = c;
          ga = g;
        } else {
          lo = c;
          gb = g;
        }
        if (Math.abs(g) < 0.02) return z + c * w;
      }
      return z + ((a + lo) / 2) * w;
    }
    return z + (low - 3 * step) * w;
  }

  /**
   * Ground profile along (x, y) + s·(fx, fy), its vertical faces found and kept as such; `lean`: in the leaning
   * plane set up in `plane`.
   */
  private profile(x: number, y: number, fx: number, fy: number, s0: number, s1: number, ds: number, sink: number, lean: boolean): void {
    const P = this.prof;
    const at = lean ? (px: number, py: number) => this.inPlane(px, py, sink) : (px: number, py: number) => this.height(px, py, sink);
    P.n = 0;
    const n = Math.min(160, Math.max(2, Math.ceil((s1 - s0) / ds)));
    ds = (s1 - s0) / n;
    let hp = 0;
    const add = (s: number, h: number) => {
      if (P.n >= 398) return;
      P.s[P.n] = s;
      P.h[P.n++] = h;
    };
    for (let k = 0; k <= n; k++) {
      const s = s0 + k * ds;
      const h = at(x + fx * s, y + fy * s);
      if (k && Math.abs(h - hp) > 1.3 * ds) {
        let a = s - ds, b = s, ha = hp, hb = h;
        for (let t = 0; t < 7; t++) {
          const c = (a + b) / 2, hc = at(x + fx * c, y + fy * c);
          if (Math.abs(hc - ha) > Math.abs(hb - hc)) {
            b = c;
            hb = hc;
          } else {
            a = c;
            ha = hc;
          }
        }
        add(a, ha);
        const e = Math.min(14, Math.floor(Math.abs(hb - ha) / 5));
        for (let t = 1; t < e; t++) add((a + b) / 2, ha + ((hb - ha) * t) / e);
        add(b, hb);
      }
      add(s, h);
      hp = h;
    }
  }

  private surfaceAt(x: number, y: number): Surface {
    return this.ground.kind(this.stationAt(x, y));
  }

  /** The nearest points of the ground's profile to (cu, cv) within `far`, one per dip and corner, nearest first. */
  private nearest(cu: number, cv: number, far: number, z: number, uz: number, most: number): { d: number; s: number; v: number }[] {
    const P = this.prof;
    const found: { d: number; s: number; v: number }[] = [];
    let prev = Infinity, prevS = 0, prevV = 0, falling = true;
    for (let k = 0; k < P.n; k++) {
      let d = Infinity, s = 0, v = 0;
      if (k < P.n - 1) {
        const s0 = P.s[k] - cu, v0 = (P.h[k] - z) / uz - cv;
        const ds = P.s[k + 1] - P.s[k], dv = (P.h[k + 1] - P.h[k]) / uz;
        const t = Math.max(0, Math.min(1, -(s0 * ds + v0 * dv) / Math.max(1e-9, ds * ds + dv * dv)));
        s = s0 + t * ds;
        v = v0 + t * dv;
        d = Math.hypot(s, v);
      }
      if (d < prev - 1e-7) falling = true;
      else if (d > prev + 1e-7) {
        if (falling && prev < far) found.push({ d: prev, s: prevS, v: prevV });
        falling = false;
      }
      prev = d;
      prevS = s;
      prevV = v;
    }
    if (found.length < 2) return found;
    found.sort((a, b) => a.d - b.d);
    const kept: typeof found = [];
    for (const f of found) {
      if (kept.length >= most) break;
      if (!kept.some((g) => (f.s * g.s + f.v * g.v) / (f.d * g.d) > 0.94)) kept.push(f);
    }
    return kept;
  }

  /** Does the plane up (ux, uy, w) lean enough for `inPlane`? If so it is set up for it. */
  private leans(ux: number, uy: number, z: number, w: number, low: number, top: number): boolean {
    if (!this.near.length || ux * ux + uy * uy < 0.004) return false;
    Object.assign(this.plane, { ux, uy, z, w, low, top });
    return true;
  }

  /** A wheel against the ground's profile. */
  private touchDisc(i: number, r: number, key: number, x: number, y: number, z: number, fx: number, fy: number, ux: number, uy: number, uz: number, reach: number): void {
    const bx = x - ux * r, by = y - uy * r;
    const w = Math.max(uz, 0.45);
    this.profile(bx, by, fx, fy, -r - reach, r + reach, r / 9, this.sink[i], this.leans(ux, uy, z, w, -r, 0.4 * r));
    for (const f of this.nearest(0, 0, r + reach, z, w, 3)) this.meet(i, key, f, 0, r - f.d, bx, by, z, fx, fy, ux, uy, uz, w, -r);
  }

  /** The contact of a disc whose centre stands `cu` ahead of the plane's middle with the ground point `f` from it. */
  private meet(i: number, key: number, f: { d: number; s: number; v: number }, cu: number, depth: number, bx: number, by: number, z: number, fx: number, fy: number, ux: number, uy: number, uz: number, w: number, low: number, cv = 0): void {
    const px = bx + fx * (cu + f.s) + ux * (cv + f.v - low), py = by + fy * (cu + f.s) + uy * (cv + f.v - low);
    // its centre under the ground: straight up
    const nv = f.d < 1 ? 1 : -f.v / f.d, ns = f.d < 1 ? 0 : -f.s / f.d;
    const pz = z + (cv + f.v) * w;
    let hx = ns * fx, hy = ns * fy;
    // a wall met at an angle pushes square to itself, not along the wheel
    if (Math.abs(ns) > 0.35) {
      const out = this.freeWay(px, py, pz - 3, 4);
      if (out && out[0] * hx + out[1] * hy > 0.5 * Math.abs(ns)) {
        hx = out[0] * Math.abs(ns);
        hy = out[1] * Math.abs(ns);
      } else if (out && depth > 0) {
        // a wall beside the wheel: its rim out of it the short way
        const k = (depth + f.d) / Math.max(1, f.d), s = cu + f.s * k, v = cv + f.v * k;
        const qx = bx + fx * s + ux * (v - low), qy = by + fy * s + uy * (v - low), qz = z + v * w, h = this.height(qx, qy, this.sink[i]);
        if (h <= qz) return;
        const [nx, ny, nz, d] = this.outOf(qx, qy, qz, h);
        this.contacts.push({ key: key + 3, who: i, part: -1, nx, ny, nz, px: qx, py: qy, pz: qz, depth: d, surf: this.surfaceAt(qx, qy) });
        return;
      }
    }
    this.contacts.push({
      key: key + (ns > 0.35 ? 1 : ns < -0.35 ? 2 : 0), who: i, part: -1, nx: hx + nv * ux, ny: hy + nv * uy, nz: nv * uz, px, py, pz,
      depth, surf: this.surfaceAt(px + fx * f.s * 0.02, py + fy * f.s * 0.02),
    });
  }

  /** A track or a drum: its circles as discs, and what sticks up between them against the straight run there. */
  private touchLoop(i: number, r: RollerSpec, key: number, x: number, y: number, z: number, fx: number, fy: number, ux: number, uy: number, uz: number, reach: number): void {
    const { R } = this;
    const w = Math.max(uz, 0.45);
    // the outline's own axes (the vehicle's X and Z) in the plane's: ahead and up
    const cs = R[0] * fx + R[1] * fy, sn = R[2] / w;
    const l = Math.hypot(cs, sn) || 1;
    const c = cs / l, s = sn / l;
    let s0 = Infinity, s1 = -Infinity, low = 0, high = 0;
    const at = r.circles.map((o) => {
      const a = (o.x - r.x) * c - (o.z - r.z) * s, b = (o.x - r.x) * s + (o.z - r.z) * c;
      s0 = Math.min(s0, a - o.r);
      s1 = Math.max(s1, a + o.r);
      low = Math.min(low, b - o.r);
      high = Math.max(high, b);
      return { a, b, r: o.r };
    });
    const bx = x + ux * low, by = y + uy * low;
    this.profile(bx, by, fx, fy, s0 - reach, s1 + reach, 6, this.sink[i], this.leans(ux, uy, z, w, low, high));
    let deepest = reach;
    at.forEach((o, k) => {
      for (const f of this.nearest(o.a, o.b, o.r + reach, z, w, 2)) {
        // (inside the loop: a point the neighbours' runs cover)
        if (f.v > 0.3 * o.r) continue;
        deepest = Math.min(deepest, f.d - o.r);
        this.meet(i, key + k * 4, f, o.a, o.r - f.d, bx, by, z, fx, fy, ux, uy, uz, w, low, o.b);
      }
    });
    const P = this.prof;
    // (the last pair is the run back: over the top, or the one on the ground when it lies on its back)
    for (let k = 0; k < at.length; k++) {
      const p = at[k], q = at[(k + 1) % at.length];
      const d = Math.hypot(q.a - p.a, q.b - p.b);
      const n = Math.atan2(q.b - p.b, q.a - p.a) - Math.acos(Math.max(-1, Math.min(1, (p.r - q.r) / d)));
      const nu = Math.cos(n), nv = Math.sin(n);
      if (nv > -0.2) continue; // it looks up
      const u1 = p.a + p.r * nu, v1 = p.b + p.r * nv, len = Math.hypot(q.a + q.r * nu - u1, q.b + q.r * nv - v1);
      let best = Math.min(-0.05, deepest - 0.3), bs = 0, bv = 0, hit = false;
      for (let j = 0; j < P.n; j++) {
        const u = P.s[j] - u1, v = (P.h[j] - z) / w - v1;
        const along = -u * nv + v * nu;
        if (along < 0 || along > len) continue;
        const e = u * nu + v * nv;
        if (e < best && e > -40) {
          best = e;
          bs = P.s[j];
          bv = v + v1;
          hit = true;
        }
      }
      if (!hit) continue;
      const px = bx + fx * bs + ux * (bv - low), py = by + fy * bs + uy * (bv - low);
      this.contacts.push({ key: key + k * 4 + 3, who: i, part: -1, nx: -(nu * fx + nv * ux), ny: -(nu * fy + nv * uy), nz: -nv * uz, px, py, pz: z + bv * w, depth: -best, surf: this.surfaceAt(px, py) });
    }
  }

  // ---------------------------------------------------------------- edges of the ground against flat faces

  private readonly edges: Ridge[] = [];

  /**
   * The ground's edges and crests against the vehicle's real shape: the faces between the points and lines that
   * are followed otherwise. Rollers' contacts are added at once, what the body meets is returned.
   */
  private touchRidges(): Contact[] {
    const { m, R, contacts } = this;
    const body: Contact[] = [];
    if (!this.near.length) return body;
    const e = m.reach;
    const list = this.ground.ridges(this.x - e, this.y - e, this.x + e, this.y + e, this.edges);
    if (!list.length) return body;
    const own = contacts.length;
    const hits: { d: number; n: [number, number, number]; q: Ridge; side: boolean; surf: Surface }[][] = m.rollers.map(() => []);
    const lifts = [1, 2].map((on) => {
      const ax = on === 1 ? m.rig.front : m.rig.rear;
      if (!ax) return null;
      const [l, r] = this.axleTravel(on === 1);
      return { mid: (l + r) / 2, tilt: (l - r) / 2 / ax.half };
    });
    for (const q of list) {
      const dx = q.x - this.x, dy = q.y - this.y, dz = q.z - this.z;
      const px = R[0] * dx + R[1] * dy + R[2] * dz + m.cg[0], py = R[3] * dx + R[4] * dy + R[5] * dz + m.cg[1], pz = R[6] * dx + R[7] * dy + R[8] * dz + m.cg[2];
      const g = [0, 3, 6].map((k) => R[k] * q.n[0] + R[k + 1] * q.n[1] + R[k + 2] * q.n[2]);
      const fits = (x: number, y: number, z: number) => x * g[0] + y * g[1] + z * g[2] > 0.2;
      for (let i = 0; i < m.rollers.length; i++) {
        const r = m.rollers[i];
        const { at, axis } = this.at[i];
        const rx = px - at[0], ry = py - at[1];
        let rz = pz - at[2] - this.travel[i];
        const span = r.kind === 'drum' ? r.w : 2 * r.r;
        if (r.kind !== 'track' && (Math.abs(rx) > span || Math.abs(ry) > span + r.w || Math.abs(rz) > span)) continue;
        const surf = this.ground.kind(q.s), rut = this.rut(surf, this.sink[i]);
        if (rut) rz -= rut * R[8];
        let d = 0, n: [number, number, number] | null = null, side = false;
        if (r.edge) {
          const flank = r.w / 2 - Math.abs(ry);
          if (flank <= 0) continue;
          d = Infinity;
          for (const s of r.edge) {
            const k = (s.x - px) * s.nx + (s.z - pz) * s.nz;
            if (k >= d) continue;
            d = k;
            n = [-s.nx, 0, -s.nz];
            if (d <= 0) break;
          }
          if (d <= 0) continue;
          const s = ry > 0 ? -1 : 1;
          if (!n || !fits(...n) || (d > flank && fits(0, s, 0))) {
            if (!fits(0, s, 0)) continue;
            d = flank;
            n = [0, s, 0];
            side = true;
          }
        } else {
          const s = r.section!;
          const ax: readonly number[] = r.kind === 'drum' ? AHEAD : axis;
          const off = rx * ax[0] + ry * ax[1] + rz * ax[2];
          if (off <= s.lo || off >= s.hi) continue;
          const v = [rx - off * ax[0], ry - off * ax[1], rz - off * ax[2]], rad = Math.hypot(v[0], v[1], v[2]);
          d = radiusAt(s, off) - rad;
          if (d <= 0 || rad < 1) continue;
          n = [-v[0] / rad, -v[1] / rad, -v[2] / rad];
          const end = Math.min(off - s.lo, s.hi - off);
          const k = off - s.lo < s.hi - off ? 1 : -1, sides = fits(k * ax[0], k * ax[1], k * ax[2]);
          if (!fits(...n) || (end < d && sides)) {
            if (!sides) continue;
            d = end;
            n = [k * ax[0], k * ax[1], k * ax[2]];
            side = r.kind !== 'drum';
          }
        }
        if (n && d > 0) hits[i].push({ d, n, q, side, surf });
      }
      for (const b of m.maps) {
        const l = b.on ? lifts[b.on - 1] : null;
        const c = insideBody(b, px, py, pz - (l ? l.mid + l.tilt * py : 0), g, 16);
        if (c) body.push(this.pushedBy(q, c.d, [-c.n[0], -c.n[1], -c.n[2]], -1 - b.on, c.part, this.ground.kind(q.s)));
      }
    }
    hits.forEach((h, i) => {
      h.sort((a, b) => b.d - a.d);
      let n = 0;
      for (const { d, n: v, q, side, surf } of h) {
        if (n >= 3) break;
        const c = this.pushedBy(q, d, v, side ? -1 : i, -1, surf);
        let old = false;
        for (let k = 0; k < contacts.length && !old; k++) {
          const o = contacts[k];
          if (k < own && o.who !== i) continue;
          old = o.nx * c.nx + o.ny * c.ny + o.nz * c.nz > 0.95 && (o.depth > d - 0.4 || Math.hypot(o.px - c.px, o.py - c.py, o.pz - c.pz) < 12);
        }
        if (old) continue;
        contacts.push(c);
        n++;
      }
    });
    return body;
  }

  /** A contact at the edge point `q`, its normal `v` in the vehicle's frame. */
  private pushedBy(q: Ridge, depth: number, v: readonly number[], who: number, part: number, surf: Surface): Contact {
    const { R } = this;
    return {
      key: 0, who, part, px: q.x, py: q.y, pz: q.z, depth, surf,
      nx: R[0] * v[0] + R[3] * v[1] + R[6] * v[2], ny: R[1] * v[0] + R[4] * v[1] + R[7] * v[2], nz: R[2] * v[0] + R[5] * v[1] + R[8] * v[2],
    };
  }

  // ---------------------------------------------------------------- contacts of the body

  private touchBody(found: Contact[]): void {
    const { R, m } = this;
    const lift = (p: HullPoint): number => {
      if (!p.on) return 0;
      const [l, r] = this.axleTravel(p.on === 1);
      return p.k * ((l + r) / 2 + ((l - r) / 2) * Math.max(-1.2, Math.min(1.2, p.y / (p.on === 1 ? m.rig.front! : m.rig.rear!).half)));
    };
    for (const t of m.hull) {
      const slack = t.on ? 1.2 * Math.max(...this.axleTravel(t.on === 1).map(Math.abs)) : 0;
      const o = this.arm(t.c);
      const [ex, ey, ez] = [0, 1, 2].map((i) => Math.abs(R[i]) * t.e[0] + Math.abs(R[3 + i]) * t.e[1] + Math.abs(R[6 + i]) * (t.e[2] + slack));
      const x = this.x + o[0], y = this.y + o[1];
      if (this.z + o[2] - ez > this.highest(x - ex - 6, y - ey - 6, x + ex + 6, y + ey + 6) + 1) continue;
      for (const p of t.pts) this.touchPoint(found, [p.x, p.y, p.z + lift(p)], -1 - p.on, p.part, 0, null);
    }
    // the flanks of wheels and tracks: only what pushes them sideways, the ground under them is touchRoller's
    m.rollers.forEach((r, i) => {
      if (!r.flank.length) return;
      const { at, axis } = this.at[i];
      const a = [0, 1, 2].map((k) => R[k] * axis[0] + R[3 + k] * axis[1] + R[6 + k] * axis[2]) as [number, number, number];
      const o = this.arm(at), reach = r.r + (r.kind === 'track' ? m.base : r.w);
      const x = this.x + o[0], y = this.y + o[1];
      const top = this.highest(x - reach, y - reach, x + reach, y + reach);
      if (Math.abs(a[2]) < 0.5 && top < (this.near.length ? -50 : 1)) return;
      // the wheel's own ahead, level with the vehicle's floor
      const l = Math.hypot(axis[0], axis[1]) || 1;
      const f = [axis[1] / l, -axis[0] / l, 0];
      const u = [f[1] * axis[2], -f[0] * axis[2], f[0] * axis[1] - f[1] * axis[0]];
      const q = this.travel[i];
      for (const p of r.flank) {
        const v = [0, 1, 2].map((k) => at[k] + axis[k] * p.off + f[k] * p.u + u[k] * p.v);
        v[2] += q;
        this.touchPoint(found, v, -1, -1, p.off < 0 ? 1 : -1, a);
      }
      // lying on its side it has no tread on the ground: its tread meets the walls all round
      if (r.kind === 'wheel' && Math.hypot(a[0], a[1]) < 0.45) for (const d of r.discs) for (let k = 0; k < 16; k++) {
        const c = d.r * Math.cos((k * Math.PI) / 8), s = d.r * Math.sin((k * Math.PI) / 8);
        const v = [0, 1, 2].map((j) => at[j] + axis[j] * d.off + f[j] * c + u[j] * s);
        v[2] += q;
        this.touchPoint(found, v, -1, -1, 0, null);
      }
    });
    if (!found.length) return;
    found.sort((a, b) => b.depth - a.depth);
    const kept: Contact[] = [];
    for (const c of found) {
      if (kept.length >= 10) break;
      if (kept.some((k) => Math.hypot(k.px - c.px, k.py - c.py, k.pz - c.pz) < 26)) continue;
      kept.push(c);
    }
    this.contacts.push(...kept);
  }

  /** Not lower than the ground in this rectangle. */
  private highest(x0: number, y0: number, x1: number, y1: number): number {
    return this.near.length ? this.ground.maxOver(x0, y0, x1, y1) : 0;
  }

  /**
   * A point of the vehicle (its own frame) against the ground. `axis` (world) with `side`: a point of a roller's
   * flank, which counts only when it is pushed back along that axis.
   */
  private touchPoint(found: Contact[], v: readonly number[], who: number, part: number, side: number, axis: [number, number, number] | null): void {
    const o = this.arm(v);
    const x = this.x + o[0], y = this.y + o[1], z = this.z + o[2];
    const h = this.height(x, y);
    if (h - z < -0.4) return;
    const c = this.outOf(x, y, z, h);
    // (a wheel that leans over far meets a wall with its rim first)
    if (axis && side * (c[0] * axis[0] + c[1] * axis[1] + c[2] * axis[2]) < (Math.abs(axis[2]) > 0.5 && Math.abs(c[2]) < 0.3 ? 0.2 : 0.55)) return;
    found.push({ key: 0, who, part, nx: c[0], ny: c[1], nz: c[2], px: x, py: y, pz: z, depth: c[3], surf: this.surfaceAt(x, y) });
  }

  private axleTravel(front: boolean): [number, number] {
    let l = 0, r = 0;
    this.m.rollers.forEach((q, i) => {
      if (q.front !== front) return;
      if (q.side > 0) l = this.travel[i];
      else r = this.travel[i];
    });
    return [l, r];
  }

  /** Where the ground `k` mm around (x, y) lies under `z`: the middle of those directions, null when nowhere or all round. */
  private freeWay(x: number, y: number, z: number, k: number): [number, number] | null {
    let sx = 0, sy = 0, n = 0;
    for (const [dx, dy] of ROSE) if (this.height(x + dx * k, y + dy * k) < z) {
      sx += dx;
      sy += dy;
      n++;
    }
    const l = Math.hypot(sx, sy);
    return n && n < ROSE.length && l > 0.5 ? [sx / l, sy / l] : null;
  }

  /** The shortest way out of the ground for a point `z` under its height `h`: normal and depth. */
  private outOf(x: number, y: number, z: number, h: number): [number, number, number, number] {
    const e = 3;
    const hx0 = this.height(x - e, y), hx1 = this.height(x + e, y), hy0 = this.height(x, y - e), hy1 = this.height(x, y + e);
    const pen = h - z;
    const rough = Math.max(hx0, hx1, hy0, hy1, h) - Math.min(hx0, hx1, hy0, hy1, h);
    if (rough < 7) {
      const nx = (hx0 - hx1) / (2 * e), ny = (hy0 - hy1) / (2 * e);
      const l = Math.hypot(nx, ny, 1);
      if (pen < 4) return [nx / l, ny / l, 1 / l, pen / l];
    }
    for (let k = 1.5; k < Math.min(pen, 60); k *= 1.7) {
      const free = this.freeWay(x, y, z, k);
      if (!free) continue;
      let a = 0, b = k;
      for (let i = 0; i < 5; i++) {
        const c = (a + b) / 2;
        if (this.height(x + free[0] * c, y + free[1] * c) < z) b = c;
        else a = c;
      }
      return [free[0], free[1], 0, b];
    }
    // over an edge: across the body's own face
    const R = this.R;
    if (rough >= 7 && R[8] > 0.4) return [R[6], R[7], R[8], pen * R[8]];
    return [0, 0, 1, pen];
  }

  // ---------------------------------------------------------------- the solver's lines

  private row(): Row {
    const r = (this.rows[this.n] ??= new Row());
    this.n++;
    r.nx = r.ny = r.nz = r.wx = r.wy = r.wz = r.ix = r.iy = r.iz = 0;
    r.nd = 0;
    r.gamma = r.bias = r.lam = r.mu = r.key = 0;
    r.lo = -Infinity;
    r.hi = Infinity;
    r.of = -1;
    r.pair = r.second = false;
    return r;
  }

  /** Direction (dx, dy, dz) at the world offset (ox, oy, oz) from the centre of gravity. */
  private along(r: Row, dx: number, dy: number, dz: number, ox: number, oy: number, oz: number): void {
    r.nx = dx;
    r.ny = dy;
    r.nz = dz;
    r.wx = oy * dz - oz * dy;
    r.wy = oz * dx - ox * dz;
    r.wz = ox * dy - oy * dx;
    // world inertia: R · I⁻¹ · Rᵀ
    const R = this.R, I = this.Iinv;
    const a = R[0] * r.wx + R[1] * r.wy + R[2] * r.wz, b = R[3] * r.wx + R[4] * r.wy + R[5] * r.wz, c = R[6] * r.wx + R[7] * r.wy + R[8] * r.wz;
    const u = I[0] * a + I[1] * b + I[2] * c, v = I[3] * a + I[4] * b + I[5] * c, w = I[6] * a + I[7] * b + I[8] * c;
    r.ix = R[0] * u + R[3] * v + R[6] * w;
    r.iy = R[1] * u + R[4] * v + R[7] * w;
    r.iz = R[2] * u + R[5] * v + R[8] * w;
  }

  private dof(r: Row, i: number, c: number): void {
    r.d[r.nd] = i;
    r.c[r.nd++] = c;
  }

  private seal(r: Row): void {
    let k = (r.nx * r.nx + r.ny * r.ny + r.nz * r.nz) / this.massB + r.wx * r.ix + r.wy * r.iy + r.wz * r.iz;
    for (let i = 0; i < r.nd; i++) k += r.c[i] * r.c[i] * this.gi[r.d[i]];
    r.k = k;
  }

  private soft(r: Row, k: number, c: number, gap: number, h: number): void {
    r.gamma = 1 / (h * (c + h * k));
    r.bias = gap * h * k * r.gamma;
  }

  private push(r: Row, l: number): void {
    if (!l) return;
    const m = l / this.massB;
    this.vx += r.nx * m;
    this.vy += r.ny * m;
    this.vz += r.nz * m;
    this.ox += r.ix * l;
    this.oy += r.iy * l;
    this.oz += r.iz * l;
    for (let i = 0; i < r.nd; i++) this.gv[r.d[i]] += r.c[i] * this.gi[r.d[i]] * l;
  }

  private rate(r: Row): number {
    let v = r.nx * this.vx + r.ny * this.vy + r.nz * this.vz + r.wx * this.ox + r.wy * this.oy + r.wz * this.oz;
    for (let i = 0; i < r.nd; i++) v += r.c[i] * this.gv[r.d[i]];
    return v;
  }

  private solve(r: Row): void {
    if (r.k + r.gamma <= 0) return;
    if (r.of >= 0) {
      r.hi = r.mu * this.rows[r.of].lam;
      r.lo = -r.hi;
    }
    const want = r.lam - (this.rate(r) + r.bias + r.gamma * r.lam) / (r.k + r.gamma);
    const l = want < r.lo ? r.lo : want > r.hi ? r.hi : want;
    this.push(r, l - r.lam);
    r.lam = l;
  }

  /** Friction along and across together: their sum stays in the circle. */
  private solvePair(a: Row, b: Row): void {
    const max = a.mu * this.rows[a.of].lam;
    let la = a.lam - (this.rate(a) + a.gamma * a.lam) / (a.k + a.gamma);
    this.push(a, la - a.lam);
    a.lam = la;
    let lb = b.lam - this.rate(b) / b.k;
    const s = Math.hypot(la, lb);
    if (s > max) {
      const f = s > 1e-12 ? max / s : 0;
      la *= f;
      lb *= f;
    }
    this.push(a, la - a.lam);
    this.push(b, lb - b.lam);
    a.lam = la;
    b.lam = lb;
  }

  /** The impulse this line ended the last step with: a good first guess for the next one. */
  private kept(key: number, h: number): number {
    return ((this.warm.get(key) ?? 0) * h) / this.warmH;
  }

  private rowsOfMotors(h: number, input: DriveInput): void {
    this.m.motors.forEach((mo, i) => {
      const u = this.demand(mo, input);
      const r = this.row();
      let v = 0;
      for (const s of mo.shafts) {
        this.dof(r, s, 1 / mo.shafts.length);
        v += this.gv[s] / mo.shafts.length;
      }
      this.seal(r);
      if (input.brake || Math.abs(u) < 0.02) {
        const f = input.brake ? Math.max(mo.force * 0.8, Math.min(mo.force * 3, (this.m.mass * G * 0.5) / this.m.motors.length)) : mo.hold;
        r.hi = f * h;
        r.lo = -r.hi;
      } else {
        // `u` is how fast the driver wants to go: at a crawl he still gives the motor all it needs to pull
        r.gamma = (Math.abs(u) * mo.speed) / (mo.force * h);
        r.bias = -u * mo.speed;
        // a throttle let go a little lets the car run on, it does not brake it
        if (u * v > 0 && Math.abs(v) > Math.abs(u * mo.speed)) {
          const f = Math.max(mo.hold, mo.force * 0.12) * h;
          r.lo = u > 0 ? -f : 0;
          r.hi = u > 0 ? 0 : f;
        }
      }
      r.key = 1 + i;
      r.lam = Math.max(r.lo, Math.min(r.hi, this.kept(r.key, h)));
    });
    for (const l of this.m.locks) {
      const r = this.row();
      for (const s of l.a) this.dof(r, s, 1 / l.a.length);
      for (const s of l.b) this.dof(r, s, -1 / l.b.length);
      this.seal(r);
    }
  }

  private rowsOfSprings(h: number): void {
    const S = this.m.shafts.length, R = this.R;
    this.m.rollers.forEach((w, i) => {
      const s = w.susp;
      if (!s) return;
      const o = this.arm(this.at[i].at);
      const q = this.travel[i];
      const r = this.row();
      this.along(r, -R[6], -R[7], -R[8], o[0], o[1], o[2]);
      this.dof(r, S + i, 1);
      this.seal(r);
      this.soft(r, s.k, s.c, q + s.load / s.k, h);
      r.key = 16 + i;
      r.lam = this.kept(r.key, h);
      // the stops at either end of the travel
      for (const [gap, d] of [[q + s.down, 1], [s.up - q, -1]] as const) {
        if (gap > 3) continue;
        const e = this.row();
        this.along(e, -R[6] * d, -R[7] * d, -R[8] * d, o[0], o[1], o[2]);
        this.dof(e, S + i, d);
        this.seal(e);
        e.lo = 0;
        e.bias = Math.max(-300, gap > 0 ? gap / h : (0.2 * gap) / h);
      }
    });
  }

  private rowsOfContact(c: Contact, h: number): void {
    const { m, R } = this;
    const S = m.shafts.length;
    const ox = c.px - this.x, oy = c.py - this.y, oz = c.pz - this.z;
    const w = c.who >= 0 ? m.rollers[c.who] : null;
    // a sprung wheel or an axle takes what comes along the vehicle's Z, the body the rest
    const carriers: [number, number][] = [];
    if (w?.susp) carriers.push([S + c.who, 1]);
    else if (c.who < -1) {
      const y = R[3] * ox + R[4] * oy + R[5] * oz + m.cg[1];
      m.rollers.forEach((r, i) => {
        if (r.front === (c.who === -2) && r.susp) carriers.push([S + i, Math.max(0, Math.min(1, 0.5 + (r.side * y) / (2 * Math.abs(r.y))))]);
      });
    }
    const dir = (r: Row, x: number, y: number, z: number) => {
      const along = carriers.length ? x * R[6] + y * R[7] + z * R[8] : 0;
      this.along(r, x - along * R[6], y - along * R[7], z - along * R[8], ox, oy, oz);
      for (const [d, k] of carriers) if (k) this.dof(r, d, along * k);
    };
    const n = this.row();
    dir(n, c.nx, c.ny, c.nz);
    this.seal(n);
    n.lo = 0;
    const at = this.n - 1;
    if (c.depth <= 0) n.bias = -c.depth / h;
    else {
      const load = w ? w.load : m.mass * G * 0.5;
      const give = w ? Math.max(0.2, Math.min(0.6, w.r * 0.012)) : 0.3;
      const k = (load / (w && w.kind !== 'drum' ? 2 : 1) / give) * (1 + (c.depth / (4 * give)) ** 2);
      this.soft(n, k, 2 * (w ? 0.45 : 0.9) * Math.sqrt((k * load) / G / 2), -c.depth, h);
      n.bias = Math.max(-500, n.bias);
    }
    n.key = c.key ? 1024 + c.key * 4 : 0;
    n.lam = n.key ? Math.max(0, this.kept(n.key, h)) : 0;

    const g = SURFACE[c.surf];
    // along the wheel's plane (or the vehicle for the body), and across
    let ax = R[3], ay = R[4], az = R[5];
    if (w) {
      const a = this.at[c.who].axis;
      ax = R[0] * a[0] + R[3] * a[1] + R[6] * a[2];
      ay = R[1] * a[0] + R[4] * a[1] + R[7] * a[2];
      az = R[2] * a[0] + R[5] * a[1] + R[8] * a[2];
    }
    let tx = ay * c.nz - az * c.ny, ty = az * c.nx - ax * c.nz, tz = ax * c.ny - ay * c.nx;
    // a screw pushes along its own axis, whichever side of it touches
    if (w?.kind === 'drum') {
      const e = R[0] * c.nx + R[1] * c.ny + R[2] * c.nz;
      if (Math.abs(e) < 0.95) [tx, ty, tz] = [R[0] - e * c.nx, R[1] - e * c.ny, R[2] - e * c.nz];
    }
    let l = Math.hypot(tx, ty, tz);
    if (l < 0.2) {
      tx = 0;
      ty = -c.nz;
      tz = c.ny;
      l = Math.hypot(ty, tz) || 1;
      if (l < 0.2) ty = 1;
    }
    tx /= l;
    ty /= l;
    tz /= l;
    const sx = c.ny * tz - c.nz * ty, sy = c.nz * tx - c.nx * tz, sz = c.nx * ty - c.ny * tx;
    const a = this.row(), b = this.row();
    a.of = b.of = at;
    if (w?.kind === 'drum') {
      // the blade's edge on the ground: it holds across itself and slides along itself (its thread: right on
      // the left drum, left on the right one)
      const p = w.pitch, e = 1 / Math.hypot(1, p), hand = w.screw!.hand;
      dir(a, (tx - hand * p * sx) * e, (ty - hand * p * sy) * e, (tz - hand * p * sz) * e);
      this.dof(a, w.shaft, -p * e);
      dir(b, (p * tx + hand * sx) * e, (p * ty + hand * sy) * e, (p * tz + hand * sz) * e);
      this.dof(b, w.shaft, e);
      const bite = SOFT.has(c.surf);
      a.mu = c.surf === 'ice' ? 0.35 : bite ? 0.85 : g.mu * 0.8;
      b.mu = c.surf === 'ice' ? 0.05 : c.surf === 'snow' ? 0.08 : bite ? 0.2 : 0.13;
    } else {
      dir(a, tx, ty, tz);
      if (w) this.dof(a, w.shaft, -1);
      dir(b, sx, sy, sz);
      a.mu = w ? g.mu * (w.grip[c.surf] ?? 1) : g.body;
      a.pair = b.second = true;
      // sand gives way under a pulling wheel: the harder it pulls, the more it slips
      if (w && c.surf === 'sand') a.gamma = ((w.kind === 'track' ? 0.1 : 0.3) * Math.abs(this.gv[w.shaft])) / (0.5 * a.mu * w.load * h);
      this.seal(a);
      // sliding holds a little less than rolling
      if (w && Math.abs(this.rate(a)) > 400) a.mu *= 0.9;
    }
    this.seal(a);
    this.seal(b);
    if (n.key) {
      a.key = n.key + 1;
      b.key = n.key + 2;
      a.lam = this.kept(a.key, h);
      b.lam = this.kept(b.key, h);
    }
  }

  /** Rolling resistance in the wheels, the sand and the pile in front of them. */
  private rowsOfDrag(h: number): void {
    const { m, R } = this;
    m.rollers.forEach((w, i) => {
      const N = this.pressed[i];
      if (N <= 0) return;
      const { at, axis } = this.at[i];
      const o = this.arm(at);
      const surf = this.surfaceAt(this.x + o[0], this.y + o[1]);
      const r = this.row();
      this.dof(r, w.shaft, 1);
      this.seal(r);
      r.hi = SURFACE[surf].roll * (w.kind === 'track' ? 2 : 1) * N * h;
      r.lo = -r.hi;
      if (!SOFT.has(surf)) return;
      // pushing sand aside: the rut's cross-section times the pressure it takes
      const z = this.sink[i];
      const face = w.kind === 'drum' ? w.r : w.w;
      const f = surf === 'sand' ? 0.35 * SAND_K * face * z * z : 0.08 * N;
      const ax = R[0] * axis[0] + R[3] * axis[1] + R[6] * axis[2], ay = R[1] * axis[0] + R[4] * axis[1] + R[7] * axis[2];
      const l = Math.hypot(ax, ay) || 1;
      const s = this.row();
      this.along(s, ay / l, -ax / l, 0, o[0], o[1], 0);
      this.seal(s);
      s.hi = Math.min(f, 0.5 * N) * h;
      s.lo = -s.hi;
      // sideways the whole flank pushes
      const t = this.row();
      this.along(t, ax / l, ay / l, 0, o[0], o[1], 0);
      this.seal(t);
      t.hi = (w.kind === 'drum' ? 0.55 * N : Math.min(0.35 * N, f)) * h;
      t.lo = -t.hi;
    });
  }

  /** After the solve: the load on every wheel, the ruts, what holds the vehicle. */
  private read(first: number, h: number): void {
    const { m } = this;
    const load = new Float64Array(m.rollers.length);
    const H = this.hold;
    const fade = 1 - h / 0.25;
    for (const [k, v] of H.hull) H.hull.set(k, v * fade);
    H.wall *= fade;
    H.blunt *= fade;
    let i = first;
    for (const c of this.contacts) {
      const n = this.rows[i];
      i += 3;
      if (c.who >= 0) {
        load[c.who] += n.lam / h;
        if (c.nz < 0.55) H.wall += (n.lam / h) * (h / 0.25);
      } else if (c.part >= 0) {
        H.hull.set(c.part, (H.hull.get(c.part) ?? 0) + n.lam / 0.25);
        if (c.nz < 0.7) H.blunt += n.lam / 0.25;
      }
    }
    m.rollers.forEach((w, k) => {
      const a = Math.min(1, h / 0.02);
      this.pressed[k] += (load[k] - this.pressed[k]) * a;
      const o = this.arm(this.at[k].at);
      const surf = this.surfaceAt(this.x + o[0], this.y + o[1]);
      const slip = Math.abs(this.ahead(w) - this.forward);
      if (surf === 'sand') {
        // a spinning wheel throws the sand out from under itself; rolling on it climbs out of its hole
        this.dig[k] = Math.max(0, Math.min(0.45 * w.r, this.dig[k] + h * (slip * 0.008 - (Math.abs(this.forward) * this.dig[k]) / (1.5 * w.r))));
        const area = w.kind === 'wheel' ? 0 : w.kind === 'track' ? w.w * m.base : w.w * w.r;
        const N = Math.max(0, this.pressed[k]);
        const z = area ? N / (area * SAND_K) + (w.kind === 'drum' ? 3 : 0) : ((1.5 * N) / (SAND_K * w.w * Math.sqrt(2 * w.r))) ** (2 / 3);
        const want = Math.min(0.55 * w.r, z + (w.kind === 'wheel' ? this.dig[k] : this.dig[k] * 0.2));
        this.sink[k] += (want - this.sink[k]) * Math.min(1, h / 0.06);
      } else {
        this.dig[k] = 0;
        this.sink[k] += ((GIVE[surf] ?? 0) - this.sink[k]) * Math.min(1, h / 0.06);
      }
    });
  }

  // ---------------------------------------------------------------- water

  private water(h: number): void {
    this.wet = 0;
    const pool = this.near.find((s) => s.water !== undefined);
    if (!pool) return;
    const level = pool.water!;
    const { m } = this;
    let drag = 0, spin = 0;
    const inPool = (x: number, y: number) => this.stationAt(x, y) === pool;
    for (const v of m.volumes) {
      const o = this.arm([v.x, v.y, v.z]);
      const x = this.x + o[0], y = this.y + o[1], z = this.z + o[2];
      const f = Math.max(0, Math.min(1, (level - z + v.half) / (2 * v.half)));
      if (!f || !inPool(x, y)) continue;
      const lift = WATER * G * v.v * f * h;
      this.vz += lift / m.mass;
      this.twist(o[1] * lift, -o[0] * lift, 0);
      const px = this.vx + this.oy * o[2] - this.oz * o[1], py = this.vy + this.oz * o[0] - this.ox * o[2], pz = this.vz + this.ox * o[1] - this.oy * o[0];
      const d = 0.5 * WATER * 0.8 * Math.cbrt(v.v) ** 2 * f * (Math.hypot(px, py, pz) + 60);
      drag += d;
      spin += d * (o[0] * o[0] + o[1] * o[1] + o[2] * o[2]);
    }
    if (!drag) return;
    const k = 1 / (1 + (drag * h) / m.mass);
    this.vx *= k;
    this.vy *= k;
    this.vz *= k;
    const I = (m.inertia[0] + m.inertia[4] + m.inertia[8]) / 3;
    const ks = 1 / (1 + (spin * h) / I);
    this.ox *= ks;
    this.oy *= ks;
    this.oz *= ks;
    // turning wheels paddle, screws drive
    m.rollers.forEach((w, i) => {
      const o = this.arm(this.at[i].at);
      const f = Math.max(0, Math.min(1, (level - (this.z + o[2]) + w.r) / (2 * w.r)));
      if (!f || !inPool(this.x + o[0], this.y + o[1])) return;
      const slip = this.ahead(w) - this.forward;
      const area = w.kind === 'drum' ? 2.2 * Math.PI * w.r * w.r : w.w * w.r * 0.35;
      const max = 0.4 * Math.abs(slip) * m.mass / m.rollers.length / h;
      const F = Math.sign(slip) * Math.min(max, 0.5 * WATER * area * f * slip * slip);
      const R = this.R;
      const j = (F * h) / m.mass;
      this.vx += R[0] * j;
      this.vy += R[1] * j;
      this.vz += R[2] * j;
      const fx = R[0] * F * h, fy = R[1] * F * h, fz = R[2] * F * h;
      this.twist(o[1] * fz - o[2] * fy, o[2] * fx - o[0] * fz, o[0] * fy - o[1] * fx);
    });
    const e = this.arm([0, 0, m.wetZ]);
    if (inPool(this.x + e[0], this.y + e[1])) this.wet = Math.max(0, level - (this.z + e[2]));
  }

  /** An impulse of torque, world axes. */
  private twist(x: number, y: number, z: number): void {
    const R = this.R, I = this.Iinv;
    const a = R[0] * x + R[1] * y + R[2] * z, b = R[3] * x + R[4] * y + R[5] * z, c = R[6] * x + R[7] * y + R[8] * z;
    const u = I[0] * a + I[1] * b + I[2] * c, v = I[3] * a + I[4] * b + I[5] * c, w = I[6] * a + I[7] * b + I[8] * c;
    this.ox += R[0] * u + R[3] * v + R[6] * w;
    this.oy += R[1] * u + R[4] * v + R[7] * w;
    this.oz += R[2] * u + R[5] * v + R[8] * w;
  }

  // ---------------------------------------------------------------- what the driver is told

  /** Stretches passed, and whether it is stuck. */
  private watch(h: number, input: DriveInput): void {
    const o = this.origin();
    for (const s of this.near) {
      const [u, v] = Terrain.local(s, o[0], o[1]);
      const before = this.zoneU.get(s);
      this.zoneU.set(s, u);
      if (before === undefined) continue;
      for (const z of s.zones) {
        const across = v > z.v0 && v < z.v1;
        const side = this.zoneIn.get(z) ?? 0;
        if (!across || (this.R[8] < 0.3 && !this.rides())) this.zoneIn.set(z, 0);
        else if (before < z.u0 && u >= z.u0) this.zoneIn.set(z, 1);
        else if (before > z.u1 && u <= z.u1 && z.both) this.zoneIn.set(z, -1);
        else if ((side === 1 && u >= z.u1) || (side === -1 && u <= z.u0)) {
          this.zoneIn.set(z, 0);
          if (!this.passed.includes(z.label)) this.passed.push(z.label);
        } else if (u < z.u0 || u > z.u1) this.zoneIn.set(z, 0);
      }
    }
    const pushing = !input.brake && this.m.motors.some((mo) => Math.abs(this.demand(mo, input)) > 0.1 * input.limit);
    this.stuckFor = pushing ? this.stuckFor + h : 0;
    const across = Math.abs(this.vy * Math.cos(this.heading) - this.vx * Math.sin(this.heading));
    this.aside = input.crab && !input.throttle && !input.steer && across < 60 ? this.aside + h : 0;
    // a new count from every place it gets to
    if (Math.hypot(this.x - this.stuckAt.x, this.y - this.stuckAt.y) > 25 || Math.abs(Math.sin(this.heading - this.stuckAt.a)) > 0.2) {
      this.stuckAt = { x: this.x, y: this.y, a: this.heading };
      this.stuckFor = 0;
    }
  }

  /** What an overturned vehicle lies on, when it is a part of the body. */
  private lies(): string {
    const [k] = [...this.hold.hull].sort((a, b) => b[1] - a[1])[0] ?? [-1];
    const name = this.R[8] < -0.5 && k >= 0 ? `, лежит на «${this.m.partNames[k].replace(/ \(.*\)$/, '')}»` : '';
    return `Перевернулась${name}: R — поставить на колёса`;
  }

  private why(): StuckWhy {
    const { m } = this;
    if (this.R[8] < 0.3 && !this.rides()) return { text: this.lies() };
    if (this.aside > 1 && this.bites()) return { text: 'В рыхлом лопасти зарываются: боком едет только по твёрдому' };
    if (this.stuckFor < 1.4) return null;
    const W = m.mass * G;
    let part = -1, most = 0, hull = 0;
    for (const [k, v] of this.hold.hull) {
      hull += v;
      if (v > most) {
        most = v;
        part = k;
      }
    }
    if (hull > 0.12 * W && part >= 0) {
      const name = `«${m.partNames[part].replace(/ \(.*\)$/, '')}»`;
      return { text: this.hold.blunt > 0.5 * hull ? `Держит корпус: ${name} упирается в кромку` : `Держит корпус: ${name} лежит на препятствии` };
    }
    const word = m.type === 'tank' ? 'гусеницы' : m.type === 'screw' ? 'шнеки' : 'колёса';
    const driven = m.rollers.filter((r) => m.motors.some((q) => q.shafts.includes(r.shaft)));
    const idx = driven.map((r) => m.rollers.indexOf(r));
    const load = idx.reduce((s, i) => s + this.pressed[i], 0);
    if (load < 0.15 * W) return { text: this.stationAt(this.x, this.y)?.water !== undefined ? `Всплыла: ${word} не достают дна` : `Ведущие ${word} висят в воздухе` };
    const spin = idx.some((i) => Math.abs(this.gv[m.rollers[i].shaft]) > 0.12 * m.motors[0].speed * this.last.limit);
    if (this.near.some((s) => s.surface === 'sand') && spin && Math.max(...idx.map((i) => this.sink[i])) > 0.3 * m.rollers[0].r) return { text: `${word[0].toUpperCase()}${word.slice(1)} зарылись в песок: сдайте назад` };
    if (this.hold.wall > 0.06 * W) {
      const r = Math.min(...m.rollers.map((q) => (q.kind === 'track' ? q.circles[q.circles.length - 1].z : q.r)));
      return { text: spin ? `Не хватает сцепления заехать: ${word} буксуют у кромки` : `Упёрлась в кромку: ${m.type === 'tank' ? 'ось ленивца' : m.type === 'screw' ? 'ось шнека' : 'радиус колеса'} ${Math.round(r)} мм` };
    }
    if (spin) return { text: `Не хватает сцепления: ${word} буксуют` };
    return { text: 'Не хватает тяги: моторы стоят под нагрузкой' };
  }

  info(): DriveInfo {
    const R = this.R;
    const deg = 180 / Math.PI;
    const o = this.origin();
    const st = this.ground.stationAt(o[0], o[1]);
    const surf = this.ground.kind(st);
    return {
      speed: (this.forward * 3.6) / 1000,
      pitch: Math.asin(Math.max(-1, Math.min(1, R[2]))) * deg,
      roll: Math.asin(Math.max(-1, Math.min(1, R[5]))) * deg,
      surface: st?.water !== undefined && st.h(...Terrain.local(st, o[0], o[1])) < st.water ? 'вода' : SURFACE_NAME[surf],
      station: st,
      wet: this.wet,
      passed: this.passed,
      stuck: this.why(),
      over: R[8] < 0.3,
    };
  }
}

function invert3(a: number[]): number[] {
  const [A, B, C, D, E, F, H, J, K] = a;
  const p = E * K - F * J, q = F * H - D * K, r = D * J - E * H;
  const d = A * p + B * q + C * r;
  return [p, C * J - B * K, B * F - C * E, q, A * K - C * H, C * D - A * F, r, B * H - A * J, A * E - B * D].map((v) => v / d);
}
