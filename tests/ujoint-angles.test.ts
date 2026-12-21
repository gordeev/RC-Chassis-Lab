import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { steerPose } from '../src/assembly/check';
import { makeCheckOps } from '../src/cad/checkOps';
import { cyl } from '../src/cad/csg';
import { apply, mul, rotY, translation } from '../src/cad/transform';
import { normalizeConfig } from '../src/model/config';
import { presetConfig, variantConfig } from '../src/model/presets';
import { uJoint } from '../src/parts/drivetrain';
import { describe as report, evalForTests, runChecks } from './helpers/checkRun';

// a Hooke joint passes speed unevenly, the more so the bigger its angle: the checks name the joints
// that run steep and the single cross in a driven knuckle
describe('driveshaft joint angles', () => {
  it('flags the crawler front shaft with its angle and the single knuckle cross', () => {
    const w = buildAssembly(presetConfig('crawler')).warnings;
    const front = w.find((x) => x.key === 'ds-angle-front');
    expect(front?.level).toBe('warn');
    expect(front?.msg).toMatch(/Кардан передний работает под углом \d+°/);
    expect(front?.paths).toContain('body.clearance');
    const knuckle = w.find((x) => x.key === 'knuckle-joint-single');
    expect(knuckle?.level).toBe('info');
    expect(knuckle?.msg).toMatch(/одиночная крестовина/);
  });

  it('bought shafts are checked too', () => {
    const c = presetConfig('crawler');
    c.make.driveshafts = 'buy';
    const w = buildAssembly(c).warnings;
    expect(w.some((x) => x.key === 'ds-angle-front')).toBe(true);
    // the bought knuckle joint may be a CVD: no note
    expect(w.some((x) => x.key === 'knuckle-joint-single')).toBe(false);
  });

  it('a steeper shaft reads a bigger angle', () => {
    const angle = (c: ReturnType<typeof presetConfig>) => Number(/под углом (\d+)°/.exec(buildAssembly(c).warnings.find((x) => x.key === 'ds-angle-front')?.msg ?? '')?.[1]);
    expect(angle(variantConfig('crawler', 'short'))).toBeGreaterThan(angle(presetConfig('crawler')));
  });

  it('direct drive has no driveshaft to flag', () => {
    const w = buildAssembly(presetConfig('buggy')).warnings;
    expect(w.some((x) => /^ds-angle-|^knuckle-joint/.test(x.key ?? ''))).toBe(false);
  });
});

describe('double cardan in the driven knuckle (opt-in)', () => {
  const crawler = (kj: 'single' | 'double', wider = 0) => {
    const base = presetConfig('crawler');
    return normalizeConfig({ body: { track: base.body.track + wider }, drive: { knuckleJoint: kj } }, base);
  };

  it('builds the centre yoke, twice the pins, no single-cross note', () => {
    const one = buildAssembly(crawler('single'));
    const two = buildAssembly(crawler('double', 30));
    expect(one.parts.some((p) => p.id === 'uj-centre')).toBe(false);
    expect(two.parts.some((p) => p.id === 'uj-centre')).toBe(true);
    // one BOM line for every pin of that size (the centre driveshafts' too): the knuckles add 4 more
    const pins = (a: typeof one) => a.bom.filter((b) => b.name === 'Штифт стальной').reduce((n, b) => n + b.qty, 0);
    expect(pins(two) - pins(one)).toBe(4);
    expect(two.warnings.some((w) => w.key === 'knuckle-joint-single')).toBe(false);
    expect(one.warnings.find((w) => w.key === 'knuckle-joint-single')?.paths).toContain('drive.knuckleJoint');
  });

  it('on the stock crawler track it does not fit the frame: an error that says by how much', () => {
    const err = buildAssembly(crawler('double')).warnings.find((w) => w.level === 'error' && /короткий для рамы/.test(w.msg));
    expect(err?.msg).toMatch(/Колея шире на \d+ мм/);
    expect(err?.paths).toEqual(expect.arrayContaining(['body.track', 'drive.knuckleJoint']));
  });

  it('with the track it asks for: no clashes, full lock, no errors', async () => {
    const { asm, res } = await runChecks(crawler('double', 30));
    expect(res.clashes, report(asm, res)).toEqual([]);
    expect(Math.min(res.steer!.left, res.steer!.right)).toBeGreaterThanOrEqual(res.steer!.wanted);
    expect([...asm.warnings, ...res.warnings].filter((w) => w.level === 'error').map((w) => w.msg)).toEqual([]);
  }, 60000);

  it('its four pins run through aligned holes: yoke and block, block and centre yoke', async () => {
    const c = crawler('double', 30);
    const asm = buildAssembly(c);
    const u = uJoint(c.drive.axleD);
    const pin = (id: string, r: number): (typeof asm.parts)[number] => ({ ...asm.parts[0], id, node: cyl(r, 30) });
    asm.parts.push(pin('pin-thin', (u.pin - 0.1) / 2), pin('pin-fat', u.pin / 2 + 0.6));
    const { ev, meshes } = await evalForTests(asm);
    const ops = makeCheckOps(ev, asm, meshes);
    for (const g of asm.steer) {
      const side = g.pivot[1] >= 0 ? 1 : -1;
      const s = g.joint!.s;
      const h = s - u.off;
      for (const [d, along, parts] of [[-s, 'z', ['uj-block', 'uj-yoke']], [-h, 'x', ['uj-block', 'uj-centre']], [h, 'x', ['uj-block', 'uj-centre']], [s, 'z', ['uj-block', 'uj-yoke']]] as const) {
        const at = translation(g.pivot[0], g.pivot[1] + side * d, g.pivot[2]);
        const m = mul(at, along === 'z' ? translation(0, 0, -15) : mul(rotY(90), translation(0, 0, -15)));
        const near = asm.instances.filter((i) => i.part.startsWith('uj-') && Math.hypot(i.m[12] - g.pivot[0], i.m[13] - g.pivot[1]) < 40);
        const hit = (id: string) => near.filter((i) => ops.intersect(id, m, i.part, i.m, false).volume > 0.01).map((i) => i.part).sort();
        expect(hit('pin-thin'), `${along}@${d}`).toEqual([]);
        expect(hit('pin-fat'), `${along}@${d}`).toEqual(parts);
      }
    }
  }, 60000);

  it('steer preview: the joint keeps its bend pins on the axle shaft and on the turned stub', () => {
    for (const kj of ['single', 'double'] as const) {
      const c = crawler(kj, 30);
      const asm = buildAssembly(c);
      const pose = steerPose(asm, 30, { wheelbase: c.body.wheelbase, ackermann: c.steering.ackermann });
      for (const g of asm.steer) {
        const j = g.joint!;
        expect(j.members.length).toBe(kj === 'double' ? 3 : 1);
        const turn = pose.get(g.members[0])!;
        const th = Math.atan2(turn[1], turn[0]);
        const side = g.pivot[1] >= 0 ? 1 : -1;
        const p1: [number, number, number] = [g.pivot[0], g.pivot[1] - side * j.s, g.pivot[2]];
        const p4: [number, number, number] = [g.pivot[0] - side * j.s * Math.sin(th), g.pivot[1] + side * j.s * Math.cos(th), g.pivot[2]];
        const p4Straight: [number, number, number] = [g.pivot[0], g.pivot[1] + side * j.s, g.pivot[2]];
        const slack = j.s * (1 - Math.cos(th / 2)) + 1e-6;
        for (const k of j.members) {
          const m = pose.get(k)!;
          const a = apply(m, p1);
          const b = apply(m, p4Straight);
          expect(Math.hypot(a[0] - p1[0], a[1] - p1[1], a[2] - p1[2])).toBeLessThanOrEqual(slack);
          expect(Math.hypot(b[0] - p4[0], b[1] - p4[1], b[2] - p4[2])).toBeLessThanOrEqual(slack);
        }
      }
      // the centre driveshafts' blocks (the same part) stay put
      asm.instances.forEach((inst, k) => {
        if (inst.part === 'uj-block' && Math.abs(inst.m[13]) < 5) expect(pose.has(k)).toBe(false);
      });
    }
  });
});
