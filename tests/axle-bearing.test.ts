import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { axleBearing, normalizeConfig } from '../src/model/config';
import { cloneSpec, getMotor } from '../src/model/catalog';
import { presetConfig, variantConfig } from '../src/model/presets';
import { SECTIONS, type Field } from '../src/model/schema';
import { decodeConfig, encodeConfig } from '../src/model/share';
import { evalForTests } from './helpers/checkRun';

const fields: Field[] = SECTIONS.flatMap((s) => s.fields);
const shown = (path: string, c: ReturnType<typeof presetConfig>) => fields.filter((f) => 'path' in f && f.path === path).some((f) => !('show' in f) || !f.show || f.show(c));
const bearings = (c: ReturnType<typeof presetConfig>) => buildAssembly(c).bom.filter((b) => b.name === 'Подшипник');

describe('the axles’ bearings can be chosen', () => {
  // the user's micro buggy runs a 2 mm axle (MR52 by default), the front wheels on bearings
  const micro = normalizeConfig({ wheels: { hub: 'bearing' } }, variantConfig('buggy', 'mini-n20'));

  it('config: automatic by default; a bearing for the axle bore, or a typed size, persists; others fall back', () => {
    expect(micro.drive.bearing).toBe('');
    expect(axleBearing(micro).d).toBe(micro.drive.axleD);
    const pick = normalizeConfig({ drive: { bearing: 'MR62' } }, micro);
    expect(pick.drive.bearing).toBe('MR62');
    expect(decodeConfig(encodeConfig(pick), micro)!.drive).toEqual(pick.drive);
    // a 4 mm bore on a 2 mm axle: back to automatic
    expect(normalizeConfig({ drive: { bearing: 'MR84' } }, micro).drive.bearing).toBe('');
    const own = normalizeConfig({ drive: { bearing: 'custom', bearingCustom: { d: 2, D: 7, B: 3 } } }, micro);
    expect(axleBearing(own)).toEqual({ id: 'custom', d: 2, D: 7, B: 3 });
    // older configs without the field
    const old = structuredClone(micro) as unknown as { drive: Record<string, unknown> };
    delete old.drive.bearing;
    delete old.drive.bearingCustom;
    expect(normalizeConfig(old, micro).drive.bearing).toBe('');
  });

  it('the chosen bearing goes into the axle blocks and the motor mount: BOM and the block’s seat follow', async () => {
    const auto = bearings(micro);
    expect(auto.map((b) => b.spec)).toContain('MR52 2×5×2.5');
    const pick = normalizeConfig({ drive: { bearing: 'MR62' } }, micro);
    const asm = buildAssembly(pick);
    const lines = asm.bom.filter((b) => b.name === 'Подшипник');
    const mr62 = lines.find((b) => b.spec === 'MR62 2×6×2.5')!;
    // two axle blocks + the motor mount
    expect(mr62.qty).toBe(3);
    // the wheel hubs keep their own choice
    expect(lines.find((b) => b.spec === 'MR52 2×5×2.5')?.qty).toBe(4);
    // the block's seat is for the 6 mm outer ring: the block grows with it
    const { meshes } = await evalForTests(buildAssembly(micro));
    const { meshes: m2 } = await evalForTests(asm);
    const size = (m: Map<string, { min: number[]; max: number[] }>) => { const b = m.get('bearing-block')!; return b.max[1] - b.min[1]; };
    expect(size(m2)).toBeGreaterThan(size(meshes));
  }, 60000);

  it('the panel offers it where axles run in bearings', () => {
    expect(shown('drive.bearing', micro)).toBe(true);
    expect(shown('drive.bearing', presetConfig('truck'))).toBe(true);
    expect(shown('drive.bearingCustom.D', micro)).toBe(false);
    expect(shown('drive.bearingCustom.D', normalizeConfig({ drive: { bearing: 'custom' } }, micro))).toBe(true);
    // a tank on TT gearmotors has no axle bearings
    expect(shown('drive.bearing', presetConfig('tank'))).toBe(false);
    expect(shown('drive.bearing', normalizeConfig({ motor: cloneSpec(getMotor('370')!) }, presetConfig('tank')))).toBe(true);
  });
});
