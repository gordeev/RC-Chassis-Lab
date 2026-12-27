import type { S3 } from '../cad/csg';
import type { Mat4 } from '../cad/transform';
import type { ScrewHead } from '../model/catalog/hardware';
import type { SteerKin } from './linkage';

/** print: generated, exported as STL; buy: purchased item shown as a mock-up; ref: context only (never exported) */
export type PartRole = 'print' | 'buy';

export type PartGroup = 'chassis' | 'drive' | 'steering' | 'suspension' | 'wheels' | 'mounts' | 'electronics' | 'hardware';

export type Finish = 'plastic' | 'accent' | 'tpu' | 'steel' | 'alu' | 'brass' | 'rubber' | 'pcb' | 'motor' | 'battery' | 'servo' | 'dark';

export interface PartDef {
  /** stable id, also the STL file name stem: lowercase, digits, dashes */
  id: string;
  name: string;
  role: PartRole;
  group: PartGroup;
  /** geometry in print orientation (role print) or natural orientation (role buy) */
  node: S3;
  finish: Finish;
  /** filament for printed parts */
  material?: 'PLA' | 'PETG' | 'ABS' | 'ASA' | 'TPU';
  /** short print / assembly hint */
  note?: string;
  /** purchased item spec line for the BOM (role buy) */
  spec?: string;
}

export interface Instance {
  part: string;
  /** model -> vehicle transform (column-major) */
  m: Mat4;
  /** unit-ish direction for the exploded view (vehicle frame) */
  explode?: [number, number, number];
}

export interface BomItem {
  category: 'printed' | 'electronics' | 'drivetrain' | 'hardware' | 'material';
  name: string;
  spec: string;
  qty: number;
  unit?: string; // pcs (default), mm, g
  note?: string;
}

export interface Warning {
  level: 'info' | 'warn' | 'error';
  msg: string;
  /** config paths whose change fixes it (the panel marks these rows) */
  paths?: string[];
  /** wider set of config path prefixes worth trying when looking for a fix */
  scope?: string[];
  /** part ids it is about (a clash pair, the lowest part) */
  parts?: string[];
  /** identity of the problem across small config changes (numbers and part sizes left out) */
  key?: string;
}

/** Why two parts clash when they do, and what fixes it: the check uses it instead of a bare "A clashes with B". */
export interface Explain {
  /** part id prefixes: a clash of any `a` with any `b` (either order) */
  a: string[];
  b: string[];
  why: string;
  paths: string[];
}

/**
 * A block the 3D view lets the user drag: its instances, where it stands (its centre, vehicle frame), how far
 * that may go, and whether that place was set by hand.
 */
export interface Block {
  id: 'battery' | 'deck' | 'servo';
  inst: number[];
  at: [number, number];
  range: { x0: number; x1: number; y0: number; y1: number };
  pinned: boolean;
  /** the servo on the plate: the knuckle arm it stands with, and how far it moves per mm of that (see drag.ts) */
  arm?: { len: number; perMm: number };
}

export interface Dimension {
  label: string;
  a: [number, number, number];
  b: [number, number, number];
  value: number;
}

/** Wheel-end that swings about a kingpin; used for the lock-to-lock sweep. */
export interface SteerGroup {
  label: string;
  pivot: [number, number, number];
  /** kingpin direction (unit) */
  axis: [number, number, number];
  /** instance indices that swing (knuckle, stub, rim, tyre, hub) */
  members: number[];
  /** wheel position this group picks up from addWheels */
  wheelAt: { x: number; side: 1 | -1 };
  /** where the tie rod / link joins the knuckle arm: the steering linkage follows it in the steer preview */
  tip?: [number, number, number];
  /**
   * printed drive joint in the knuckle: the instances between the axle shaft's yoke and the stub's
   * (block; a double cardan's blocks and centre yoke) and `s`, kingpin to the bend pin on either shaft.
   * They turn half the wheel's angle, centred between the bend pins.
   */
  joint?: { members: number[]; s: number };
}

/**
 * One screw: its shank runs from the tip `a` to `b`, where the head's underside rests (the head
 * sticks out beyond `b`, away from `a`). With `nut` a nut sits beyond `a`; without it the tip is
 * threaded into the part there. `csk`: countersunk head, flush at `b`. Tests check that every part
 * on the shank has a hole for it and that head and nut have room.
 */
export interface Fixing {
  a: [number, number, number];
  b: [number, number, number];
  m: number;
  what: string;
  /** stock length: the shank ends this far from `b`, past the nut or short of the bottom of its hole */
  len: number;
  /** beyond `a`: a lock nut (DIN 985) or a plain one */
  nut?: 'lock' | 'plain';
  /** the nut sits in a pocket of the part at the tip, flush with `a` */
  trap?: boolean;
  /** the nut lies with a flat against a wall: it cannot turn, no tool holds it */
  rest?: boolean;
  csk?: boolean;
  /** headless (DIN 913), its end at `b` */
  grub?: boolean;
  /** a pin: it sits in one part and slides in another */
  pin?: boolean;
  /** outer Ø of the washer under its head */
  washer?: number;
  /** a trapped nut starts this far from `a` */
  nutAt?: number;
  /** a second nut like it, in the other face of the part (a headless screw through it) */
  twin?: boolean;
  /** the screw's own mock-ups (the screw, its nut), where the preview shows them: not in its way */
  drawn?: string[];
  /** bought parts it is driven into: their mock-ups do not show the threaded hole */
  into?: string[];
  /** part id of the shaft's gear it sits in: turning it brings the screw round to any side */
  spins?: string;
}

/** What the vehicle weighs ready to drive, g (see weight.ts); `metal`: rods, screws, nuts, bearings, shocks. */
export interface VehicleWeight {
  total: number;
  print: number;
  battery: number;
  motors: number;
  servo: number;
  boards: number;
  metal: number;
}

export interface Assembly {
  parts: PartDef[];
  instances: Instance[];
  /** part-id pairs that touch by design (press fits, parts seated in pockets) */
  allow: [string, string][];
  /** reasons and fixes for clashes that a layout constraint explains */
  explain?: Explain[];
  steer: SteerGroup[];
  /** part ids moved by the steering linkage (tie rod, drag link, horn): not obstacles for the sweep */
  linkage: string[];
  /** what the 3D view lets the user drag */
  blocks?: Block[];
  /** other positions of the assembly to look for clashes in (suspension travel): moved instances */
  poses?: { label: string; moves: [number, Mat4][] }[];
  /** the front steering linkage as built: the preview and the sweep solve it (see linkage.ts) */
  kin?: SteerKin;
  /** part ids that roll on the ground (tyres, tracks): ignored by the belly-clearance check */
  rolling: string[];
  /** the screws that hold printed parts together (see `Fixing`) */
  fixings?: Fixing[];
  /** the heads those screws are bought with (countersunk and headless ones aside) */
  screwHead?: ScrewHead;
  bom: BomItem[];
  /** g of bought parts the preview does not draw: the bearings */
  loose?: number;
  warnings: Warning[];
  dims: Dimension[];
  stats: {
    overall: [number, number, number]; // L x W x H incl. wheels
    gearRatio: number; // motor turns per wheel turn
    topSpeedKmh?: number;
    turnRadius?: number; // mm, for servo steering
    trackLinks?: number;
    /** TPU belt teeth per side */
    beltTeeth?: number;
    /** needs the meshes: the worker fills it in */
    weight?: VehicleWeight;
  };
}
