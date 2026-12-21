import { describe, expect, it } from 'vitest';
import { poseClashes } from '../src/assembly/check';
import { makeCheckOps } from '../src/cad/checkOps';
import type { MeshData } from '../src/cad/evalManifold';
import { mul, rotZ, type Mat4 } from '../src/cad/transform';
import { AUGER_BEAM_T, AUGER_GAP, normalizeConfig, type Config } from '../src/model/config';
import { paramLimits } from '../src/model/limits';
import { PRESETS, VARIANTS, presetConfig, variantConfig } from '../src/model/presets';
import { describe as report, evalForTests, runChecks } from './helpers/checkRun';

const screw = (patch: object = {}, variant = ''): Config => normalizeConfig(patch, variantConfig('screw', variant))!;
const ALL = ['', ...VARIANTS.filter((v) => v.type === 'screw').map((v) => v.id)];
const errors = (r: Awaited<ReturnType<typeof runChecks>>) => [...r.asm.warnings, ...r.res.warnings].filter((w) => w.level === 'error').map((w) => w.msg);

/** Area (mm²) of faces looking down flatter than 45° + `tol`°, off the bed, by the filter. */
function overhang(m: MeshData, keep: (x: number, y: number, z: number) => boolean, tol = 4): number {
  let area = 0;
  const lim = Math.cos(((45 - tol) * Math.PI) / 180);
  for (let i = 0; i < m.indices.length; i += 3) {
    const p = [0, 1, 2].map((k) => { const q = 3 * m.indices[i + k]; return [m.positions[q], m.positions[q + 1], m.positions[q + 2]]; });
    const u = p[1].map((v, k) => v - p[0][k]);
    const w = p[2].map((v, k) => v - p[0][k]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const len = Math.hypot(n[0], n[1], n[2]);
    if (len < 1e-9 || -n[2] / len <= lim) continue;
    const c = [0, 1, 2].map((k) => (p[0][k] + p[1][k] + p[2][k]) / 3);
    if (c[2] > 0.3 && keep(c[0], c[1], c[2])) area += len / 2;
  }
  return area;
}

// User: «сделать ещё вверху, где выбор типа, "разное", потому что нам явно не хватает болтохода,
// который на спиралях катается»
describe('screw-propelled vehicle («Разное»)', () => {
  it('has its own button and presets; it is steered by its two motors', () => {
    expect(PRESETS.find((p) => p.id === 'screw')!.title).toBe('Разное');
    const c = presetConfig('screw');
    expect(c.steering.kind).toBe('skid');
    expect(c.drive.layout).toBe('dual');
    expect(ALL.length).toBeGreaterThan(2);
  });

  for (const id of ALL) {
    it(`${id || 'standard'}: builds with no clash, no error, every screw in, parts on the bed`, async () => {
      const r = await runChecks(screw({}, id));
      expect(r.res.clashes, report(r.asm, r.res)).toHaveLength(0);
      expect(errors(r)).toEqual([]);
      for (const p of r.asm.parts.filter((q) => q.role === 'print')) {
        const m = r.meshes.get(p.id)!;
        expect(m.max[0] - m.min[0], p.id).toBeLessThanOrEqual(220);
        expect(m.max[1] - m.min[1], p.id).toBeLessThanOrEqual(220);
        expect(m.max[2] - m.min[2], p.id).toBeLessThanOrEqual(256);
      }
    });

    it(`${id || 'standard'}: the drums turn all the way round without touching anything`, async () => {
      const c = screw({}, id);
      const r = await runChecks(c);
      const { ev } = await evalForTests(r.asm);
      const ops = makeCheckOps(ev, r.asm, r.meshes);
      const drums = r.asm.instances.map((i, k) => (/^auger-[lr]$/.test(i.part) ? k : -1)).filter((k) => k >= 0);
      expect(drums).toHaveLength(2);
      // the gear on the drum's end meshes with the pinion: whole teeth only
      const step = c.motor.gearbox ? 17 : (360 / c.drive.spur) * 3;
      for (let k = 1; k < 20; k += 3) {
        const pose = new Map<number, Mat4>(drums.map((d) => [d, mul(r.asm.instances[d].m, rotZ(k * step))]));
        expect(poseClashes(r.asm, ops, pose, false).map((x) => `${x.a}/${x.b}`), `${k * step}°`).toEqual([]);
      }
    });
  }

  it('the two drums are mirror images: opposite hands, the same volume', async () => {
    const { meshes, asm } = await runChecks(screw());
    const [l, rr] = [meshes.get('auger-l')!, meshes.get('auger-r')!];
    expect(l.volume).toBeCloseTo(rr.volume, 0);
    // the blade tip climbs counter-clockwise on the left drum, clockwise on the right one
    const Rt = asm.instances.find((i) => i.part === 'auger-l')!.m[14];
    const climb = (m: MeshData): number => {
      const at = (z: number) => {
        let best = 0;
        let r = 0;
        for (let i = 0; i < m.positions.length; i += 3) {
          const [x, y] = [m.positions[i], m.positions[i + 1]];
          if (Math.abs(m.positions[i + 2] - z) < 0.8 && Math.atan2(y, x) > -Math.PI / 2 && Math.atan2(y, x) < Math.PI / 2 && Math.hypot(x, y) > r) { r = Math.hypot(x, y); best = Math.atan2(y, x); }
        }
        expect(r).toBeCloseTo(Rt, 0);
        return best;
      };
      const d = at(84) - at(80);
      return Math.atan2(Math.sin(2 * d), Math.cos(2 * d)) / 2; // two blades: half a turn apart is the same
    };
    expect(climb(l)).toBeGreaterThan(0.1);
    expect(climb(rr)).toBeLessThan(-0.1);
  });

  it('prints standing without supports: the blades are 45° cones below, the nose too', async () => {
    for (const patch of [{}, { augers: { starts: 1, lead: 50 } }, { augers: { starts: 3, lead: 110, bladeH: 12 }, body: { track: 180 } }]) {
      const { meshes } = await runChecks(screw(patch));
      const c = screw(patch);
      const out = overhang(meshes.get('auger-l')!, (x, y) => Math.hypot(x, y) > c.augers.d / 2 + 0.2);
      expect(out, JSON.stringify(patch)).toBeLessThan(20); // hair-wide slivers at the drum's facets
    }
  });

  it('keeps the hull between the drums and explains the limits', () => {
    const c = screw({ body: { width: 300 } });
    expect(c.body.width).toBe(c.body.track - c.augers.d - 2 * c.augers.bladeH - 6);
    expect(screw({ body: { track: 50 } }).body.track).toBeGreaterThan(c.augers.d + 2 * c.augers.bladeH);
    const l = paramLimits(screw());
    expect(l['body.length'].max).toBe(256 + 2 * (AUGER_BEAM_T + AUGER_GAP));
    expect(l['body.width'].max).toBe(94);
    expect(l['wheels.d']).toBeUndefined();
  });

  it('a thin drum, a drum taller than the printer and a blade along the drum are reported', async () => {
    const msgs = async (patch: object, v = '') => (await runChecks(screw(patch, v))).asm.warnings.map((w) => `${w.level}: ${w.msg}`).join('\n');
    expect(await msgs({ augers: { d: 24 } }, 'mini-n20')).toMatch(/error: Барабан Ø24 мм тонок/);
    expect(await msgs({ body: { length: 300 } })).toMatch(/error: Шнек 284 мм печатается стоя и выше стола/);
    expect(await msgs({ augers: { lead: 260 } })).toMatch(/warn: Шаг лопастей 260 мм велик/);
  });
});
