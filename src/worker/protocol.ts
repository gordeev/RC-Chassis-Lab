import type { Assembly, PartDef } from '../assembly/types';
import type { ExportKind } from '../export/files';
import type { Config } from '../model/config';

export type PartMeta = Omit<PartDef, 'node'> & {
  volume: number; // mm³
  min: [number, number, number];
  max: [number, number, number];
  tris: number;
  fitsBed: boolean;
};

export interface MeshPayload {
  id: string;
  positions: Float32Array;
  indices: Uint32Array;
}

export type ToWorker =
  | { type: 'build'; seq: number; cfg: Config }
  | { type: 'export'; seq: number; cfg: Config; what: ExportKind; partId?: string };

export type FromWorker =
  | { type: 'ready' }
  | { type: 'progress'; seq: number; done: number; total: number }
  | { type: 'result'; seq: number; parts: PartMeta[]; meshes: MeshPayload[]; asm: Omit<Assembly, 'parts'>; ms: number }
  | { type: 'file'; seq: number; name: string; mime: string; data: Uint8Array }
  | { type: 'error'; seq: number; message: string };
