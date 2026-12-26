import { wheelAngle } from '../assembly/check';
import { solveSteer } from '../assembly/linkage';
import { apply, type Mat4 } from '../cad/transform';
import { motorChannels } from '../model/catalog/boards';
import { axleMotors, wheelsOf, wishboned, type Config } from '../model/config';
import { beltSpec, sprocketPitchR, type Circle2 } from '../parts/tracks';
import { buildRig, turnAbout, type DriveAsm, type DrivePart, type Rig, type RigRoller, type V3 } from './rig';

/**
 * The vehicle as the test drive sees it, taken from the assembly: masses, wheels (or tracks, or drums),
 * motors, springs, and the points of the body that can touch the ground.
 * Units: mm, kg, s; so a force is in mN (kg·mm/s²) and 1 N/mm of a spring is 1000.
 */

export const G = 9810;

/** What the steering keys mean: a steering servo, two sides at different speeds, two screw drums. */
export type DriveKind = 'car' | 'tank' | 'screw';

export interface RollerSpec extends RigRoller {
  /** width on the ground */
  w: number;
  /** side outline, vehicle frame XZ (a wheel: its one circle) */
  circles: Circle2[];
  /** index of the speed it turns with (`DriveModel.shafts`) */
  shaft: number;
  /** turns with the steering: index into `asm.steer` */
  steer: number;
  /** drum: how far it moves the vehicle per mm of its rim, and its outer radius (`r`) */
  pitch: number;
  /** suspended: spring rate, damping, travel up and down, static load, own mass */
  susp: { k: number; c: number; up: number; down: number; load: number; mass: number } | null;
  /** static load, mN */
  load: number;
  grip: Record<string, number>;
}

/** Things that turn together: `mass` = their inertia at the rolling surface, kg. */
export interface ShaftSpec { mass: number; side: 1 | -1 | 0 }

export interface MotorDrive {
  /** the shafts it turns (more than one: through a differential) */
  shafts: number[];
  /** force at the surface when stalled, and the speed there without load */
  force: number;
  speed: number;
  /** what holds the shafts with the throttle released */
  hold: number;
  side: 1 | -1 | 0;
  /** the thread of the screw it turns, 0 = not a screw */
  hand: 1 | -1 | 0;
}

/** A point of the body or an axle that can touch: `on` 0 = body, 1 = front axle, 2 = rear axle. */
export interface HullPoint { x: number; y: number; z: number; part: number; on: 0 | 1 | 2 }
export interface HullTile { x0: number; x1: number; y0: number; y1: number; z: number; pts: HullPoint[]; on: 0 | 1 | 2 }

export interface DriveModel {
  kind: DriveKind;
  type: Config['type'];
  mass: number;
  /** vehicle frame */
  cg: V3;
  /** inertia about the centre of gravity, row-major 3×3, kg·mm² */
  inertia: number[];
  rollers: RollerSpec[];
  shafts: ShaftSpec[];
  motors: MotorDrive[];
  /** pairs of shaft groups held at one speed (4×4 with differentials: front and rear) */
  locks: { a: number[]; b: number[] }[];
  steer: {
    /** lock to the left and right, inner wheel, deg */
    left: number;
    right: number;
    /** wheels' turning speed, deg/s */
    rate: number;
    pivots: { p: V3; axis: V3; side: 1 | -1 }[];
    /** angle of the left and the right wheel at every whole degree of the inner one, from -90 */
    wheel: { l: number; r: number }[];
  } | null;
  /** lower outline of the body, in tiles; the points of its whole shell, for lying on a side or upside down */
  hull: HullTile[];
  shell: HullPoint[];
  partNames: string[];
  /** volumes that float or drag in water */
  volumes: { x: number; y: number; z: number; v: number; half: number }[];
  /** lowest electronics (battery, boards, servo): water above it is trouble */
  wetZ: number;
  topSpeed: number;
  turnRadius: number | null;
  /** wheelbase, or the length on the ground */
  base: number;
  /** four screws, the threads crossed: they turn it on the spot on any ground */
  crossed: boolean;
  /** and a motor channel for each: it drives sideways too */
  crab: boolean;
  rig: Rig;
}

const FILL = 0.5; // walls and infill of a printed part against its solid volume
const DENSITY: Record<string, number> = { PLA: 1.24, PETG: 1.27, ABS: 1.04, ASA: 1.07, TPU: 1.21 };
const BOUGHT: Record<string, number> = { steel: 7.8, alu: 2.7, brass: 8.5, pcb: 1.6, motor: 4, battery: 2.2, servo: 1.6, dark: 1.3, rubber: 1.2, tpu: 1.2 };

/** Peak mechanical power of a motor of this kind, W: no catalog gives it, its mass tells it closely enough. */
function motorPower(c: Config): number {
  const m = c.motor.mass;
  switch (c.motor.kind) {
    case 'brushless': return 2 * m;
    case 'n20': return 0.04 * m;
    case 'tt': return 0.016 * m;
    default: return (m < 30 ? 0.25 : m < 60 ? 0.45 : 0.6) * m;
  }
}

/** Grip of a tread on each surface against plain rubber (see SURFACE in sim.ts). */
const TREAD: Record<Config['wheels']['tread'], Record<string, number>> = {
  slick: { floor: 1.05, snow: 0.8, sand: 0.7, bottom: 0.8, stone: 0.95, carpet: 0.95 },
  knobby: { floor: 0.95, snow: 1.25, sand: 1.05, bottom: 1.05 },
  crawler: { floor: 1.05, snow: 1.2, sand: 1, stone: 1.2, wood: 1.1 },
  chevron: { floor: 0.95, snow: 1.3, sand: 1.15, bottom: 1.1 },
};

const CELL = 12;
const TILE = 4;

export function buildDriveModel(cfg: Config, asm: DriveAsm, parts: Map<string, DrivePart>, limit?: { left: number; right: number } | null): DriveModel {
  const kind: DriveKind = cfg.type === 'tank' || cfg.type === 'skid' ? 'tank' : cfg.type === 'screw' ? 'screw' : 'car';
  const mid = (p: DrivePart): V3 => [(p.min[0] + p.max[0]) / 2, (p.min[1] + p.max[1]) / 2, (p.min[2] + p.max[2]) / 2];
  const rolling = new Set(asm.rolling);
  const count = new Map<string, number>();
  for (const q of asm.instances) count.set(q.part, (count.get(q.part) ?? 0) + 1);

  // ---- mass of every instance, kg
  const massOf = (p: DrivePart): number => {
    const n = count.get(p.id) ?? 1;
    if (p.role === 'print') return (p.volume * FILL * (DENSITY[p.material ?? 'PLA'] ?? 1.2)) / 1e6;
    if (p.id === 'motor') return cfg.motor.mass / 1000;
    if (p.id === 'servo') return cfg.servo.mass / 1000;
    if (p.id === 'battery') return (cfg.battery.mass * (cfg.battery.kind === 'cyl' ? cfg.battery.series * cfg.battery.parallel : 1)) / 1000 / n;
    return (p.volume * (BOUGHT[p.finish] ?? 1.3)) / 1e6;
  };
  const items = asm.instances.map((q) => {
    const p = parts.get(q.part)!;
    return { p, m: p ? massOf(p) : 0, at: p ? apply(q.m, mid(p)) : ([0, 0, 0] as V3), tf: q.m };
  });

  // ---- wheels, tracks or drums
  const rollers: RollerSpec[] = [];
  const base = { shaft: 0, steer: -1, pitch: 1, susp: null, load: 0 };
  let circles: Circle2[] = [];
  if (cfg.type === 'tank') {
    const t = cfg.tracks;
    const Rs = sprocketPitchR(t.sprocketTeeth, t.pitch);
    const rr = t.roadWheelD / 2;
    const bs = t.kind === 'belt' ? beltSpec(t.pitch, t.beltT, t.width, Rs, rr) : null;
    const at = (id: string) => items.filter((q) => q.p && q.p.id.startsWith(id) && q.at[1] > 0).map((q) => ({ x: q.tf[12], z: q.tf[14] })).sort((a, b) => a.x - b.x);
    // the track's centre line, as the assembly lays it (see the tank in assembly/build.ts)
    const lay = (rs: number, rw: number, ri: number): Circle2[] => [...at('sprocket').map((q) => ({ ...q, r: rs })), ...at('road-wheel').map((q) => ({ ...q, r: rw })), ...at('idler').map((q) => ({ ...q, r: ri }))];
    circles = bs ? lay(Rs + bs.e + bs.t / 2, rr + bs.toothH + bs.t / 2, Rs + bs.e + bs.t / 2) : lay(Rs + t.linkThickness / 2, rr + t.linkThickness / 2, Rs - 1 + t.linkThickness / 2);
    const out = bs ? bs.t / 2 + bs.grouserH : t.linkThickness / 2;
    for (const side of [1, -1] as const) rollers.push({
      ...base, kind: 'track', side, x: 0, y: (side * cfg.body.track) / 2, z: circles[0].z, r: circles[0].r, w: t.width, front: true, shaft: side > 0 ? 0 : 1,
      circles: circles.map((q) => ({ ...q, r: q.r + out })), grip: bs ? { floor: 1.05 } : { floor: 0.85, ice: 1.5 },
    });
  } else if (cfg.type === 'screw') {
    const a = cfg.augers;
    const R = a.d / 2 + a.bladeH;
    const drums = items.flatMap((q, inst) => (/^auger-[lr]$/.test(q.p?.id ?? '') ? [{ q, inst }] : [])).sort((p, o) => o.q.at[1] - p.q.at[1] || o.q.at[0] - p.q.at[0]);
    for (const { q, inst } of drums) {
      const L = q.p.max[2] - q.p.min[2];
      const e = Math.min(L / 2, R);
      rollers.push({
        ...base, kind: 'drum', side: q.at[1] > 0 ? 1 : -1, x: q.at[0], y: q.at[1], z: q.at[2], r: R, w: L, front: q.at[0] > -1, shaft: rollers.length, pitch: a.lead / (2 * Math.PI) / R,
        circles: [{ x: q.at[0] - L / 2 + e, z: q.at[2], r: R }, { x: q.at[0] + L / 2 - e, z: q.at[2], r: R }], grip: {}, screw: { inst, hand: q.p.id === 'auger-l' ? 1 : -1 },
      });
    }
  } else {
    asm.instances.forEach((q, k) => {
      if (!/^tyre/.test(q.part)) return;
      const { at, p } = items[k];
      const front = at[0] > 0;
      const w = wheelsOf(cfg, !front).wheels;
      rollers.push({
        ...base, kind: 'wheel', side: at[1] >= 0 ? 1 : -1, x: at[0], y: at[1], z: at[2], r: w.d / 2, w: Math.min(w.w, p.max[2] - p.min[2]), front,
        circles: [{ x: at[0], z: at[2], r: w.d / 2 }], steer: asm.steer.findIndex((g) => g.members.includes(k)), grip: TREAD[w.tread],
      });
    });
  }

  // ---- suspension
  const soft = cfg.suspension.kind !== 'rigid' && (cfg.type === 'truck' || cfg.type === 'crawler');
  const suspended = { front: soft || (wishboned(cfg) && !!asm.poses?.length), rear: soft };
  const rig = buildRig(cfg, asm, parts, rollers, suspended, circles);

  // ---- mass, centre of gravity, inertia (each part as a box)
  let mass = 0;
  const cg: V3 = [0, 0, 0];
  for (const q of items) {
    mass += q.m;
    for (let i = 0; i < 3; i++) cg[i] += q.m * q.at[i];
  }
  mass = Math.max(mass, 0.02);
  for (let i = 0; i < 3; i++) cg[i] /= mass;
  const I = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const q of items) {
    if (!q.p) continue;
    const s = q.p.max.map((v, i) => (v - q.p.min[i]) ** 2 / 12);
    const e = [0, 1, 2].map((i) => q.tf[i] ** 2 * s[0] + q.tf[4 + i] ** 2 * s[1] + q.tf[8 + i] ** 2 * s[2]); // variance along the vehicle's axes
    const d = [q.at[0] - cg[0], q.at[1] - cg[1], q.at[2] - cg[2]];
    const v = [e[0] + d[0] ** 2, e[1] + d[1] ** 2, e[2] + d[2] ** 2];
    I[0] += q.m * (v[1] + v[2]);
    I[4] += q.m * (v[0] + v[2]);
    I[8] += q.m * (v[0] + v[1]);
    I[1] -= q.m * d[0] * d[1];
    I[2] -= q.m * d[0] * d[2];
    I[5] -= q.m * d[1] * d[2];
  }
  I[3] = I[1];
  I[6] = I[2];
  I[7] = I[5];

  // ---- static loads: the moment balance along the car, halves across it
  const wheelsF = rollers.filter((r) => r.kind === 'wheel' && r.front), wheelsR = rollers.filter((r) => r.kind === 'wheel' && !r.front);
  const xF = wheelsF[0]?.x ?? 0, xR = wheelsR[0]?.x ?? 0;
  const shareF = xF > xR ? Math.max(0.1, Math.min(0.9, (cg[0] - xR) / (xF - xR))) : 0.5;
  for (const r of rollers) r.load = (mass * G * (r.kind === 'wheel' ? (r.front ? shareF : 1 - shareF) : 2 / rollers.length)) / 2;

  const partMass = (k: number) => items[k].m;
  for (const front of [true, false]) {
    if (!(front ? suspended.front : suspended.rear)) continue;
    const ax = front ? rig.front : rig.rear;
    const pair = front ? wheelsF : wheelsR;
    const steered = asm.steer.map((g) => g.members.reduce((s, k) => s + partMass(k), 0));
    for (const r of pair) {
      const own = ax ? [...ax.members].reduce((s, k) => s + partMass(k), 0) / 2 : (steered[r.steer] ?? 0.05) * 1.3;
      const s = cfg.suspension;
      const load = Math.max(200, r.load - own * G);
      const travel = Math.max(4, s.travel);
      const up = rig.wish && front ? rig.wish.bump : travel * 0.55, down = rig.wish && front ? rig.wish.droop : travel * 0.45;
      // a leaf pack stands about a third of its travel down; a shock beside the wheel has less leverage on an arm
      const rate = s.kind === 'leaf' && !(rig.wish && front) ? load / (travel * 0.4) : s.spring.rate * 1000 * (rig.wish && front ? 0.45 : 0.85);
      const k = Math.max(rate, load / (up * 2 + 4));
      // (`load` is set below, once all the sprung weight is known)
      r.susp = { k, c: 2 * (s.kind === 'leaf' ? 0.22 : 0.32) * Math.sqrt((k * load) / G), up: Math.max(1, up), down: Math.max(1, down), load, mass: Math.max(own, mass * 0.02) };
    }
  }

  const sprung = mass - rollers.reduce((s, r) => s + (r.susp?.mass ?? 0), 0);
  for (const r of rollers) if (r.susp) r.susp.load = (sprung * G * (r.front ? shareF : 1 - shareF)) / 2;

  // ---- what turns together, and the motors
  const shafts: ShaftSpec[] = [];
  const motors: MotorDrive[] = [];
  const locks: DriveModel['locks'] = [];
  const spinMass = (r: RollerSpec): number => {
    if (r.kind === 'track') return items.filter((q) => q.p && rolling.has(q.p.id) && Math.sign(q.at[1]) === r.side).reduce((s, q) => s + q.m, 0) * 0.8;
    if (r.screw) return items[r.screw.inst].m * 0.5;
    return items.filter((q) => q.p?.group === 'wheels' && Math.sign(q.at[1]) === r.side && Math.sign(q.at[0]) === (r.front ? 1 : -1)).reduce((s, q) => s + q.m, 0) * 0.7;
  };
  const shaft = (side: ShaftSpec['side'], list: RollerSpec[]): number => {
    shafts.push({ mass: Math.max(0.004, list.reduce((s, r) => s + spinMass(r), 0)), side });
    for (const r of list) r.shaft = shafts.length - 1;
    return shafts.length - 1;
  };
  const topSpeed = ((asm.stats.topSpeedKmh ?? 5) / 3.6) * 1000;
  const nMotors = Math.max(1, count.get('motor') ?? 1);
  const power = motorPower(cfg) * 1e6;
  const geared = !!cfg.motor.gearbox;
  /** `n` motors on these shafts, whose surface runs `pull` times as fast as the vehicle */
  const drive = (list: number[], n: number, side: MotorDrive['side'], pull = 1, drag = 0.03) => {
    const v = topSpeed * pull;
    const force = (4 * power * n * (geared ? 0.9 : 0.8)) / v;
    // the stated speed is under load: without it the motor runs a little faster
    const need = (drag * mass * G * n) / nMotors;
    const speed = v / (1 - Math.min(0.5, need / force));
    const rotor = 0.3 * (cfg.motor.kind === 'tt' ? 0.018 : cfg.motor.mass / 1000);
    const ratio = asm.stats.gearRatio * (cfg.motor.kind === 'n20' && asm.stats.gearRatio < 20 ? cfg.motor.gearbox?.ratio ?? 1 : 1);
    const R = rollers.find((r) => list.includes(r.shaft))!.r;
    const add = (n * 0.5 * rotor * (0.35 * cfg.motor.d) ** 2 * ratio ** 2) / R ** 2;
    for (const s of list) shafts[s].mass += Math.min(add, mass * 1.5) / list.length;
    const hand = rollers.find((r) => list.includes(r.shaft))!.screw?.hand ?? 0;
    motors.push({ shafts: list, force, speed, side, hand, hold: force * (geared ? 0.5 : 0.05) });
  };
  if (cfg.type === 'tank' || cfg.type === 'screw') {
    const pull = cfg.type === 'screw' ? 1 / rollers[0].pitch : 1;
    // (the blades slide along themselves all the time: most of a drum's drag)
    for (const r of rollers) drive([shaft(r.side, [r])], nMotors / rollers.length, r.side, pull, cfg.type === 'screw' ? 0.14 : 0.04);
  } else if (cfg.type === 'skid') {
    for (const r of rollers) {
      const s = shaft(r.side, [r]);
      if (cfg.drive.motorsPerSide === 2 || !r.front) drive([s], 1, r.side);
    }
  } else {
    const L = cfg.drive.layout;
    const open = cfg.drive.axle === 'diff' && cfg.type !== 'buggy';
    const axle = (list: RollerSpec[]) => (open ? list.map((r) => shaft(0, [r])) : [shaft(0, list)]);
    const f = L === 'awd' || L === 'fwd', b = L === 'awd' || L === 'rwd';
    if (axleMotors(cfg)) for (const list of [wheelsF, wheelsR]) drive(axle(list), 1, 0);
    else if (f && b) {
      if (open) {
        const A = axle(wheelsF), B = axle(wheelsR);
        locks.push({ a: A, b: B });
        drive([...A, ...B], nMotors, 0);
      } else drive([shaft(0, [...wheelsF, ...wheelsR])], nMotors, 0);
    } else {
      for (const r of f ? wheelsR : wheelsF) shaft(0, [r]);
      drive(axle(f ? wheelsF : wheelsR), nMotors, 0);
    }
  }

  // ---- steering
  const max = cfg.steering.maxAngle;
  const steer: DriveModel['steer'] = kind === 'car' && asm.steer.length ? {
    left: Math.min(max, limit?.left ?? max),
    right: Math.min(max, limit?.right ?? max),
    // a servo sweeps about 45° to the lock; the linear actuator takes about a second
    rate: cfg.steering.kind === 'linear' ? max * 1.2 : ((60 / Math.max(0.03, cfg.servo.speed)) * max) / 45,
    pivots: asm.steer.map((g) => ({ p: g.pivot, axis: g.axis, side: g.pivot[1] >= 0 ? 1 : -1 })),
    wheel: Array.from({ length: 181 }, (_, i) => {
      const deg = i - 90;
      if (Math.abs(deg) > max + 1) return { l: deg, r: deg };
      const st = asm.kin ? solveSteer(asm.kin, deg) : null;
      if (st?.ok) return { l: st.left, r: st.right };
      const kp = Math.abs(asm.steer[0].pivot[1]);
      return { l: wheelAngle(deg, 1, kp, rig.steerOpt), r: wheelAngle(deg, -1, kp, rig.steerOpt) };
    }),
  } : null;

  // ---- the body's points
  const partNames: string[] = [];
  const { hull, shell } = bodyPoints(items, rolling, rig, partNames);
  // rims of the wheels, tracks and drums: what it lies on when it is on its side or upside down
  for (const r of rollers) for (const c of r.circles) for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    for (const s of [-1, 1]) shell.push({ x: c.x + c.r * Math.cos(a), y: r.y + (r.kind === 'drum' ? s * r.r * 0.7 : (s * r.w) / 2), z: c.z + c.r * Math.sin(a), part: -1, on: 0 });
  }

  // ---- volumes in water: parts by lumps, and the air in tyres and drums
  const lumps = new Map<string, { x: number; y: number; z: number; v: number }>();
  for (const q of items) {
    if (!q.p) continue;
    const v = q.p.role === 'print' ? q.p.volume * 0.75 : q.p.volume;
    const key = q.at.map((c) => Math.round(c / 45)).join();
    const l = lumps.get(key) ?? { x: 0, y: 0, z: 0, v: 0 };
    l.x += q.at[0] * v;
    l.y += q.at[1] * v;
    l.z += q.at[2] * v;
    l.v += v;
    lumps.set(key, l);
  }
  const volumes = [...lumps.values()].filter((l) => l.v > 50).map((l) => ({ x: l.x / l.v, y: l.y / l.v, z: l.z / l.v, v: l.v, half: Math.min(22, Math.cbrt(l.v) / 2 + 4) }));
  for (const r of rollers) {
    if (r.kind === 'wheel') volumes.push({ x: r.x, y: r.y, z: r.z, v: 0.3 * Math.PI * r.r ** 2 * r.w, half: r.r * 0.8 });
    if (r.kind === 'drum') for (const s of [-1, 0, 1]) volumes.push({ x: r.x + (s * r.w) / 3, y: r.y, z: r.z, v: (0.85 * Math.PI * (r.r * 0.8) ** 2 * r.w) / 3, half: r.r * 0.8 });
  }
  const wet = items.filter((q) => q.p && (q.p.finish === 'battery' || q.p.finish === 'pcb' || q.p.finish === 'servo')).map((q) => q.at[2]);

  const t = asm.stats.turnRadius ?? null;
  const crossed = rollers.filter((r) => r.kind === 'drum').length === 4;
  return {
    kind, type: cfg.type, mass, cg, inertia: I, rollers, shafts, motors, locks, steer, hull, shell, partNames, volumes, rig,
    wetZ: wet.length ? Math.min(...wet) : 60, topSpeed, turnRadius: t, 
    base: cfg.type === 'screw' ? Math.max(...rollers.map((r) => r.x + r.w / 2)) - Math.min(...rollers.map((r) => r.x - r.w / 2)) : cfg.body.wheelbase,
    crossed, crab: crossed && motorChannels(cfg.boards) >= 4,
  };
}

/** Lower outline of everything that does not roll, on a grid of `CELL` mm, and a coarse shell round it. */
function bodyPoints(items: { p: DrivePart; tf: Mat4 }[], rolling: Set<string>, rig: Rig, names: string[]): { hull: HullTile[]; shell: HullPoint[] } {
  type Cell = { x: number; y: number; z: number; part: number };
  const low = [new Map<number, Cell>(), new Map<number, Cell>(), new Map<number, Cell>()];
  const high = new Map<number, HullPoint>();
  const key = (i: number, j: number) => (i + 1000) * 4096 + (j + 1000);
  items.forEach(({ p, tf }, k) => {
    if (!p || p.group === 'wheels' || rolling.has(p.id)) return;
    const on = rig.front?.members.has(k) ? 1 : rig.rear?.members.has(k) ? 2 : 0;
    // (springs and links go with neither: the axle and the frame speak for them)
    if ((rig.front || rig.rear) && /^(susp-link|shock-(?!tower)|leaf-spring|ds-)/.test(p.id)) return;
    let part = names.indexOf(p.name);
    if (part < 0) part = names.push(p.name) - 1;
    const map = low[on];
    const n = p.positions.length / 3;
    const v = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) {
      const x = p.positions[i * 3], y = p.positions[i * 3 + 1], z = p.positions[i * 3 + 2];
      v[i * 3] = tf[0] * x + tf[4] * y + tf[8] * z + tf[12];
      v[i * 3 + 1] = tf[1] * x + tf[5] * y + tf[9] * z + tf[13];
      v[i * 3 + 2] = tf[2] * x + tf[6] * y + tf[10] * z + tf[14];
    }
    const put = (i: number, j: number, x: number, y: number, z: number) => {
      const q = key(i, j);
      const c = map.get(q);
      if (!c) map.set(q, { x, y, z, part });
      else if (z < c.z - 0.01) {
        c.x = x;
        c.y = y;
        c.z = z;
        c.part = part;
      }
    };
    for (let i = 0; i < n; i++) {
      const x = v[i * 3], y = v[i * 3 + 1], z = v[i * 3 + 2];
      put(Math.floor(x / CELL), Math.floor(y / CELL), x, y, z);
      // the shell: the farthest point of each direction cell
      const s = 40;
      for (const [a, b, c, d] of [[Math.round(x / s), Math.round(y / s), 0, z], [Math.round(x / s), Math.round(z / s), y > 0 ? 1 : 2, Math.abs(y)], [Math.round(y / s), Math.round(z / s), x > 0 ? 3 : 4, Math.abs(x)]] as const) {
        const q = key(a, b) * 8 + c;
        const h = high.get(q);
        const was = !h ? -Infinity : c === 0 ? h.z : c < 3 ? Math.abs(h.y) : Math.abs(h.x);
        if (d > was) high.set(q, { x, y, z, part, on: 0 });
      }
    }
    for (let t = 0; t < p.indices.length; t += 3) {
      const a = p.indices[t] * 3, b = p.indices[t + 1] * 3, c = p.indices[t + 2] * 3;
      const ax = v[a], ay = v[a + 1], bx = v[b], by = v[b + 1], cx = v[c], cy = v[c + 1];
      const det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (det >= -1e-6) continue; // (faces that look down are enough, their winding runs clockwise from above)
      const i0 = Math.floor(Math.min(ax, bx, cx) / CELL), i1 = Math.floor(Math.max(ax, bx, cx) / CELL);
      const j0 = Math.floor(Math.min(ay, by, cy) / CELL), j1 = Math.floor(Math.max(ay, by, cy) / CELL);
      if (i1 - i0 < 1 && j1 - j0 < 1) continue;
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const x = (i + 0.5) * CELL, y = (j + 0.5) * CELL;
        const s = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / det, r = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / det;
        if (s < 0 || r < 0 || s + r > 1) continue;
        put(i, j, x, y, v[a + 2] + s * (v[b + 2] - v[a + 2]) + r * (v[c + 2] - v[a + 2]));
      }
    }
  });
  const hull: HullTile[] = [];
  low.forEach((map, on) => {
    const tiles = new Map<number, HullTile>();
    for (const c of map.values()) {
      if (c.z > 160) continue;
      const q = key(Math.floor(c.x / (CELL * TILE)), Math.floor(c.y / (CELL * TILE)));
      const t = tiles.get(q) ?? { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, z: Infinity, pts: [], on: on as 0 | 1 | 2 };
      t.x0 = Math.min(t.x0, c.x);
      t.x1 = Math.max(t.x1, c.x);
      t.y0 = Math.min(t.y0, c.y);
      t.y1 = Math.max(t.y1, c.y);
      t.z = Math.min(t.z, c.z);
      t.pts.push({ ...c, on: on as 0 | 1 | 2 });
      tiles.set(q, t);
    }
    hull.push(...tiles.values());
  });
  return { hull, shell: [...high.values()] };
}

/** Centre and axis (unit, to the left) of a roller with the wheels turned, vehicle frame, springs at rest. */
export function rollerAt(m: DriveModel, r: RollerSpec, deg: number): { at: V3; axis: V3 } {
  const g = m.steer?.pivots[r.steer];
  if (!g || !deg) return { at: [r.x, r.y, r.z], axis: [0, 1, 0] };
  const i = Math.max(0, Math.min(179, Math.floor(deg + 90))), t = deg + 90 - i;
  const side = g.side > 0 ? 'l' : 'r';
  deg = m.steer!.wheel[i][side] * (1 - t) + m.steer!.wheel[i + 1][side] * t;
  const at = turnAbout(g.p, g.axis, deg, [r.x, r.y, r.z]);
  const end = turnAbout(g.p, g.axis, deg, [r.x, r.y + 1, r.z]);
  return { at, axis: [end[0] - at[0], end[1] - at[1], end[2] - at[2]] };
}
