import type { S3 } from '../cad/csg';
import type { Mat4 } from '../cad/transform';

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
}

export interface Dimension {
  label: string;
  a: [number, number, number];
  b: [number, number, number];
  value: number;
}

export interface Assembly {
  parts: PartDef[];
  instances: Instance[];
  bom: BomItem[];
  warnings: Warning[];
  dims: Dimension[];
  stats: {
    overall: [number, number, number]; // L x W x H incl. wheels
    gearRatio: number; // motor turns per wheel turn
    topSpeedKmh?: number;
    turnRadius?: number; // mm, for servo steering
    trackLinks?: number;
  };
}
