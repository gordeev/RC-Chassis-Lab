import { describe, expect, it } from 'vitest';
import { BOARDS, cloneSpec, getBattery, getMotor, getServo } from '../src/model/catalog';
import { normalizeConfig, type Config } from '../src/model/config';
import { presetConfig, variantConfig } from '../src/model/presets';
import { buildAssembly } from '../src/assembly/build';
import { describe as report, runChecks } from './helpers/checkRun';

/** The user's small N20 buggy (see buggy.test.ts), wheelbase 125 / length 162. */
const small = (compact: boolean): Config => normalizeConfig({
  body: { wheelbase: 125, track: 113, clearance: 8, length: 162, width: 63, lightening: 'none', compact },
  wheels: { d: 55, w: 28 },
  drive: { module: 0.4, pinion: 9, spur: 23, axleD: 2 },
  steering: { servoMount: 'plate' },
  motor: cloneSpec(getMotor('n20')!),
  servo: cloneSpec(getServo('sg90')!),
  battery: { ...cloneSpec(getBattery('lipo-1s-600')!), series: 2, parallel: 1 },
  boards: ['xiao', 'tb6612'].map((id) => structuredClone(BOARDS.find((b) => b.id === id)!)),
}, presetConfig('buggy'));

const errors = (r: Awaited<ReturnType<typeof runChecks>>) => [...r.asm.warnings, ...r.res.warnings].filter((w) => w.level === 'error');

describe('super-compact layout (body.compact)', () => {
  it('is off by default: presets keep the deck on its own posts', () => {
    for (const t of ['buggy', 'truck', 'crawler', 'tank', 'skid'] as const) expect(presetConfig(t).body.compact).toBe(false);
    expect(buildAssembly(presetConfig('buggy')).parts.some((p) => p.id.startsWith('deck-post-'))).toBe(true);
    expect(normalizeConfig({ body: { compact: 'yes' } } as never, presetConfig('buggy')).body.compact).toBe(false);
  });

  it('preset buggy: the deck rides on the battery holder columns just over the pack (clear of the gears), nothing clashes', async () => {
    const r = await runChecks(normalizeConfig({ body: { compact: true } }, presetConfig('buggy')));
    const notes = report(r.asm, r.res);
    expect(r.res.clashes, notes).toEqual([]);
    expect(errors(r), notes).toEqual([]);
    expect(r.asm.parts.some((p) => p.id.startsWith('deck-post-'))).toBe(false);
    expect(r.asm.warnings.some((w) => /Суперкомпакт/.test(w.msg))).toBe(true);
    const topOf = (id: string) => {
      const mesh = r.meshes.get(id)!;
      let z = -Infinity;
      for (const inst of r.asm.instances.filter((i) => i.part === id)) {
        const m = inst.m;
        for (let i = 0; i < mesh.positions.length; i += 3) z = Math.max(z, m[2] * mesh.positions[i] + m[6] * mesh.positions[i + 1] + m[10] * mesh.positions[i + 2] + m[14]);
      }
      return z;
    };
    const xRange = (id: string) => {
      const mesh = r.meshes.get(id)!;
      let lo = Infinity;
      let hi = -Infinity;
      for (const inst of r.asm.instances.filter((i) => i.part === id)) {
        const m = inst.m;
        for (let i = 0; i < mesh.positions.length; i += 3) {
          const x = m[0] * mesh.positions[i] + m[4] * mesh.positions[i + 1] + m[8] * mesh.positions[i + 2] + m[12];
          lo = Math.min(lo, x);
          hi = Math.max(hi, x);
        }
      }
      return [lo, hi];
    };
    const spur = r.asm.parts.find((p) => p.id.startsWith('spur-'))!.id;
    const deckZ = r.asm.instances.find((i) => i.part === 'electronics-deck')!.m[14];
    const drive = r.asm.parts.find((p) => p.id.startsWith('motor-mount'))!.id;
    const overGears = xRange('electronics-deck')[0] < Math.max(xRange(drive)[1], xRange(spur)[1]);
    // over the gears only if it reaches them; else no taller than the pack needs (holder floor + pack + 3)
    expect(deckZ).toBeGreaterThanOrEqual((overGears ? Math.max(topOf(spur), topOf('battery')) : topOf('battery')) + 2.5);
    if (!overGears) expect(deckZ - topOf('battery')).toBeLessThan(6);
  }, 60000);

  it('the small buggy: posts around the holder do not fit, so the deck takes the holder columns either way', async () => {
    // without compact mode the deck stays over the pack (no overhang over the gears)
    const normal = await runChecks(small(false));
    const nNotes = report(normal.asm, normal.res);
    expect(errors(normal), nNotes).toEqual([]);
    expect(normal.res.clashes, nNotes).toEqual([]);
    expect(normal.asm.parts.some((p) => p.id.startsWith('deck-post-'))).toBe(false);
    expect(normal.asm.warnings.some((w) => /на колоннах держателя аккумулятора, \d+ мм над плитой: на стойках/.test(w.msg)), nNotes).toBe(true);
    const compact = await runChecks(small(true));
    const notes = report(compact.asm, compact.res);
    expect(compact.res.clashes, notes).toEqual([]);
    expect(errors(compact), notes).toEqual([]);
  }, 60000);
});

describe('super-compact deck height (user link: mini N20 buggy, 1S pack, receiver-driver)', () => {
  const cfg = (wheelbase?: number) => {
    const base = variantConfig('buggy', 'mini-n20');
    return normalizeConfig({
      body: { ...base.body, compact: true, ...(wheelbase ? { wheelbase } : {}) },
      battery: { ...cloneSpec(getBattery('lipo-1s-600')!) },
      boards: [structuredClone(BOARDS.find((b) => b.id === 'fc5tpro-plus')!)],
    }, base);
  };
  const box = (r: Awaited<ReturnType<typeof runChecks>>, id: string) => {
    const mesh = r.meshes.get(id)!;
    const inst = r.asm.instances.find((i) => i.part === id)!;
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const z = inst.m[2] * mesh.positions[i] + inst.m[6] * mesh.positions[i + 1] + inst.m[10] * mesh.positions[i + 2] + inst.m[14];
      lo = Math.min(lo, z);
      hi = Math.max(hi, z);
    }
    return { lo, hi };
  };

  it('with room between the motor and the servo the deck sits just over the pack, not over the gears', async () => {
    const r = await runChecks(cfg());
    expect(r.res.clashes, report(r.asm, r.res)).toEqual([]);
    expect(errors(r)).toEqual([]);
    const gap = box(r, 'electronics-deck').lo - box(r, 'battery').hi;
    expect(gap).toBeGreaterThan(1);
    expect(gap).toBeLessThan(6);
    const info = r.asm.warnings.find((w) => /Суперкомпакт/.test(w.msg));
    expect(info?.msg).toMatch(/базу можно уменьшить ещё на ≈\d+ мм/);
    expect(info?.paths).toContain('body.wheelbase');
  }, 60000);

  it('the wheelbase it offers to give up still builds: the deck then reaches over the motor', async () => {
    const r0 = await runChecks(cfg());
    const spare = Number(/≈(\d+) мм/.exec(r0.asm.warnings.find((w) => /Суперкомпакт/.test(w.msg))!.msg)![1]);
    const r = await runChecks(cfg(cfg().body.wheelbase - spare));
    expect(r.res.clashes, report(r.asm, r.res)).toEqual([]);
    expect(errors(r), report(r.asm, r.res)).toEqual([]);
    expect(r.asm.warnings.find((w) => /Суперкомпакт/.test(w.msg))?.msg).toMatch(/консолью над мотором/);
  }, 60000);
});

describe('electronics deck between the drive and a plate servo', () => {
  // 45° on a plate servo: a longer horn puts the lying servo 3 mm further back, and the deck's posts
  // around the battery holder no longer fit between the motor and the servo
  for (const v of ['linear-micro', 'mini-n20'] as const) {
    it(`${v}, plate servo 45°: the deck rides on the holder columns, clear of the servo`, async () => {
      const r = await runChecks(normalizeConfig({ steering: { kind: 'servo', servoMount: 'plate', maxAngle: 45 } }, variantConfig('buggy', v)));
      const notes = report(r.asm, r.res);
      expect(errors(r), notes).toEqual([]);
      expect(r.res.clashes, notes).toEqual([]);
      const xs = (id: string) => {
        const mesh = r.meshes.get(id)!;
        let lo = Infinity;
        let hi = -Infinity;
        for (const inst of r.asm.instances.filter((i) => i.part === id)) {
          const m = inst.m;
          for (let i = 0; i < mesh.positions.length; i += 3) {
            const x = m[0] * mesh.positions[i] + m[4] * mesh.positions[i + 1] + m[8] * mesh.positions[i + 2] + m[12];
            lo = Math.min(lo, x);
            hi = Math.max(hi, x);
          }
        }
        return [lo, hi];
      };
      expect(xs('electronics-deck')[1]).toBeLessThan(Math.min(xs('servo')[0], xs('servo-post')[0]) - 2);
    }, 60000);
  }
});
