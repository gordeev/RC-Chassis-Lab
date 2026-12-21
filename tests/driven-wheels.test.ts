import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import type { Assembly } from '../src/assembly/types';
import { normalizeConfig, type Config } from '../src/model/config';
import { presetConfig, variantConfig } from '../src/model/presets';
import { hexHub, hubPinned } from '../src/parts/wheels';
import { ManifoldEvaluator, loadManifold } from '../src/cad/evalManifold';
import { diff, move } from '../src/cad/csg';
import { holeZ } from '../src/parts/common';

const bearingHubs = (c: Config) => normalizeConfig({ wheels: { hub: 'bearing' } }, c);
/** x of every wheel that has a hex hub (locked to its axle) */
const hexXs = (asm: Assembly) => asm.instances.filter((i) => i.part.startsWith('hex-hub')).map((i) => Math.sign(i.m[12]));

// A driven wheel has to turn with its axle: with "bearing" hubs chosen, the driven wheels still get a
// hex hub (locked to the axle) and only the free wheels spin on bearings.
describe('driven wheels are locked to their axle', () => {
  it('buggy: rear (driven) on hex hubs, front (free, on stub axles) on bearings', () => {
    const asm = buildAssembly(bearingHubs(presetConfig('buggy')));
    expect(hexXs(asm).sort()).toEqual([-1, -1]);
    expect(asm.parts.some((p) => p.id === 'rim') && asm.parts.some((p) => p.id === 'rim-r')).toBe(true);
    expect(asm.warnings.some((w) => w.level === 'info' && w.paths?.includes('wheels.hub'))).toBe(true);
  });

  it('truck 2WD: rear driven on hex, front free on bearings; crawler 4×4: all four on hex', () => {
    const truck = buildAssembly(bearingHubs(presetConfig('truck')));
    expect(hexXs(truck).sort()).toEqual([-1, -1]);
    const crawler = buildAssembly(bearingHubs(presetConfig('crawler')));
    expect(hexXs(crawler).sort()).toEqual([-1, -1, 1, 1]);
  });

  it('the user micro buggy (Ø2 axle): rear hubs on a flat of the axle, no pin through it', async () => {
    const c = bearingHubs(variantConfig('buggy', 'linear-micro'));
    expect(c.drive.axleD).toBeLessThan(4);
    expect(hubPinned(c)).toBe(false);
    const asm = buildAssembly(c);
    expect(hexXs(asm).sort()).toEqual([-1, -1]);
    expect(asm.bom.some((b) => b.name === 'Штифт стальной' && b.spec.startsWith('Ø1.8'))).toBe(false);
    // a 12 mm hex would leave no room for the spokes of so small a rim
    expect(asm.parts.find((p) => p.id.startsWith('hex-hub'))!.name).toContain('7 мм');
    // the D bore keeps the flat: more plastic left than around a round hole of the same Ø
    const ev = new ManifoldEvaluator(await loadManifold());
    const dHub = ev.toMesh(asm.parts.find((p) => p.id.startsWith('hex-hub'))!.node).volume;
    const roundHub = ev.toMesh(diff(hexHub({ ...c, wheels: { ...c.wheels, hub: 'hex7' }, drive: { ...c.drive, axleD: 0.1 } }), move(holeZ(c.drive.axleD + c.print.tol), 0, 0, 0))).volume;
    expect(dHub).toBeGreaterThan(roundHub + 0.5);
  });
});
