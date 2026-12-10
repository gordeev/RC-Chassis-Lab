import { describe as group, expect, it } from 'vitest';
import type { Assembly } from '../src/assembly/types';
import type { MeshData } from '../src/cad/evalManifold';
import { mergeDeep, normalizeConfig, type ConfigPatch } from '../src/model/config';
import { presetConfig } from '../src/model/presets';
import { describe, runChecks } from './helpers/checkRun';

/** Vehicle-frame bounding box of every instance of the parts whose id matches `rx`. */
function boxes(asm: Assembly, meshes: Map<string, MeshData>, rx: RegExp): { lo: number[]; hi: number[] }[] {
  const out: { lo: number[]; hi: number[] }[] = [];
  for (const inst of asm.instances) {
    if (!rx.test(inst.part)) continue;
    const m = meshes.get(inst.part)!;
    const e = inst.m;
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < 8; k++) {
      const x = k & 1 ? m.max[0] : m.min[0];
      const y = k & 2 ? m.max[1] : m.min[1];
      const z = k & 4 ? m.max[2] : m.min[2];
      const p = [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]];
      for (let i = 0; i < 3; i++) {
        lo[i] = Math.min(lo[i], p[i]);
        hi[i] = Math.max(hi[i], p[i]);
      }
    }
    out.push({ lo, hi });
  }
  return out;
}

const cfgOf = (id: 'truck' | 'crawler', patch: ConfigPatch = {}) => {
  const base = presetConfig(id);
  return normalizeConfig(mergeDeep(base, patch), base);
};

group('solid-axle suspension is attached to the frame', () => {
  it('coil: two parallel links per side between an axle lug and a hanger under the tray, clear of everything', async () => {
    const { asm, res, meshes } = await runChecks(cfgOf('truck'));
    expect(res.clashes.length, describe(asm, res)).toBe(0);
    const links = asm.instances.filter((i) => /^susp-link-\d+$/.test(i.part));
    expect(links.length).toBe(8);
    const hangers = boxes(asm, meshes, /^link-hanger-/);
    const tray = boxes(asm, meshes, /^tray/);
    const trayBottom = Math.min(...tray.map((b) => b.lo[2]));
    expect(hangers.length).toBe(4);
    for (const h of hangers) expect(h.hi[2]).toBeCloseTo(trayBottom, 1);
    // links never hang below the axle housings
    const axleBottom = Math.min(...boxes(asm, meshes, /^axle-(front|rear)-bottom$/).map((b) => b.lo[2]));
    for (const b of boxes(asm, meshes, /^susp-link-\d+$/)) expect(b.lo[2]).toBeGreaterThan(axleBottom);
  });

  it('rigid: the housing posts reach the rails', async () => {
    const { asm, res, meshes } = await runChecks(cfgOf('crawler', { suspension: { kind: 'rigid' } }));
    expect(res.clashes.length, describe(asm, res)).toBe(0);
    const railBottom = Math.min(...boxes(asm, meshes, /^frame-rail/).map((b) => b.lo[2]));
    for (const b of boxes(asm, meshes, /^axle-(front|rear)-top$/)) expect(b.hi[2]).toBeGreaterThanOrEqual(railBottom - 0.1);
  });
});
