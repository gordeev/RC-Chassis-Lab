import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { steerPose } from '../src/assembly/check';
import { solveSteer } from '../src/assembly/linkage';
import type { Assembly } from '../src/assembly/types';
import { makeCheckOps } from '../src/cad/checkOps';
import { mul, translation } from '../src/cad/transform';
import { mergeDeep, normalizeConfig, type Config } from '../src/model/config';
import { VARIANTS, presetConfig, variantConfig } from '../src/model/presets';
import { evalForTests, runChecks } from './helpers/checkRun';

const solid: [string, Config][] = [
  ['truck', presetConfig('truck')],
  ['crawler', presetConfig('crawler')],
  ...VARIANTS.filter((v) => v.type === 'truck' || v.type === 'crawler').map((v): [string, Config] => [`${v.type}/${v.id}`, variantConfig(v.type, v.id)]),
];
/** Those with the servo in front of the diff housing and a drag link across the car. */
const across = solid.filter(([, c]) => buildAssembly(c).parts.some((p) => p.id.startsWith('drag-link')));

const vary = (c: Config, patch: Parameters<typeof mergeDeep>[1]) => normalizeConfig(mergeDeep(c, patch), c);
const only = (asm: Assembly, re: RegExp) => asm.instances.map((_, k) => k).filter((k) => re.test(asm.instances[k].part));
const DRAG = /^(servo|horn-ext|drag-link)/;
const FRAME = /^(frame-rail|cross-member|tray|top-deck|bumper)/;

/** Parts of the steering that touch each other or anything else on the way from lock to lock. */
async function touching(c: Config): Promise<string[]> {
  const asm = buildAssembly(c);
  const { ev, meshes } = await evalForTests(asm);
  const ops = makeCheckOps(ev, asm, meshes);
  const allowed = new Set(asm.allow.flatMap(([a, b]) => [`${a}|${b}`, `${b}|${a}`]));
  const max = c.steering.maxAngle;
  const out = new Set<string>();
  for (let n = -10; n <= 10; n++) {
    const pose = steerPose(asm, (max * n) / 10, { wheelbase: c.body.wheelbase, ackermann: c.steering.ackermann });
    const at = asm.instances.map((i, k) => (pose.has(k) ? mul(pose.get(k)!, i.m) : i.m));
    for (const i of only(asm, /^(horn-ext|drag-link|link-\d|knuckle)/)) {
      asm.instances.forEach((other, j) => {
        const pair = [asm.instances[i].part, other.part];
        if (i === j || allowed.has(pair.join('|')) || out.has(pair.join(' × ')) || out.has([...pair].reverse().join(' × '))) return;
        if (ops.intersect(pair[0], at[i], pair[1], at[j], false).volume > 0.5) out.add(pair.join(' × '));
      });
    }
  }
  return [...out];
}

describe('steering of a solid front axle', () => {
  it('the drag link across the car is what trucks and crawlers have by default', () => {
    expect(across.map(([n]) => n)).toEqual(expect.arrayContaining(['truck', 'crawler', 'truck/short', 'crawler/short', 'crawler/links']));
  });

  for (const [name, c] of solid) {
    it(`${name}: the servo turns the wheels to the set angle both ways, nothing clashes`, async () => {
      const { asm, res } = await runChecks(c);
      const max = c.steering.maxAngle;
      expect(res.clashes).toEqual([]);
      const all = [...asm.warnings, ...res.warnings];
      expect(all.filter((w) => w.level === 'error').map((w) => w.msg)).toEqual([]);
      expect(all.filter((w) => w.key === 'steer' || /мёртвая точка/.test(w.msg)).map((w) => w.msg)).toEqual([]);
      expect([res.steer?.left, res.steer?.right]).toEqual([max, max]);
      for (const deg of [max, -max]) {
        const s = solveSteer(asm.kin!, deg);
        expect(s.ok).toBe(true);
        expect(s.reached).toBeCloseTo(deg, 1);
        // well inside what a servo turns
        expect(Math.abs(s.horn)).toBeLessThan(45);
      }
    }, 60000);
  }

  for (const [name, c] of across) {
    it(`${name}: horn, links and knuckles pass each other and everything else from lock to lock`, async () => {
      expect(await touching(c)).toEqual([]);
    }, 60000);

    it(`${name}: the servo rides on the axle, no lower than the diff housing, and the axle can rise 4 mm under the frame`, async () => {
      const asm = buildAssembly(c);
      const { ev, meshes } = await evalForTests(asm);
      const ops = makeCheckOps(ev, asm, meshes);
      const low = (k: number) => meshes.get(asm.instances[k].part)!.positions.reduce((m, _, i, p) => (i % 3 ? m : Math.min(m, asm.instances[k].m[2] * p[i] + asm.instances[k].m[6] * p[i + 1] + asm.instances[k].m[10] * p[i + 2] + asm.instances[k].m[14])), Infinity);
      const [servo] = only(asm, /^servo$/);
      const [housing] = only(asm, /^axle-front-bottom$/);
      expect(low(servo)).toBeGreaterThan(low(housing) - 0.05);
      for (const deg of [0, c.steering.maxAngle, -c.steering.maxAngle]) {
        const pose = steerPose(asm, deg, { wheelbase: c.body.wheelbase, ackermann: c.steering.ackermann });
        for (const i of only(asm, DRAG)) for (const j of only(asm, FRAME)) {
          const m = mul(translation(0, 0, 4), mul(pose.get(i) ?? translation(0, 0, 0), asm.instances[i].m));
          expect(ops.intersect(asm.instances[i].part, m, asm.instances[j].part, asm.instances[j].m, false).volume, `${asm.instances[i].part} × ${asm.instances[j].part} at ${deg}°`).toBeLessThan(0.5);
        }
      }
    }, 60000);
  }

  // what the user is likely to change next: the servo, the drive (another knuckle), the axle, no Ackermann
  const changes: [string, string, Parameters<typeof mergeDeep>[1]][] = [
    ['crawler', 'rear drive only', { drive: { layout: 'rwd' } }],
    ['crawler', 'without Ackermann', { steering: { ackermann: false } }],
    ['crawler', '6 mm axles', { drive: { axleD: 6 } }],
    ['truck', 'without Ackermann', { steering: { ackermann: false } }],
    ['truck', '4×4', { drive: { layout: 'awd' } }],
  ];
  for (const [type, what, patch] of changes) {
    it(`${type}, ${what}: still the whole angle, still clear`, async () => {
      const c = vary(presetConfig(type as Config['type']), patch);
      const { res } = await runChecks(c);
      expect([res.steer?.left, res.steer?.right]).toEqual([c.steering.maxAngle, c.steering.maxAngle]);
      expect(await touching(c)).toEqual([]);
    }, 60000);
  }
});
