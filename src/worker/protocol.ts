import type { SteerLimit } from '../assembly/check';
import type { ScrewAccess } from '../assembly/fasten';
import type { Remedy } from '../assembly/remedies';
import type { Assembly, PartDef, Warning } from '../assembly/types';
import type { ExportKind } from '../export/files';
import type { Config } from '../model/config';

export type PartMeta = Omit<PartDef, 'node'> & {
  volume: number; // mm³
  /** one of them on the scales, g */
  grams: number;
  min: [number, number, number];
  max: [number, number, number];
  tris: number;
  fitsBed: boolean;
};

export interface MeshPayload {
  id: string;
  /** hash of the part's CSG tree: same key, same geometry */
  key: string;
  positions: Float32Array;
  indices: Uint32Array;
}

/** Shared volume of two parts, vehicle frame. */
export interface ClashPayload {
  a: string;
  b: string;
  volume: number;
  positions: Float32Array;
  indices: Uint32Array;
}

export interface ChecksPayload {
  clashes: ClashPayload[];
  steer: SteerLimit | null;
  ground: { z: number; part: string } | null;
  warnings: Warning[];
  passed: string[];
  /** per screw of `asm.fixings` */
  screws: ScrewAccess[];
  ms: number;
}

export type ToWorker =
  | { type: 'build'; seq: number; cfg: Config }
  | { type: 'export'; seq: number; cfg: Config; what: ExportKind; partId?: string }
  /** search single-setting fixes for `warning` (runs in its own worker: terminate it to cancel) */
  | { type: 'remedies'; seq: number; cfg: Config; warning: Warning; baseline: Warning[] }
  /** steering preview of build `build`: inner wheel at `deg` (+ = left) */
  | { type: 'steer'; seq: number; build: number; deg: number };

/** Extra transform per moving instance (index into asm.instances), column-major 4×4. */
export interface PoseEntry {
  k: number;
  m: number[];
}

export type FromWorker =
  | { type: 'ready' }
  | { type: 'progress'; seq: number; done: number; total: number }
  | { type: 'result'; seq: number; parts: PartMeta[]; meshes: MeshPayload[]; asm: Omit<Assembly, 'parts'>; ms: number }
  | ({ type: 'checks'; seq: number } & ChecksPayload)
  | { type: 'file'; seq: number; name: string; mime: string; data: Uint8Array }
  | { type: 'remedy'; seq: number; key: string; remedy: Remedy }
  | { type: 'remedy-progress'; seq: number; key: string; probes: number }
  | { type: 'remedies-done'; seq: number; key: string; probes: number }
  | { type: 'steer'; seq: number; build: number; deg: number; pose: PoseEntry[]; clashes: ClashPayload[] }
  | { type: 'error'; seq: number; message: string };
