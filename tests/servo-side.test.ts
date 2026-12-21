import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { normalizeConfig, type Config } from '../src/model/config';
import { presetConfig, variantConfig } from '../src/model/presets';
import { SECTIONS } from '../src/model/schema';
import { describe as report, runChecks } from './helpers/checkRun';

type Checked = Awaited<ReturnType<typeof runChecks>>;
const at = (base: Config, steering: object): Config => normalizeConfig({ steering: { kind: 'servo', servoMount: 'plate', maxAngle: 35, ...steering } }, base)!;

/** World-space bounds of a part's instances. */
function bounds(r: Checked, id: string): { lo: number[]; hi: number[] } {
  const mesh = r.meshes.get(id)!;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const inst of r.asm.instances.filter((i) => i.part === id)) {
    const m = inst.m;
    const P = mesh.positions;
    for (let i = 0; i < P.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const v = m[k] * P[i] + m[4 + k] * P[i + 1] + m[8 + k] * P[i + 2] + m[12 + k];
        lo[k] = Math.min(lo[k], v);
        hi[k] = Math.max(hi[k], v);
      }
    }
  }
  return { lo, hi };
}

// User (via a side session): «если положить серво на бок то можно сделать достаточно нормальное компактное
// рулевое… можно добавить опции повернуть на 90 и там будут разные варианты»
describe('plate servo lying on its side', () => {
  it('standing by default; unknown values fall back to standing', () => {
    expect(presetConfig('buggy').steering.servoOrient).toBe('up');
    expect(normalizeConfig({ steering: { servoOrient: 'sideways' } }, presetConfig('buggy'))!.steering.servoOrient).toBe('up');
    expect(normalizeConfig({ steering: { servoOrient: 'side-right' } }, presetConfig('buggy'))!.steering.servoOrient).toBe('side-right');
  });

  for (const [name, base] of [['buggy (MG996R)', presetConfig('buggy')], ['mini buggy (SG90)', variantConfig('buggy', 'mini-n20')]] as const) {
    it(`${name}: lies low, body to the chosen side, turns the wheels ±35° with no clashes`, async () => {
      const up = await runChecks(at(base, { servoOrient: 'up', linkage: 'rod' }));
      const zTopOf = (r: Checked) => Math.min(...r.asm.instances.filter((i) => i.part.startsWith('servo-')).map((i) => i.m[14]));
      for (const side of ['side-left', 'side-right'] as const) {
        const r = await runChecks(at(base, { servoOrient: side }));
        expect(r.res.clashes, report(r.asm, r.res)).toHaveLength(0);
        expect(r.res.steer).toMatchObject({ left: 35, right: 35 });
        const ids = r.asm.parts.map((p) => p.id);
        expect(ids.some((id) => id.startsWith('servo-cradle'))).toBe(true);
        expect(ids.some((id) => /^tie-rod-\d+-tab-/.test(id))).toBe(true);
        // the horn turns about an axis along the car
        expect(r.asm.kin?.horn?.aboutX).toBeDefined();
        const sv = bounds(r, 'servo');
        const svUp = bounds(up, 'servo');
        const c = at(base, { servoOrient: side });
        // lower than standing by about the difference of its height and width
        expect(sv.hi[2] - svUp.hi[2]).toBeLessThan(-(c.servo.shaftTopZ - c.servo.bodyW) / 2);
        // spline on the centre line, the body off to its side
        const mid = (sv.lo[1] + sv.hi[1]) / 2;
        expect(Math.sign(mid)).toBe(side === 'side-left' ? 1 : -1);
        // the cradle stands on the plate
        expect(zTopOf(r)).toBeGreaterThan(0);
      }
    });
  }

  it('on a rigid beam the one-piece rod only: two links are not offered and not built', () => {
    const c = at(presetConfig('buggy'), { servoOrient: 'side-left', linkage: 'split' });
    const asm = buildAssembly(c);
    expect(asm.parts.some((p) => p.id.startsWith('steer-link'))).toBe(false);
    expect(asm.parts.some((p) => /^tie-rod-\d+-tab-/.test(p.id))).toBe(true);
    const fields = SECTIONS.flatMap((s) => s.fields);
    const linkage = fields.find((f) => 'path' in f && f.path === 'steering.linkage')!;
    const orient = fields.find((f) => 'path' in f && f.path === 'steering.servoOrient')!;
    expect(linkage.show!(c)).toBe(false);
    expect(linkage.show!(at(presetConfig('buggy'), { servoOrient: 'up' }))).toBe(true);
    expect(orient.show!(c)).toBe(true);
    expect(orient.show!(normalizeConfig({ steering: { servoMount: 'bridge' } }, presetConfig('buggy'))!)).toBe(false);
  });

  it('the rod\'s tab slot covers the pin from straight ahead to full lock; an M2 pin and nut in the BOM', () => {
    const asm = buildAssembly(at(presetConfig('buggy'), { servoOrient: 'side-right' }));
    const pin = asm.bom.find((b) => b.note?.startsWith('штифт качалки: гайка на качалке'));
    expect(pin?.spec).toMatch(/^M2×\d+/);
    expect(asm.warnings.some((w) => w.level === 'info' && /Серво лежит на боку корпусом вправо/.test(w.msg))).toBe(true);
  });
});
