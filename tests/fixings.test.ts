import { describe as group, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { checkAssembly } from '../src/assembly/check';
import type { Assembly, Fixing } from '../src/assembly/types';
import { cyl } from '../src/cad/csg';
import { makeCheckOps } from '../src/cad/checkOps';
import { screwSpec } from '../src/model/catalog/hardware';
import { normalizeConfig, type Config } from '../src/model/config';
import { PRESETS, VARIANTS, presetConfig, variantConfig } from '../src/model/presets';
import { alignZ } from '../src/parts/steering';
import { evalForTests } from './helpers/checkRun';

// Every printed joint is held by screws that can actually go in: a hole in each part on the shank,
// room for the head and the nut, and something on both sides of the joint.
const configs: [string, Config][] = [
  ...PRESETS.flatMap((p) => [
    [p.id, presetConfig(p.id)] as [string, Config],
    ...VARIANTS.filter((v) => v.type === p.id).map((v) => [`${p.id}/${v.id}`, variantConfig(p.id, v.id)] as [string, Config]),
  ]),
  ['buggy, servo on the plate', normalizeConfig({ steering: { servoMount: 'plate' } }, presetConfig('buggy'))],
  ['buggy, servo over the beam, split links', normalizeConfig({ steering: { linkage: 'split' } }, presetConfig('buggy'))],
  ['mini buggy, standing servo, split links', normalizeConfig({ steering: { linkage: 'split' } }, variantConfig('buggy', 'mini-n20'))],
  ['mini buggy, standing servo, rod', normalizeConfig({ steering: { linkage: 'rod' } }, variantConfig('buggy', 'mini-n20'))],
  ['buggy, plate servo lying on its side (left)', normalizeConfig({ steering: { servoMount: 'plate', servoOrient: 'side-left' } }, presetConfig('buggy'))],
  ['mini buggy, servo lying on its side (right)', normalizeConfig({ steering: { servoOrient: 'side-right' } }, variantConfig('buggy', 'mini-n20'))],
  ['buggy, linear steering 45°', normalizeConfig({ steering: { kind: 'linear', maxAngle: 45 } }, presetConfig('buggy'))],
  ['tank, TPU belt', normalizeConfig({ tracks: { kind: 'belt' } }, presetConfig('tank'))],
  ['tank, idler tensioner', normalizeConfig({ tracks: { tensioner: true } }, presetConfig('tank'))],
  ['mini tank (N20), TPU belt, idler tensioner', normalizeConfig({ tracks: { kind: 'belt', tensioner: true } }, variantConfig('tank', 'mini-n20'))],
  ['truck, leaf springs', normalizeConfig({ suspension: { kind: 'leaf' } }, presetConfig('truck'))],
];

/** Parts whose material rings the shank (the parts the screw holds together). */
type Evaluated = Awaited<ReturnType<typeof evalForTests>>;

function clamped(asm: Assembly, f: Fixing, { ev, meshes }: Evaluated): string[] {
  const sp = screwSpec(f.m);
  const { tf, len } = alignZ(f.a, f.b);
  const r = sp.clearance / 2 + 1;
  const ring = cyl(r, len, { seg: 16 });
  const lo = [0, 1, 2].map((i) => Math.min(f.a[i], f.b[i]) - r);
  const hi = [0, 1, 2].map((i) => Math.max(f.a[i], f.b[i]) + r);
  const out = new Set<string>();
  for (const inst of asm.instances) {
    const p = asm.parts.find((q) => q.id === inst.part)!;
    if (p.role !== 'print') continue;
    // world box of the instance first: most parts are nowhere near the screw
    const m = meshes.get(p.id)!;
    const c = [0, 1, 2].map((i) => inst.m[12 + i]);
    const ext = [0, 1, 2].map((i) => [0, 1, 2].reduce((e, j) => e + Math.abs(inst.m[j * 4 + i]) * Math.max(Math.abs(m.min[j]), Math.abs(m.max[j])), 0));
    if ([0, 1, 2].some((i) => c[i] + ext[i] < lo[i] || c[i] - ext[i] > hi[i])) continue;
    if (ev.intersection(ring, tf.m, p.node, inst.m, false).volume > 1) out.add(p.id.replace(/-\d+$/, ''));
  }
  return [...out];
}

group('every screw goes in', () => {
  for (const [name, cfg] of configs) {
    it(name, async () => {
      const asm = buildAssembly(cfg);
      const { ev, meshes } = await evalForTests(asm);
      const res = checkAssembly(asm, makeCheckOps(ev, asm, meshes), { clearance: cfg.body.clearance, maxAngle: null, withMeshes: false });
      expect(asm.fixings?.length ?? 0).toBeGreaterThan(8);
      expect(res.warnings.filter((w) => w.key?.startsWith('fix:')).map((w) => w.msg)).toEqual([]);
      expect(res.passed.some((p) => p.startsWith('Винты ('))).toBe(true);
      // each screw holds at least two parts together; one with its own nut (an axle) stands on a single part
      for (const f of asm.fixings!) {
        const least = f.drawn?.some((id) => id.endsWith('-nut')) ? 1 : 2;
        expect(clamped(asm, f, { ev, meshes }).length, `${f.what} at ${f.a.map((v) => v.toFixed(1))}`).toBeGreaterThanOrEqual(least);
      }
    }, 120000);
  }
});

group('tank: the side plates bolt to the hull', () => {
  it('four screws through each side plate into a slotted lip of the hull, nuts in the slots', async () => {
    const asm = buildAssembly(presetConfig('tank'));
    const evd = await evalForTests(asm);
    const sides = asm.fixings!.filter((f) => f.what === 'борт к днищу');
    expect(sides).toHaveLength(4);
    for (const f of sides) {
      // horizontal, across the side plate
      expect(Math.abs(f.a[2] - f.b[2])).toBeLessThan(1e-6);
      expect(Math.abs(f.a[1])).toBeLessThan(Math.abs(f.b[1]));
      const parts = clamped(asm, f, evd);
      expect(parts).toContain('side-plate');
      expect(parts).toContain('hull-plate');
    }
    const nuts = asm.bom.find((b) => b.name === 'Гайка DIN 934' && b.spec === 'M3');
    expect(nuts?.qty).toBeGreaterThanOrEqual(4);
  }, 60000);
});

group('plate screws come with their nuts', () => {
  for (const id of ['buggy', 'truck', 'skid'] as const) {
    it(id, () => {
      const asm = buildAssembly(presetConfig(id));
      const through = asm.fixings!.filter((f) => f.nut).length;
      const nuts = asm.bom.filter((b) => b.name.startsWith('Гайка') && b.spec === `M${asm.fixings![0].m}`).reduce((n, b) => n + b.qty, 0);
      expect(nuts).toBeGreaterThanOrEqual(through);
      // the screws counted by the plate carry their notes
      expect(asm.bom.some((b) => b.name.startsWith('Винт') && !!b.note)).toBe(true);
    });
  }
});

group('the buggy bumpers share screws with what stands on the plate end', () => {
  it('the front bumper hangs on the front beam screws', () => {
    const asm = buildAssembly(presetConfig('buggy'));
    expect(asm.bom.some((b) => b.name.startsWith('Винт') && (b.note ?? '').includes('передняя балка + бампер'))).toBe(true);
  });
});
