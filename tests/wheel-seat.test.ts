import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { cyl, diff, inter, move, rotate, type S3 } from '../src/cad/csg';
import { ManifoldEvaluator, QUALITY_EXPORT, QUALITY_PREVIEW, loadManifold } from '../src/cad/evalManifold';
import { normalizeConfig, type Config } from '../src/model/config';
import { VARIANTS, presetConfig, variantConfig } from '../src/model/presets';
import { beadlockRing, rim, rimOpen, tire, wheelGeom } from '../src/parts/wheels';
import { runChecks } from './helpers/checkRun';

const wheel = (patch: Partial<Config['wheels']>, base = presetConfig('buggy')) => normalizeConfig({ wheels: patch }, base);
const STYLES = ['spoke5', 'dish', 'mesh', 'beadlock'] as const;
const TREADS = ['knobby', 'crawler', 'chevron', 'slick'] as const;
const SIZES = [[55, 18, 0.62], [64, 26, 0.7], [80, 34, 0.62], [108, 42, 0.52]] as const;

describe('the tyre sits on the rim', () => {
  it('its bore follows the bead lips: no overlap, no gap, whatever the rim, the tread and the mesh quality', async () => {
    const wasm = await loadManifold();
    for (const q of [QUALITY_PREVIEW, QUALITY_EXPORT]) {
      const ev = new ManifoldEvaluator(wasm, q);
      const vol = (n: S3) => ev.toMesh(n).volume;
      STYLES.forEach((style, k) => SIZES.forEach(([d, w, rimRatio], j) => {
        const c = wheel({ rim: style, tread: TREADS[(k + j) % 4], d, w, rimRatio });
        const name = `${style} ${c.wheels.tread} ${d}×${w}`;
        const [r, t] = [rim(c), tire(c)];
        expect(vol(inter(r, t)), name).toBeLessThan(0.5);
        // 0.3 mm to either side and the lips (or the inner lip and the beadlock ring) hold it
        expect(vol(inter(r, move(t, 0, 0, -0.3))), `${name} inward`).toBeGreaterThan(5);
        const outer = style === 'beadlock' ? move(beadlockRing(c).node, 0, 0, w) : r;
        expect(vol(inter(outer, move(t, 0, 0, 0.3))), `${name} outward`).toBeGreaterThan(5);
      }));
    }
  }, 60000);

  it('the clash check sees the pair: it is not excused', () => {
    for (const [t, v] of [['buggy', ''], ['crawler', ''], ['crawler', 'micro'], ['skid', '']] as const) {
      const asm = buildAssembly(variantConfig(t, v));
      expect(asm.allow.filter((p) => p.some((x) => x.startsWith('tyre')) && p.some((x) => /^(rim|beadlock)/.test(x)))).toEqual([]);
    }
  });

  it('beadlock screws have plastic to bite: pilots in a solid ring of the rim', async () => {
    const ev = new ManifoldEvaluator(await loadManifold());
    const c = presetConfig('crawler');
    const bolts = beadlockRing(c).at.length;
    expect(bolts).toBeGreaterThanOrEqual(8);
    // sleeves of 0.8 mm round each Ø1.6 pilot, over the 3.8 mm an M2×6 goes into the rim under a 2.2 mm ring
    const { Rr, w } = wheelGeom(c);
    const sleeve = move(diff(cyl(1.6, 3.8), cyl(0.85, 10, { center: true })), Rr - 1.9, 0, w - 3.8);
    const one = ev.toMesh(sleeve).volume;
    for (let i = 0; i < bolts; i++) expect(ev.toMesh(inter(rim(c), rotate(sleeve, 0, 0, (360 * i) / bolts))).volume / one, `screw ${i}`).toBeGreaterThan(0.97);
  });
});

describe('rim openings', () => {
  it('every preset has spokes or holes in its rims', () => {
    for (const [name, c] of [...(['buggy', 'truck', 'crawler', 'skid'] as const).map((t) => [t, presetConfig(t)] as const), ...VARIANTS.map((v) => [`${v.type}/${v.id}`, variantConfig(v.type, v.id)] as const)]) {
      expect(buildAssembly(c).warnings.filter((w) => /глухой/.test(w.msg)).map((w) => w.msg), name).toEqual([]);
    }
  });

  it('a hub too big for a small rim is told, with the hub that fits', () => {
    const small = wheel({ hub: 'hex12' }, variantConfig('crawler', 'micro'));
    expect(rimOpen(small)).toBe(false);
    const w = buildAssembly(small).warnings.find((x) => /глухой/.test(x.msg));
    expect(w?.msg).toContain('Шестигр. 7');
    expect(w?.paths).toContain('wheels.hub');
    expect(rimOpen(wheel({ hub: 'hex7' }, small))).toBe(true);
  });
});

describe('clearance label', () => {
  it('under the axle it is the real lowest point, on every solid axle', async () => {
    for (const [t, v] of [['truck', ''], ['crawler', ''], ['crawler', 'links'], ['crawler', 'micro']] as const) {
      const { asm, res } = await runChecks(variantConfig(t, v));
      const label = asm.dims.find((d) => d.label === 'Клиренс под мостом')!;
      expect(Math.abs(label.value - res.ground!.z), `${t}/${v}`).toBeLessThan(0.2);
    }
  }, 60000);
});
