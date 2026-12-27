import { BEARING_KITS, SCREW_HEADS, bearing, bearingBore, wheelBearingFor, type ScrewHead } from './catalog/hardware';
import type { BatterySpec, BearingSpec, BoardSpec, CustomBearingSize, LinearSpec, MotorSpec, ServoSpec, SpringSpec } from './catalog/types';
import { cloneSpec, getBattery, getBoard, getLinear, getMotor, getServo } from './catalog';
import { normalizeBoard } from './boardSpec';

/**
 * The whole design. JSON-serialisable; persisted in share links and project
 * files. Component specs are stored by value (copied from the catalog when a
 * model is picked; `id: 'custom'` after a manual edit), so generators never
 * need catalog lookups.
 *
 * Frame: X forward, Y left, Z up, mm.
 */
export type ChassisType = 'buggy' | 'truck' | 'crawler' | 'tank' | 'skid' | 'screw';
export type Make = 'print' | 'buy';

export interface HandPlace { on: boolean; x: number; y: number }

export interface Config {
  v: 1;
  name: string;
  /** preset inside the chassis type it started from (see VARIANTS); '' = the type's standard preset */
  variant: string;
  type: ChassisType;

  body: {
    frame: 'plate' | 'ladder';
    /** axle-to-axle; tank: sprocket-to-idler centres */
    wheelbase: number;
    /** wheel centre to wheel centre across; tank: track centre to track centre */
    track: number;
    /** rear axle track, mm; 0 = same as `track` (skid and tank keep one track) */
    trackRear: number;
    /** ground to the underside of the chassis plate / frame rails */
    clearance: number;
    /** chassis plate / frame length and width */
    length: number;
    width: number;
    /** plate thickness / rail wall */
    thickness: number;
    lightening: 'none' | 'slots' | 'hex' | 'circles';
    bumpers: boolean;
    /** the bumpers' links to the chassis: part of the bar, or swappable printed wave springs */
    bumperMount: 'rigid' | 'spring';
    /** such a spring: full waves and the thickness of its wall, mm */
    bumperWaves: number;
    bumperWaveT: number;
    /** super-compact: the electronics deck rides over the battery and the drive stage (buggy) */
    compact: boolean;
  };

  drive: {
    /** dual: independent left/right motors (skid steering, tanks) */
    layout: 'rwd' | 'fwd' | 'awd' | 'dual';
    /** locked solid axle or open differential */
    axle: 'spool' | 'diff';
    /** gear directly on the axle (motor at the axle) or chassis motor + driveshafts */
    transfer: 'direct' | 'shaft';
    /**
     * crawler: one motor in a transmission on the frame with driveshafts to both axles, or a small gearmotor
     * on each axle (a short car, where the driveshafts would stand too steep)
     */
    motorAt: 'center' | 'axle';
    /**
     * buggy with a gearmotor whose shaft leaves its side (TT): where its body points from the pinion —
     * ahead over the plate, standing up, or behind the rear axle. On a tank the two bodies lie ahead of the
     * sprockets' axis inside the hull, or stand out behind it
     */
    motorTurn: 'front' | 'up' | 'back';
    /** spur stage: module, pinion and spur teeth */
    module: number;
    pinion: number;
    spur: number;
    /** bevel stage in shaft-driven axles: ring and pinion teeth */
    ring: number;
    ringPinion: number;
    /** axle / stub shaft diameter, mm: steel rod or a bicycle spoke (1.5 … 8, step 0.1) */
    axleD: number;
    /**
     * bearing the axles run in (axle blocks, motor mount, axle housings, gearbox output): an id from BEARINGS
     * for the axle's bore; '' = automatic (from the bearing kit), 'custom' = `bearingCustom`
     */
    bearing: string;
    /** hand-typed axle bearing (bore / outer / width) used when `bearing === 'custom'` */
    bearingCustom: CustomBearingSize;
    /** dual layout: motors per side (2 = one per wheel) */
    motorsPerSide: 1 | 2;
    /** motor mount wall (face plate) thickness, mm; 0 = automatic (from the bearing it carries) */
    mountWall: number;
    /** bought spur gears: their tooth face width, mm; 0 = automatic (module * 7) */
    gearWidth: number;
    /** bought bevel pair: its own module; 0 = the spur `module` */
    bevelModule: number;
    /** bought bevel pair: tooth face width, mm; 0 = automatic (bevel module * 6) */
    bevelFace: number;
    /**
     * printed joint in a driven steered axle's knuckles: one cross on the kingpin, or a double cardan
     * (two crosses either side of it, the centre yoke on it): near constant velocity, bigger knuckle
     */
    knuckleJoint: 'single' | 'double';
  };

  /**
   * places set by hand (dragged in the 3D view), mm in the vehicle frame: the battery holder's centre and the
   * centre of the boards; `on: false` = laid out automatically
   */
  place: { battery: HandPlace; deck: HandPlace };

  steering: {
    /** linear: a micro linear stepper pushes the one-piece tie rod (buggy) */
    kind: 'servo' | 'skid' | 'linear';
    /** max wheel lock, degrees */
    maxAngle: number;
    ackermann: boolean;
    /** plate chassis: servo hung over the front beam (spline on the kingpin line), or standing on the plate behind it */
    servoMount: 'bridge' | 'plate';
    /** servo to knuckles: a one-piece tie rod the horn pin drives, or two links from the horn pin to the arms */
    linkage: 'rod' | 'split';
    /**
     * plate servo: standing (spline up), or lying on its side behind the rod (spline forward, the body across
     * the car to the left or right; the horn swings across in a vertical plane: it drives the one-piece rod,
     * or two links when the front end is on wishbones)
     */
    servoOrient: 'up' | 'side-left' | 'side-right';
    /** knuckle steering arm, kingpin to tie-rod pin (mm); 0 = auto */
    armLen: number;
  };

  suspension: {
    kind: 'rigid' | 'leaf' | 'coil';
    /** front end of a buggy: a rigid beam, or independent double wishbones with coil-overs */
    front: 'beam' | 'wishbone';
    /** usable wheel travel, mm */
    travel: number;
    spring: SpringSpec;
    leaves: number;
    leafWidth: number;
    leafThickness: number;
  };

  wheels: {
    d: number;
    w: number;
    /** rear axle tyre diameter / width; 0 = as the front (see `wheelsOf`) */
    dRear: number;
    wRear: number;
    rim: 'spoke5' | 'dish' | 'beadlock' | 'mesh';
    tread: 'knobby' | 'slick' | 'crawler' | 'chevron';
    /** rim diameter / tyre diameter */
    rimRatio: number;
    /** wheel hub interface */
    hub: 'hex12' | 'hex7' | 'bearing';
    /** hub bearing id from BEARINGS; '' = automatic (bearingForShaft(drive.axleD)), 'custom' = `bearingCustom` */
    bearing: string;
    /** hand-typed bearing (bore / outer / width) used when `bearing === 'custom'` */
    bearingCustom: CustomBearingSize;
  };

  tracks: {
    /** links: printed links on pins; belt: one printed TPU belt (in pieces on hinges if longer than the bed) */
    kind: 'links' | 'belt';
    width: number;
    pitch: number;
    sprocketTeeth: number;
    roadWheels: number;
    roadWheelD: number;
    linkThickness: number;
    /** pin diameter (filament or steel wire); the belt's hinges use it too */
    pinD: number;
    /** TPU belt band thickness (without teeth and grousers) */
    beltT: number;
    /** idler on a spring-loaded slider in a side-plate slot (tank); off: the idler's axle is fixed */
    tensioner: boolean;
    /** the tensioner's compression spring: free length, outer Ø, wire Ø, active coils (0 = from its pitch) */
    spring: TensionSpring;
  };

  /** screw-propelled vehicle: the helical drums, as long as the hull (body.length) between its beams */
  augers: {
    /** 2 as long as the hull, or 4 half as long: two a side of opposite hand, a motor on each */
    count: 2 | 4;
    /** drum outer Ø without the blades */
    d: number;
    /** advance per turn, mm */
    lead: number;
    /** blades per drum */
    starts: number;
    /** blade height over the drum */
    bladeH: number;
  };

  motor: MotorSpec;
  servo: ServoSpec;
  /** steering actuator when `steering.kind === 'linear'` */
  linear: LinearSpec;
  battery: BatterySpec & { series: number; parallel: number };
  boards: BoardSpec[];

  /** what gets printed and what is bought */
  make: {
    axles: Make;
    tires: Make;
    leafSprings: Make;
    driveshafts: Make;
    links: Make;
    gears: Make;
    shocks: Make;
  };

  print: {
    bedX: number;
    bedY: number;
    bedZ: number;
    /** clearance added to fits (holes, pockets), mm */
    tol: number;
    /** main screw size: 2.5 or 3 */
    screw: number;
    /** the screws' heads: 'cap' DIN 912, 'button' ISO 7380, 'pan' DIN 7985 with a cross, 'hex' DIN 933 */
    screwHead: ScrewHead;
    material: 'PLA' | 'PETG' | 'ABS' | 'ASA';
    color: string;
    accent: string;
    /** bearing kit id from `BEARING_KITS` the automatic bearing choice uses; '' = any catalogue bearing */
    bearingKit: string;
  };
}

type DeepPartial<T> = { [K in keyof T]?: T[K] extends (infer U)[] ? U[] : T[K] extends object ? DeepPartial<T[K]> : T[K] };
export type ConfigPatch = DeepPartial<Config>;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Deep merge: arrays and primitives from `patch` replace those in `base`. Unknown keys are dropped. */
export function mergeDeep<T>(base: T, patch: unknown): T {
  if (!isObj(base) || !isObj(patch)) return (patch === undefined ? base : (patch as T));
  const out: Record<string, unknown> = { ...base };
  // Catalog specs (motor, servo, battery, spring...) carry an `id` and optional
  // fields (gearbox, d/len vs l/w/h). Picking another spec must bring its
  // optional fields and drop the old spec's nested ones.
  const spec = typeof base.id === 'string' && typeof patch.id === 'string';
  if (spec && base.id !== patch.id) for (const k of Object.keys(out)) if (isObj(out[k]) && !(k in patch)) delete out[k];
  for (const k of Object.keys(base)) {
    if (!(k in patch)) continue;
    const pv = patch[k];
    const bv = (base as Record<string, unknown>)[k];
    if (pv === undefined || pv === null) continue;
    if (isObj(bv)) out[k] = mergeDeep(bv, pv);
    else if (Array.isArray(bv)) out[k] = Array.isArray(pv) ? pv : bv;
    else if (typeof pv === typeof bv) out[k] = pv;
  }
  if (spec)
    for (const k of Object.keys(patch)) {
      if (k in base) continue;
      const pv = patch[k];
      if (typeof pv === 'number' || typeof pv === 'string' || typeof pv === 'boolean' || isObj(pv)) out[k] = structuredClone(pv);
    }
  return out as T;
}

const clamp = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);

/** Typed axle diameter: rounded to a tenth and clamped to 1.5 … 8 mm; anything that is not a number is the 4 mm default. */
function axleDiameter(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 4;
  return Math.round(clamp(v, 1.5, 8) * 10) / 10;
}

/** A typed gear size: anything that is not a positive number is 0 = automatic, else it is snapped to `step` inside its range. */
function typedSize(v: unknown, lo: number, hi: number, step: number): number {
  if (typeof v !== 'number' || !(v > 0)) return 0;
  return Math.round(Math.round(clamp(v, lo, hi) / step) * step * 100) / 100;
}

/** Idler tensioner compression spring (mm): free length, outer Ø, wire Ø, active coils (0 = estimated). */
export interface TensionSpring { L0: number; D: number; d: number; n: number }

/** A spring from a Ø5 mm compression spring kit: soft enough for a few N over several mm of travel. */
export const DEFAULT_TENSION_SPRING: TensionSpring = { L0: 20, D: 5, d: 0.5, n: 0 };

function normalizeTensionSpring(v: unknown): TensionSpring {
  const s = isObj(v) ? v : {};
  const num = (x: unknown, def: number): number => (typeof x === 'number' && Number.isFinite(x) ? x : def);
  const D = Math.round(clamp(num(s.D, DEFAULT_TENSION_SPRING.D), 3, 12) * 10) / 10;
  const d = Math.round(clamp(num(s.d, DEFAULT_TENSION_SPRING.d), 0.2, Math.min(1.5, D / 4)) * 100) / 100;
  const n = num(s.n, 0) > 0 ? Math.round(clamp(num(s.n, 0), 2, 40) * 2) / 2 : 0;
  return { L0: Math.round(clamp(num(s.L0, DEFAULT_TENSION_SPRING.L0), 6, 60) * 2) / 2, D, d, n };
}

/** Fallback hand-typed hub bearing size (an MR105-sized bore). */
export const DEFAULT_BEARING_CUSTOM: CustomBearingSize = { d: 5, D: 10, B: 4 };


/** Hand-typed hub bearing: the default when absent/not numbers, then clamped (D clears the bore). */
function normalizeBearingCustom(v: unknown): CustomBearingSize {
  const s = isObj(v) ? v : {};
  const num = (x: unknown, def: number): number => (typeof x === 'number' && Number.isFinite(x) ? x : def);
  const d = clamp(num(s.d, DEFAULT_BEARING_CUSTOM.d), 1, 20);
  return {
    d,
    D: clamp(num(s.D, DEFAULT_BEARING_CUSTOM.D), d + 1.5, 60),
    B: clamp(num(s.B, DEFAULT_BEARING_CUSTOM.B), 1, 20),
  };
}

/**
 * A project keeps its components by value: one saved before a catalogue size was corrected would still print the
 * wrong holes. Those picked from the catalogue and not edited since (they keep its id) take its sizes of today.
 */
function refreshSpecs(c: Config): void {
  c.motor = cloneSpec(getMotor(c.motor.id)) ?? c.motor;
  c.servo = cloneSpec(getServo(c.servo.id)) ?? c.servo;
  c.linear = cloneSpec(getLinear(c.linear.id)) ?? c.linear;
  // (an edited motor saved before these were known)
  if (c.motor.kind === 'tt') { if (c.motor.gearbox && !c.motor.gearbox.mount) c.motor.gearbox.mount = cloneSpec(getMotor('tt')!.gearbox!.mount); }
  else if (!(c.motor.thread! > 0)) c.motor.thread = 2;
  const { series, parallel, up, rot } = c.battery;
  const cell = getBattery(c.battery.id);
  if (cell) c.battery = { ...cloneSpec(cell), series, parallel, ...(up ? { up } : {}), ...(rot ? { rot } : {}) };
  if (Array.isArray(c.boards)) c.boards = c.boards.map((b) => {
    const known = getBoard(b?.id);
    return known ? { ...cloneSpec(known), ...(b.up ? { up: b.up } : {}), ...(b.rot ? { rot: b.rot } : {}) } : b;
  });
}

/**
 * Merges `raw` over `base`, clamps ranges and enforces the cross-field rules
 * (tank => dual + skid, awd => shafts, ...). Always returns a valid Config.
 */
export function normalizeConfig(raw: unknown, base: Config): Config {
  const c = mergeDeep(structuredClone(base), raw);
  c.v = 1;
  if (typeof c.variant !== 'string') c.variant = '';
  refreshSpecs(c);

  const b = c.body;
  b.wheelbase = clamp(b.wheelbase, 60, 600);
  b.track = clamp(b.track, 50, 500);
  // 0 = the rear axle keeps the front track (see trackOf); junk is that 0
  b.trackRear = typeof b.trackRear === 'number' && b.trackRear > 0 ? clamp(b.trackRear, 50, 500) : 0;
  b.clearance = clamp(b.clearance, 3, 150);
  b.length = clamp(b.length, 60, 800);
  b.width = clamp(b.width, 30, 400);
  b.thickness = clamp(b.thickness, 2, 10);
  if (b.bumperMount !== 'spring') b.bumperMount = 'rigid';
  b.bumperWaves = Math.round(clamp(b.bumperWaves, 1, 3));
  b.bumperWaveT = Math.round(clamp(b.bumperWaveT, 1.2, 3) * 10) / 10;
  b.compact = b.compact === true;

  const w = c.wheels;
  w.d = clamp(w.d, 30, 250);
  w.w = clamp(w.w, 8, 120);
  // 0 = the rear wheels match the front ones (see wheelsOf); junk is that 0
  w.dRear = typeof w.dRear === 'number' && w.dRear > 0 ? clamp(w.dRear, 30, 250) : 0;
  w.wRear = typeof w.wRear === 'number' && w.wRear > 0 ? clamp(w.wRear, 8, 120) : 0;
  w.rimRatio = clamp(w.rimRatio, 0.4, 0.9);
  w.bearingCustom = normalizeBearingCustom(w.bearingCustom);

  const d = c.drive;
  d.module = clamp(d.module, 0.3, 2);
  d.pinion = Math.round(clamp(d.pinion, 8, 40));
  d.spur = Math.round(clamp(d.spur, 15, 120));
  d.ring = Math.round(clamp(d.ring, 15, 60));
  d.ringPinion = Math.round(clamp(d.ringPinion, 6, 20));
  d.mountWall = typeof d.mountWall === 'number' && d.mountWall > 0 ? Math.round(clamp(d.mountWall, 1.6, 8) * 10) / 10 : 0;
  // bought gear sizes are typed on the real parts; 0 keeps the automatic ones (see gearSizes)
  d.gearWidth = typedSize(d.gearWidth, 2, 20, 0.5);
  d.bevelModule = typedSize(d.bevelModule, 0.3, 3, 0.05);
  d.bevelFace = typedSize(d.bevelFace, 2, 20, 0.5);
  if (d.knuckleJoint !== 'double') d.knuckleJoint = 'single';
  if (d.motorAt !== 'axle') d.motorAt = 'center';
  if (d.motorTurn !== 'up' && d.motorTurn !== 'back') d.motorTurn = 'front';
  if (c.type === 'tank' && d.motorTurn === 'up') d.motorTurn = 'front';
  // only brushless motors are rated in kv: one left over from the motor chosen before (it is an optional field,
  // so the merge keeps it) made a gearmotor spin at its speed
  if (c.motor.kind !== 'brushless') delete c.motor.kv;
  // axle diameters are typed (steel rod or a 1.7 / 2 mm bicycle spoke): a tenth is the resolution,
  // junk is the 4 mm default; bearings, collars and stop rings follow the value
  const typedAxleD = isObj(raw) && isObj(raw.drive) ? raw.drive.axleD : undefined;
  d.axleD = axleDiameter(typedAxleD === undefined ? d.axleD : typedAxleD);

  for (const k of ['battery', 'deck'] as const) {
    const at = c.place[k];
    const mm = (v: number) => (Number.isFinite(v) ? Math.round(clamp(v, -400, 400) * 2) / 2 : 0);
    c.place[k] = { on: at.on === true, x: mm(at.x), y: mm(at.y) };
  }

  const s = c.suspension;
  if (s.front !== 'wishbone') s.front = 'beam';
  s.travel = clamp(s.travel, 0, 80);
  s.leaves = Math.round(clamp(s.leaves, 1, 6));
  s.leafWidth = clamp(s.leafWidth, 4, 30);
  s.leafThickness = clamp(s.leafThickness, 0.6, 4);

  const t = c.tracks;
  t.width = clamp(t.width, 10, 120);
  t.pitch = clamp(t.pitch, 6, 30);
  t.sprocketTeeth = Math.round(clamp(t.sprocketTeeth, 7, 24));
  t.roadWheels = Math.round(clamp(t.roadWheels, 2, 8));
  t.roadWheelD = clamp(t.roadWheelD, 10, 100);
  t.linkThickness = clamp(t.linkThickness, 2, 8);
  t.pinD = clamp(t.pinD, 1, 4);
  t.kind = t.kind === 'belt' ? 'belt' : 'links';
  t.beltT = typeof t.beltT === 'number' ? clamp(t.beltT, 1.2, 4) : 2;
  t.tensioner = t.tensioner === true;
  t.spring = normalizeTensionSpring(t.spring);

  const au = c.augers;
  au.count = au.count === 4 ? 4 : 2;
  au.d = clamp(au.d, 24, 160);
  au.lead = clamp(au.lead, 20, 300);
  au.starts = Math.round(clamp(au.starts, 1, 4));
  au.bladeH = clamp(au.bladeH, 2, 40);
  // the drums turn on M3 / M4 screws: their bearing's bore
  if (c.type === 'screw') d.axleD = d.axleD < 3.5 ? 3 : 4;

  // the same for the axles' own bearing
  d.bearingCustom = normalizeBearingCustom(d.bearingCustom);
  if (d.bearing !== 'custom' && (typeof d.bearing !== 'string' || bearing(d.bearing)?.d !== bearingBore(d.axleD))) d.bearing = '';
  // a hand-picked hub bearing must exist and fit the bore the axle runs in, else it is automatic; 'custom' is a typed size
  if (w.bearing !== 'custom' && (typeof w.bearing !== 'string' || bearing(w.bearing)?.d !== bearingBore(d.axleD))) w.bearing = '';

  c.steering.maxAngle = clamp(c.steering.maxAngle, 10, 60);
  if (c.steering.servoMount !== 'plate') c.steering.servoMount = 'bridge';
  if (c.steering.linkage !== 'split') c.steering.linkage = 'rod';
  if (c.steering.servoOrient !== 'side-left' && c.steering.servoOrient !== 'side-right') c.steering.servoOrient = 'up';
  c.steering.armLen = typeof c.steering.armLen === 'number' && c.steering.armLen > 0 ? Math.round(clamp(c.steering.armLen, 8, 40) * 2) / 2 : 0;
  c.battery.series = Math.round(clamp(c.battery.series, 1, 6));
  c.battery.parallel = Math.round(clamp(c.battery.parallel, 1, 4));
  c.battery.mass = clamp(c.battery.mass, 1, 3000);
  c.motor.mass = clamp(c.motor.mass, 1, 1000);
  c.servo.mass = clamp(c.servo.mass, 1, 300);
  // orientation: only a turned pack carries the keys (a cell pack does not stand on end)
  if (!(c.battery.up === 'w' || (c.battery.up === 'l' && c.battery.kind === 'flat'))) delete c.battery.up;
  if (c.battery.rot !== 90) delete c.battery.rot;
  c.print.tol = clamp(c.print.tol, 0, 0.8);
  c.print.screw = [2, 2.5, 3, 4].includes(c.print.screw) ? c.print.screw : 3;
  c.print.screwHead = SCREW_HEADS.includes(c.print.screwHead) ? c.print.screwHead : 'cap';
  c.print.bedX = clamp(c.print.bedX, 80, 1000);
  c.print.bedY = clamp(c.print.bedY, 80, 1000);
  c.print.bedZ = clamp(c.print.bedZ, 50, 1000);
  // a bought bearing kit must exist; '' (and junk) is "any catalogue bearing"
  if (!BEARING_KITS.some((k) => k.id === c.print.bearingKit)) c.print.bearingKit = '';

  // ---- cross-field rules
  if (c.type === 'tank') {
    d.layout = 'dual';
    b.frame = 'plate';
  }
  if (c.type === 'skid') d.layout = 'dual';
  if (c.type === 'screw') {
    d.layout = 'dual';
    b.frame = 'plate';
    b.bumpers = false;
  }
  if (d.layout === 'dual') {
    c.steering.kind = 'skid';
  } else {
    if (c.steering.kind !== 'linear' || c.type !== 'buggy') c.steering.kind = 'servo';
    // wishbones take the front beam's place: the servo stands on the plate and two links follow the wheels
    if (wishboned(c)) {
      c.steering.kind = 'servo';
      c.steering.servoMount = 'plate';
      c.steering.linkage = 'split';
    }
    d.motorsPerSide = 1;
  }
  // a gearmotor on each axle: both driven, on links with coil-overs
  if (axleMotors(c)) {
    d.layout = 'awd';
    d.axle = 'spool';
    d.knuckleJoint = 'single';
    c.make.driveshafts = 'print';
    c.suspension.kind = 'coil';
  }
  if (d.layout === 'awd') d.transfer = 'shaft';
  if (d.transfer === 'shaft' && b.frame === 'plate' && c.type !== 'buggy') b.frame = 'ladder';
  if (!hasWheels(c)) c.suspension.kind = 'rigid';
  if (c.suspension.kind === 'leaf' && b.frame === 'plate') b.frame = 'ladder';
  // the hull lies between the drums, the blades' tips 3 mm off it
  if (c.type === 'screw') {
    b.track = Math.max(b.track, au.d + 2 * au.bladeH + 36);
    b.width = Math.min(b.width, Math.floor(b.track - au.d - 2 * au.bladeH - 6));
  }
  // chassis must fit between the wheels (wheeled types)
  if (hasWheels(c)) {
    const maxW = b.track - w.w - 6;
    if (b.width > maxW) b.width = Math.max(30, maxW);
  }

  // boards (hand-made ones too, from share links): sizes and holes sane, orientation keys only when turned
  c.boards = Array.isArray(c.boards) ? c.boards.map(normalizeBoard) : [];
  return c;
}

/** Screw-propelled vehicle: end beam thickness and the drum's gap to it — the drum fills the hull's length between them. */
export const AUGER_BEAM_T = 7;
export const AUGER_GAP = 1;
/** Four drums: thickness of the post between the noses of two on one side. */
export const AUGER_POST_T = 10;
/** Length of one drum on a hull `len` long, and the hull that takes drums `drum` long. */
export const augerLength = (len: number, count: 2 | 4): number =>
  (count === 4 ? (len - 2 * AUGER_BEAM_T - AUGER_POST_T - 4 * AUGER_GAP) / 2 : len - 2 * (AUGER_BEAM_T + AUGER_GAP));
export const augerHull = (drum: number, count: 2 | 4): number =>
  (count === 4 ? 2 * drum + 2 * AUGER_BEAM_T + AUGER_POST_T + 4 * AUGER_GAP : drum + 2 * (AUGER_BEAM_T + AUGER_GAP));

/** Independent front suspension on double wishbones (a buggy's plate chassis only). */
export const wishboned = (c: Config): boolean => c.type === 'buggy' && c.suspension.front === 'wishbone';

/** A buggy driven by a gearmotor with its shaft out of the side (TT): it can point its body three ways. */
export const sideShaftMotor = (c: Config): boolean => c.type === 'buggy' && c.motor.kind === 'tt' && !!c.motor.gearbox;
/** The same gearmotors straight on a tank's sprockets: their bodies lie inside the hull or behind it. */
export const tankSideShaft = (c: Config): boolean => c.type === 'tank' && c.motor.kind === 'tt' && !!c.motor.gearbox;

/** A gearmotor on each axle instead of a centre transmission with driveshafts (crawler only). */
export const axleMotors = (c: Config): boolean => c.type === 'crawler' && c.drive.motorAt === 'axle';

/** It runs on wheels: not a tank (tracks), not a screw-propelled vehicle (helical drums). */
export const hasWheels = (c: Config): boolean => c.type !== 'tank' && c.type !== 'screw';

/** Gear sizes in use: typed ones for bought gears, else the automatic ones. */
export function gearSizes(c: Config): { spurW: number; bevelM: number; bevelFace: number } {
  const d = c.drive;
  const bevelM = d.bevelModule > 0 ? d.bevelModule : d.module;
  return {
    spurW: d.gearWidth > 0 ? d.gearWidth : Math.max(5, d.module * 7),
    bevelM,
    bevelFace: d.bevelFace > 0 ? d.bevelFace : Math.max(4, bevelM * 6),
  };
}

/**
 * The config as seen by one axle's wheels: the rear axle takes `wheels.dRear` / `wRear` when set.
 * A bigger rear diameter only on the buggy (trucks and crawlers keep one wheel height for their
 * suspension, 4×4 and skid drives would scrub); a different rear width everywhere but skid and tank.
 */
/** The bearing the axles run in: the chosen one (`drive.bearing`) or the automatic one for the axle. */
export function axleBearing(c: Config): BearingSpec {
  return wheelBearingFor(c.drive.bearing, c.drive.axleD, c.drive.bearingCustom, c.print.bearingKit);
}

export function wheelsOf(c: Config, rear: boolean): Config {
  if (!rear || c.type === 'skid' || !hasWheels(c)) return c;
  const d = c.wheels.dRear > 0 && c.type === 'buggy' ? c.wheels.dRear : c.wheels.d;
  const w = c.wheels.wRear > 0 ? c.wheels.wRear : c.wheels.w;
  return d === c.wheels.d && w === c.wheels.w ? c : { ...c, wheels: { ...c.wheels, d, w } };
}

/** Track of the rear axle (x < 0) or the front one; skid and tank keep one track. */
export function trackOf(c: Config, rear: boolean): number {
  return rear && c.body.trackRear > 0 && c.type !== 'skid' && hasWheels(c) ? c.body.trackRear : c.body.track;
}
