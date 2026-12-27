/**
 * Catalog record types. All dimensions in millimetres, masses in grams.
 * Coordinates of holes are documented per field.
 */

export type MotorKind =
  | 'can' // brushed can motor (130/180/280/370/380/390/540/550...)
  | 'brushless' // brushless inrunner (can), face mount like a can
  | 'n20' // micro metal gearmotor: inline gearbox in front of a flatted can
  | 'tt'; // yellow "TT" plastic gearmotor: box gearbox, output shaft perpendicular to the motor

export interface MotorSpec {
  id: string;
  name: string;
  kind: MotorKind;
  /** can diameter (n20/tt: motor can width across the round part) */
  d: number;
  /** distance across the two side flats ("срез боковинки"); 0 = fully round can */
  flat: number;
  /** can length without shaft and without the front boss */
  len: number;
  shaftD: number;
  /** visible shaft length in front of the boss */
  shaftLen: number;
  /** front bearing boss diameter and height (mount needs a relief hole) */
  bossD: number;
  bossH: number;
  /** face-mount screw holes: centre-to-centre spacing (0 = no face holes) */
  holeSpacing: number;
  /** a second pair of face holes at 90° with this spacing (0 = none), e.g. a 2845 brushless: 16 mm / 19 mm */
  holeSpacing2: number;
  /** nominal metric screw for the face holes: 2, 2.5, 3 */
  screw: number;
  /** how far a screw may go into the face: the thread there, short of the windings or gears (2 when not known) */
  thread?: number;
  /**
   * Gearbox for gearmotors (n20/tt). Box in front of the can.
   * n20: len along the motor axis, w x h cross-section, output shaft on the motor axis.
   * tt: len along the motor axis, w x h cross-section; output shaft perpendicular to the
   *     motor axis (along h) at `outX` from the gearbox front end, on the middle of w. `mount`: its two
   *     through holes, parallel to the shaft: how far behind it (toward the can), apart across w, Ø.
   */
  gearbox?: { len: number; w: number; h: number; outX: number; ratio: number; mount?: { back: number; apart: number; d: number } };
  voltage: string; // e.g. "3–6 V", "7.4 V"
  /** unloaded rpm at nominal voltage, or kv for brushless */
  rpm?: number;
  kv?: number;
  mass: number;
}

/**
 * Micro linear stepper actuator (lead screw + slider on a U-frame, often with a planetary gearhead).
 * Local frame: screw along X, centred on the frame; base bottom z=0; slider top at z = h.
 */
export interface LinearSpec {
  id: string;
  name: string;
  /** overall length (motor + gearhead + frame), frame width, height to the slider top */
  len: number;
  frameW: number;
  h: number;
  /** motor (+ gearhead) diameter and length, at the -X end */
  motorD: number;
  motorL: number;
  /** total slider travel, slider block length along the screw, pin hole in its top */
  stroke: number;
  sliderL: number;
  pinD: number;
  /** two mounting holes in the frame base, spacing along X (about the frame part's centre), diameter */
  holeSpacing: number;
  holeD: number;
  voltage: number;
  /** coil resistance per phase, Ω */
  ohm: number;
  mass: number;
  /** dimensions estimated from photos: measure yours */
  approx?: boolean;
}

export interface ServoSpec {
  id: string;
  name: string;
  /** main body (without ears): length along the ears, width, height from bottom to the top face */
  bodyL: number;
  bodyW: number;
  bodyH: number;
  /** ear-to-ear overall length, ear thickness and height of the ear's bottom face above the body bottom */
  flangeL: number;
  flangeT: number;
  flangeZ: number;
  /** ear holes: spacing along the length (centre-to-centre between the two ears), hole diameter */
  holeSpacing: number;
  holeD: number;
  /** distance between hole pairs across the width (0 = one hole per ear) */
  holeSpacingW: number;
  /** output spline centre distance from the nearest body end */
  shaftX: number;
  /** where a horn's hub sits: its lower face above the body bottom (the spline's tip stands higher) */
  shaftTopZ: number;
  splineD: number;
  /** spline tooth count, e.g. 21 (SG90), 25 (MG996R) */
  splineT: number;
  torque: number; // kg·cm at nominal voltage
  speed: number; // s/60°
  mass: number;
}

export interface BatterySpec {
  id: string;
  name: string;
  kind: 'cyl' | 'flat';
  /** cyl: cell diameter and length; flat: pack l x w x h */
  d?: number;
  len?: number;
  l?: number;
  w?: number;
  h?: number;
  /** cyl: nominal cell voltage; flat: pack voltage */
  voltage: number;
  capacity: number; // mAh (per cell for cyl)
  mass: number; // per cell for cyl, pack for flat
  chemistry: 'Li-ion' | 'LiPo' | 'NiMH' | 'LiFePO4';
  /** orientation in the holder (src/model/orient.ts): the size that stands up — 'w' on its side (cells stacked), 'l' on its end (flat only) */
  up?: 'w' | 'l';
  /** 90: along/across the car the other way from the automatic choice */
  rot?: 0 | 90;
}

export type BoardRole = 'esc' | 'rx' | 'mcu' | 'driver' | 'bec' | 'other';

export interface BoardSpec {
  id: string;
  name: string;
  role: BoardRole;
  l: number;
  w: number;
  /** height incl. tallest component */
  h: number;
  /** mounting hole centres from the board's lower-left corner (x along l, y along w); empty = no holes */
  holes: { x: number; y: number }[];
  holeD: number;
  /** turned 90° on the deck from the automatic orientation (flat: long side along X; standing: face along X) */
  rot?: 0 | 90;
  /** which of its sizes stands up: 'h' flat (default), 'w' on its long edge, 'l' on its short edge (src/model/orient.ts) */
  up?: 'l' | 'w' | 'h';
  /** motor channels the board drives itself (a receiver with built-in drivers: 2) */
  motorOut?: number;
  /** supply voltage range, V */
  vin?: [number, number];
  /** battery/servo connector on the board, e.g. "PH2.0", "XH2.54" */
  connector?: string;
  /** g; unknown: judged by its size (src/assembly/weight.ts) */
  mass?: number;
  /** sizes are catalogue estimates, not measured from the real board */
  approx?: boolean;
  /** how far its pins stick out below the board, mm: the deck lifts it over them (none or 0: wires soldered on) */
  under?: number;
  /** sold with pin headers, mostly soldered pointing down */
  pins?: boolean;
  /** how far a module (an antenna) reaches past the board's end at x = l, counted in `l` */
  over?: number;
}

export interface SpringSpec {
  id: string;
  name: string;
  wireD: number;
  od: number;
  freeLen: number;
  /** spring rate N/mm */
  rate: number;
}

export interface BearingSpec {
  id: string; // e.g. "MR105"
  d: number; // bore
  D: number; // outer
  B: number; // width
}

/** A hand-typed bearing size (bore x outer x width) for sizes outside the catalogue. */
export interface CustomBearingSize {
  d: number; // bore
  D: number; // outer
  B: number; // width
}

export interface ScrewSpec {
  m: number; // nominal, e.g. 3
  clearance: number; // clearance hole diameter for printing
  tap: number; // hole diameter to self-tap into plastic
  headD: number; // socket cap head diameter
  headH: number;
  cskD: number; // countersunk (DIN 7991) head diameter
  cskH: number; // and height
  nutAF: number; // nut across flats
  nutH: number;
  insertD: number; // heat-set insert hole diameter
  insertL: number;
}
