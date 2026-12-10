import { describe, expect, it } from 'vitest';
import { BOARDS, cloneSpec, getBattery, getMotor, getServo } from '../src/model/catalog';
import { normalizeConfig, type Config } from '../src/model/config';
import { presetConfig } from '../src/model/presets';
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

  it('preset buggy: the deck rides on the battery holder columns, clear over the gears, nothing clashes', async () => {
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
    const spur = r.asm.parts.find((p) => p.id.startsWith('spur-'))!.id;
    const deckZ = r.asm.instances.find((i) => i.part === 'electronics-deck')!.m[14];
    expect(deckZ).toBeGreaterThanOrEqual(Math.max(topOf(spur), topOf('battery')) + 2.5);
  }, 60000);

  it('the small buggy builds shorter in compact mode', async () => {
    const normal = await runChecks(small(false));
    expect(errors(normal).some((w) => /Площадка электроники/.test(w.msg))).toBe(true);
    const compact = await runChecks(small(true));
    const notes = report(compact.asm, compact.res);
    expect(compact.res.clashes, notes).toEqual([]);
    expect(errors(compact), notes).toEqual([]);
  }, 60000);
});
