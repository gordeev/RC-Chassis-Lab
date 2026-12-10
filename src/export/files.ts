/** Single entry point for every download the app offers (runs in the worker). */
import type { Assembly } from '../assembly/types';
import type { MeshData } from '../cad/evalManifold';
import type { Config } from '../model/config';
import { FINISH_HEX, ident } from './format';
import { bomToCsv } from './bom';
import { buildBundle, bundleFileName } from './bundle';
import { emitFreecadMacro } from './freecad';
import { emitOpenScad } from './openscad';
import { meshToStl } from './stl';
import { meshesTo3mf } from './threemf';

export interface FileOut { name: string; mime: string; data: Uint8Array }

const enc = new TextEncoder();

export function instanceCounts(asm: Assembly): Map<string, number> {
  const m = new Map<string, number>();
  for (const i of asm.instances) m.set(i.part, (m.get(i.part) ?? 0) + 1);
  return m;
}

export type ExportKind = 'zip' | 'stl' | '3mf' | 'freecad' | 'scad' | 'csv';

export function exportFile(what: ExportKind, cfg: Config, asm: Assembly, meshes: Map<string, MeshData>, partId?: string): FileOut {
  const base = ident(cfg.name) || 'rc_chassis';
  const counts = instanceCounts(asm);
  const printed = asm.parts.filter((p) => p.role === 'print');
  switch (what) {
    case 'stl': {
      const p = asm.parts.find((x) => x.id === partId) ?? printed[0];
      const m = meshes.get(p.id)!;
      return { name: `${p.id}_x${counts.get(p.id) ?? 1}.stl`, mime: 'model/stl', data: meshToStl(m, p.name) };
    }
    case '3mf': {
      const objs = printed.filter((p) => meshes.get(p.id)?.tris).map((p) => ({ name: p.name, mesh: meshes.get(p.id)!, copies: counts.get(p.id) ?? 1, color: FINISH_HEX[p.finish] }));
      return { name: `${base}.3mf`, mime: 'model/3mf', data: meshesTo3mf(objs, { bedX: cfg.print.bedX, bedY: cfg.print.bedY, title: cfg.name }) };
    }
    case 'scad':
      return { name: `${base}.scad`, mime: 'text/plain', data: enc.encode(emitOpenScad(asm.parts, asm.instances, { title: cfg.name, params: paramsOf(cfg) })) };
    case 'freecad':
      return { name: `${base}.FCMacro`, mime: 'text/x-python', data: enc.encode(emitFreecadMacro(asm.parts, asm.instances, { title: cfg.name, params: paramsOf(cfg) })) };
    case 'zip':
      return { name: bundleFileName(cfg), mime: 'application/zip', data: buildBundle({ cfg, asm, meshes: new Map([...meshes].filter(([id]) => printed.some((p) => p.id === id))) }) };
    case 'csv':
      return { name: `${base}_bom.csv`, mime: 'text/csv', data: enc.encode(bomToCsv(asm.bom)) };
  }
}

export function paramsOf(c: Config): Record<string, string | number> {
  return {
    type: c.type,
    wheelbase: c.body.wheelbase,
    track: c.body.track,
    clearance: c.body.clearance,
    wheels: `${c.wheels.d}x${c.wheels.w}`,
    motor: c.motor.name,
    servo: c.steering.kind === 'servo' ? c.servo.name : c.steering.kind === 'linear' ? c.linear.name : '-',
    battery: c.battery.name,
    material: c.print.material,
    tolerance: c.print.tol,
  };
}
