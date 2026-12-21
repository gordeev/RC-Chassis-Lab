import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import type { Assembly } from '../src/assembly/types';
import { ManifoldEvaluator, loadManifold } from '../src/cad/evalManifold';
import { apply } from '../src/cad/transform';
import { normalizeConfig, type Config } from '../src/model/config';
import { PRESETS, presetConfig, variantConfig, VARIANTS } from '../src/model/presets';

type Box = { min: number[]; max: number[] };

function worldBox(ev: ManifoldEvaluator, asm: Assembly, k: number, cache: Map<string, Float32Array>): Box {
  const inst = asm.instances[k];
  let p = cache.get(inst.part);
  if (!p) {
    p = ev.toMesh(asm.parts.find((q) => q.id === inst.part)!.node).positions;
    cache.set(inst.part, p);
  }
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) {
    const w = apply(inst.m, [p[i], p[i + 1], p[i + 2]]);
    for (let d = 0; d < 3; d++) {
      min[d] = Math.min(min[d], w[d]);
      max[d] = Math.max(max[d], w[d]);
    }
  }
  return { min, max };
}

// Every wheel is clamped on its axle by a set-screw collar: the axle has to run through the collar
// (set screw on the shaft) and stop at its outer face, not stick out of the wheel. A collar further in,
// which keeps an axle from sliding in its bearings, has the axle run on through it to the wheel's.
describe('wheel axles end in their collars', () => {
  const cases: [string, Config][] = [
    ...PRESETS.map((p): [string, Config] => [p.id, presetConfig(p.id)]),
    ...VARIANTS.map((v): [string, Config] => [`${v.type}/${v.id}`, variantConfig(v.type, v.id)]),
    ['buggy, bearing hubs', normalizeConfig({ wheels: { hub: 'bearing' } }, presetConfig('buggy'))],
    ['buggy, hex 12 hubs', normalizeConfig({ wheels: { hub: 'hex12' } }, presetConfig('buggy'))],
    ['truck, beadlock bearing hubs', normalizeConfig({ wheels: { hub: 'bearing', rim: 'beadlock' } }, presetConfig('truck'))],
  ];
  it('through the collar, never past it', async () => {
    const ev = new ManifoldEvaluator(await loadManifold());
    for (const [name, cfg] of cases) {
      const asm = buildAssembly(cfg);
      const cache = new Map<string, Float32Array>();
      const rods = asm.instances.map((i, k) => [i, k] as const).filter(([i]) => i.part.startsWith('axle-') || i.part === 'stub-axle').map(([, k]) => worldBox(ev, asm, k, cache));
      const collars = asm.instances.map((i, k) => [i, k] as const).filter(([i]) => i.part.startsWith('collar-')).map(([, k]) => worldBox(ev, asm, k, cache));
      collars.forEach((cb) => {
        const cx = (cb.min[0] + cb.max[0]) / 2;
        const cz = (cb.min[2] + cb.max[2]) / 2;
        const s = cb.min[1] + cb.max[1] > 0 ? 1 : -1;
        const inner = s > 0 ? cb.min[1] : -cb.max[1];
        const outer = s > 0 ? cb.max[1] : -cb.min[1];
        const ends = rods.filter((r) => r.min[0] <= cx && cx <= r.max[0] && r.min[2] <= cz && cz <= r.max[2]).map((r) => (s > 0 ? r.max[1] : -r.min[1]));
        const where = `${name}: collar at x ${cx.toFixed(0)} y ${(s * outer).toFixed(1)}`;
        expect(ends.length, where).toBeGreaterThan(0);
        const end = Math.max(...ends);
        expect(end, `${where}: axle ends ${end.toFixed(1)}, collar ${inner.toFixed(1)}..${outer.toFixed(1)}`).toBeGreaterThan(inner + 1);
        const last = !collars.some((q) => q.min[0] <= cx && cx <= q.max[0] && q.min[2] <= cz && cz <= q.max[2] && (s > 0 ? q.max[1] : -q.min[1]) > outer + 0.01);
        if (last) expect(end, `${where}: axle ends ${end.toFixed(1)}, collar ${inner.toFixed(1)}..${outer.toFixed(1)}`).toBeLessThanOrEqual(outer + 0.01);
      });
    }
  }, 120000);
});
