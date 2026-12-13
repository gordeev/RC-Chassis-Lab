import { describe, expect, it } from 'vitest';
import { BOARDS, cloneSpec, getBattery, getMotor, LINEARS } from '../src/model/catalog';
import { normalizeConfig, type Config } from '../src/model/config';
import { presetConfig } from '../src/model/presets';
import { editPath, SECTIONS } from '../src/model/schema';
import { buildAssembly } from '../src/assembly/build';
import { steerPose } from '../src/assembly/check';
import { mul } from '../src/cad/transform';
import { describe as report, evalForTests, runChecks } from './helpers/checkRun';

const linearBuggy = (patch: object = {}): Config => normalizeConfig({ steering: { kind: 'linear' }, ...patch }, presetConfig('buggy'));

/** The user's small N20 buggy (see buggy.test.ts) with the linear actuator. */
const smallLinear = (): Config => normalizeConfig({
  body: { wheelbase: 129, track: 113, clearance: 8, length: 166, width: 63, lightening: 'none' },
  wheels: { d: 55, w: 28 },
  drive: { module: 0.4, pinion: 9, spur: 23, axleD: 2 },
  steering: { kind: 'linear', maxAngle: 30 },
  motor: cloneSpec(getMotor('n20')!),
  battery: { ...cloneSpec(getBattery('lipo-1s-600')!), series: 2, parallel: 1 },
  boards: ['xiao', 'tb6612'].map((id) => structuredClone(BOARDS.find((b) => b.id === id)!)),
}, presetConfig('buggy'));

describe('linear micro-stepper steering', () => {
  it('is a buggy option; other types fall back to the servo; old configs get the default actuator', () => {
    expect(linearBuggy().steering.kind).toBe('linear');
    expect(normalizeConfig({ steering: { kind: 'linear' } }, presetConfig('truck')).steering.kind).toBe('servo');
    const { linear: _l, ...old } = presetConfig('buggy');
    expect(normalizeConfig(old as never, presetConfig('buggy')).linear.id).toBe(LINEARS[0].id);
    const steer = SECTIONS.find((s) => s.id === 'steering')!;
    const kindField = steer.fields.find((f) => 'path' in f && f.path === 'steering.kind');
    expect(kindField).toBeDefined();
  });

  for (const [label, cfg] of [['preset buggy', linearBuggy()], ['user small N20 buggy', smallLinear()], ['no Ackermann', linearBuggy({ steering: { kind: 'linear', ackermann: false } })]] as const) {
    it(`${label}: builds with zero clashes, full lock reached, actuator + driver in the BOM, no servo`, async () => {
      const r = await runChecks(cfg);
      const notes = report(r.asm, r.res);
      expect(r.res.clashes, notes).toEqual([]);
      const all = [...r.asm.warnings, ...r.res.warnings];
      expect(all.filter((w) => w.level === 'error'), notes).toEqual([]);
      expect(all.find((w) => w.key === 'steer'), notes).toBeUndefined();
      const ids = r.asm.parts.map((p) => p.id);
      for (const id of ['linear-cradle', 'linear-actuator']) expect(ids).toContain(id);
      expect(ids.some((id) => /^tie-rod-\d+-x(-s[\d.]+)?$/.test(id))).toBe(true);
      expect(ids.some((id) => id.startsWith('slider-pin-'))).toBe(true);
      expect(ids.some((id) => id.startsWith('servo'))).toBe(false);
      expect(r.asm.bom.some((b) => b.name === 'Линейный шаговый привод')).toBe(true);
      expect(r.asm.bom.some((b) => b.name === 'Драйвер шагового двигателя')).toBe(true);
      expect(r.asm.bom.some((b) => b.name === 'Сервопривод')).toBe(false);
    }, 60000);
  }

  it('a stroke too short for the angle warns with the fix paths; a longer stroke reaches it', async () => {
    // 60°: past what even the stroke-amplifying lever and the beam allow
    const short = buildAssembly(linearBuggy({ steering: { kind: 'linear', maxAngle: 60 } }));
    expect(short.warnings.find((w) => /Линейный привод поворачивает колёса только/.test(w.msg))?.paths).toEqual(['steering.maxAngle', 'steering.kind', 'linear.stroke', 'steering.armLen']);
    // a longer actuator: its 24 mm stroke has to fit its frame
    const r = await runChecks(linearBuggy({ steering: { kind: 'linear', maxAngle: 45 }, linear: { stroke: 24, len: 46 } }));
    expect(r.asm.warnings.some((w) => /Линейный привод поворачивает/.test(w.msg))).toBe(false);
    expect([...r.asm.warnings, ...r.res.warnings].find((w) => w.key === 'steer'), report(r.asm, r.res)).toBeUndefined();
  }, 60000);

  it('hand-edited actuator dimensions mark it custom', () => {
    const next = normalizeConfig(editPath(linearBuggy(), 'linear.len', 40), presetConfig('buggy'));
    expect(next.linear.id).toBe('custom');
    expect(next.linear.len).toBe(40);
  });
});

describe('the rod slot is cut where its pin goes', () => {
  // the arms' arcs carry the rod forward whichever way the wheels turn: the pin only moves to one side
  const cases: [string, Config][] = [
    ['direct, 25°', linearBuggy({ steering: { kind: 'linear', maxAngle: 25 } })],
    ['through the lever, 45°', linearBuggy({ steering: { kind: 'linear', maxAngle: 45 } })],
  ];
  for (const [label, cfg] of cases) {
    it(`${label}: a rim round a one-sided slot, no pin touches a slot over the whole lock`, async () => {
      const asm = buildAssembly(cfg);
      const rodPart = asm.parts.find((p) => p.id.startsWith('tie-rod-'))!;
      const { ev, meshes } = await evalForTests(asm);
      // print frame: the rod along X, the slot across along Y; on the unused side nothing stands out past the
      // end eyes (R 4.5), on the used one the rim does
      const m = meshes.get(rodPart.id)!;
      expect(Math.min(-m.min[1], m.max[1])).toBeLessThanOrEqual(4.5 + 1e-6);
      expect(Math.max(-m.min[1], m.max[1])).toBeGreaterThan(4.8);
      const k = (p: string) => asm.instances.findIndex((i) => i.part.startsWith(p));
      const rod = k('tie-rod-');
      const node = (i: number) => asm.parts.find((p) => p.id === asm.instances[i].part)!.node;
      const pairs: [number, number][] = [[rod, k('slider-pin')]];
      if (k('lever-pin') >= 0) pairs.push([rod, k('lever-pin')], [k('steer-lever'), k('slider-pin')], [k('steer-lever'), rod]);
      const max = cfg.steering.maxAngle;
      for (let d = -max; d <= max + 1e-9; d += max / 6) {
        const pose = steerPose(asm, d, { wheelbase: cfg.body.wheelbase, ackermann: cfg.steering.ackermann });
        const at = (i: number) => (pose.get(i) ? mul(pose.get(i)!, asm.instances[i].m) : asm.instances[i].m);
        for (const [a, b] of pairs) {
          expect(ev.intersection(node(a), at(a), node(b), at(b), false).volume, `${asm.instances[a].part} × ${asm.instances[b].part} at ${d.toFixed(1)}°`).toBeLessThan(0.05);
        }
      }
    }, 60000);
  }
});
