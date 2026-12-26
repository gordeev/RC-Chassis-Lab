import { describe as group, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { checkAssembly } from '../src/assembly/check';
import type { Fixing } from '../src/assembly/types';
import { makeCheckOps } from '../src/cad/checkOps';
import { cloneSpec, getMotor, getServo, getSpring } from '../src/model/catalog';
import { screwHead } from '../src/model/catalog/hardware';
import { normalizeConfig, type Config } from '../src/model/config';
import { PRESETS, VARIANTS, presetConfig, variantConfig } from '../src/model/presets';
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

group('every screw goes in', () => {
  for (const [name, cfg] of configs) {
    it(name, async () => {
      const asm = buildAssembly(cfg);
      const { ev, meshes } = await evalForTests(asm);
      const res = checkAssembly(asm, makeCheckOps(ev, asm, meshes), { clearance: cfg.body.clearance, maxAngle: null, withMeshes: false });
      expect(asm.fixings?.length ?? 0).toBeGreaterThan(8);
      expect(res.warnings.filter((w) => w.key?.startsWith('fix:')).map((w) => w.msg)).toEqual([]);
      expect(res.passed.some((p) => p.startsWith('Винты ('))).toBe(true);
      // and comes out again: a tool gets to every one, whatever has to come off first
      expect(res.screws).toHaveLength(asm.fixings!.length);
      expect(res.screws!.filter((a) => a.way === null)).toEqual([]);
    }, 120000);
  }
});

group('other heads', () => {
  // (a hex bolt needs a spanner beside its head: some places have none, and the check says so)
  for (const kind of ['button', 'pan'] as const) for (const { id } of PRESETS) it(`${id}, ${kind}`, async () => {
    const cfg = normalizeConfig({ print: { screwHead: kind } }, presetConfig(id));
    const asm = buildAssembly(cfg);
    const { ev, meshes } = await evalForTests(asm);
    const res = checkAssembly(asm, makeCheckOps(ev, asm, meshes), { clearance: cfg.body.clearance, maxAngle: null, withMeshes: false });
    expect(res.warnings.filter((w) => w.key?.startsWith('fix:')).map((w) => w.msg)).toEqual([]);
    expect(asm.bom.some((b) => b.name === screwHead(3, kind).name)).toBe(true);
  }, 60000);
});

group('places that used to be bad', () => {
  const bad: [string, Config][] = [
    ['low buggy: the rear screws of the front beam', normalizeConfig({ body: { clearance: 12 } }, presetConfig('buggy'))],
    ['low on-road buggy', normalizeConfig({ body: { clearance: 5 } }, variantConfig('buggy', 'onroad'))],
    ['crawler with a small servo on the axle', normalizeConfig({ servo: cloneSpec(getServo('mg90s')!) }, presetConfig('crawler'))],
    ['truck on short springs', normalizeConfig({ suspension: { kind: 'coil', spring: cloneSpec(getSpring('mini-24')!) } }, presetConfig('truck'))],
    ['tank on 130 motors changed to N20', normalizeConfig({ motor: cloneSpec(getMotor('n20')!) }, variantConfig('tank', 'm130'))],
    ['tank on M4', normalizeConfig({ print: { screw: 4 } }, presetConfig('tank'))],
    ['truck on M4: the splice plate is as thick as its nuts need', normalizeConfig({ print: { screw: 4 } }, presetConfig('truck'))],
    ['truck on a shorter base: hangers of one rounded size, two shapes', normalizeConfig({ body: { wheelbase: 286 } }, presetConfig('truck'))],
    ['short buggy: one row of screws in the front beam', normalizeConfig({ body: { length: 225 } }, presetConfig('buggy'))],
    ['narrow small buggy: the kingpins over the plate', normalizeConfig({ body: { width: 76 } }, variantConfig('buggy', 'mini-n20'))],
    ['skid with a short base: the cradles inside the plate', normalizeConfig({ body: { wheelbase: 180 } }, presetConfig('skid'))],
    ['wide tank: long bosses under the wheels', normalizeConfig({ body: { track: 180 } }, presetConfig('tank'))],
    ['crawler on 6 mm axles', normalizeConfig({ drive: { axleD: 6 } }, variantConfig('crawler', 'links'))],
    ['drift car that hardly steers', normalizeConfig({ steering: { maxAngle: 10 } }, variantConfig('buggy', 'drift'))],
  ];
  for (const [name, cfg] of bad) it(name, async () => {
    const asm = buildAssembly(cfg);
    const { ev, meshes } = await evalForTests(asm);
    const res = checkAssembly(asm, makeCheckOps(ev, asm, meshes), { clearance: cfg.body.clearance, maxAngle: null, withMeshes: false });
    expect([...asm.warnings, ...res.warnings].filter((w) => w.level === 'error' || w.key?.startsWith('fix:')).map((w) => w.msg)).toEqual([]);
  }, 60000);
});

group('tank: the side plates bolt to the hull', () => {
  it('four screws through each side plate into a slotted lip of the hull, nuts in the slots', async () => {
    const asm = buildAssembly(presetConfig('tank'));
    const { ev, meshes } = await evalForTests(asm);
    const res = checkAssembly(asm, makeCheckOps(ev, asm, meshes), { clearance: 0, maxAngle: null, withMeshes: false });
    const sides = asm.fixings!.filter((f) => f.what === 'борт к днищу');
    expect(sides).toHaveLength(4);
    for (const f of sides) {
      // horizontal, across the side plate
      expect(Math.abs(f.a[2] - f.b[2])).toBeLessThan(1e-6);
      expect(Math.abs(f.a[1])).toBeLessThan(Math.abs(f.b[1]));
      const parts = res.screws![asm.fixings!.indexOf(f)].holds.map((k) => asm.instances[k].part);
      expect(parts).toContain(f.b[1] > 0 ? 'side-plate-l' : 'side-plate-r');
      expect(parts.some((id) => id.startsWith('hull-plate'))).toBe(true);
    }
    const nuts = asm.bom.find((b) => b.name === 'Гайка DIN 934' && b.spec === 'M3');
    expect(nuts?.qty).toBeGreaterThanOrEqual(4);
  }, 60000);
});

group('the shopping list has exactly the screws and nuts that stand on the model', () => {
  // the linear actuator's two self-tappers are bought without a place on the model
  for (const [name, cfg] of configs) it(name, () => {
    const asm = buildAssembly(cfg);
    const count = (list: string[]) => {
      const n: Record<string, number> = {};
      for (const k of list) n[k] = (n[k] ?? 0) + 1;
      return n;
    };
    const bought = (re: RegExp) => Object.fromEntries(asm.bom.filter((b) => re.test(b.name)).map((b) => [`${b.name} ${b.spec}`, b.qty]));
    const kind = (f: Fixing) => screwHead(f.m, cfg.print.screwHead, f.grub ? 'grub' : f.csk ? 'csk' : 'head').name;
    expect(bought(/^(Винт|Болт|Установочный винт)/)).toEqual(count(asm.fixings!.map((f) => `${kind(f)} M${f.m}×${f.len}`)));
    expect(bought(/^Гайка/)).toEqual(count(asm.fixings!.filter((f) => f.nut).flatMap((f) => (f.twin ? [f, f] : [f])).map((f) => `${f.nut === 'lock' ? 'Гайка самоконтрящаяся DIN 985' : 'Гайка DIN 934'} M${f.m}`)));
  });
});

group('the crawler’s rails are one part, either side up', () => {
  it('a bumper is swapped without printing the rails again', () => {
    const rail = (bumperMount: 'rigid' | 'spring') => buildAssembly(normalizeConfig({ body: { bumpers: true, bumperMount } }, presetConfig('crawler'))).parts.filter((p) => p.id.startsWith('frame-rail')).map((p) => p.node);
    expect(rail('spring')).toEqual(rail('rigid'));
  });
});

group('the buggy bumpers share screws with what stands on the plate end', () => {
  it('the front bumper hangs on the front beam screws', () => {
    const asm = buildAssembly(presetConfig('buggy'));
    expect(asm.bom.some((b) => b.name.startsWith('Винт') && (b.note ?? '').includes('передняя балка + бампер'))).toBe(true);
  });
});
