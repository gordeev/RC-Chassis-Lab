import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { normalizeConfig, type Config } from '../src/model/config';
import { presetConfig, variantConfig } from '../src/model/presets';
import { springCalc, tensionerDepth } from '../src/parts/tracks';
import { describe as report, runChecks } from './helpers/checkRun';

const tank = (patch: object = {}): Config => normalizeConfig(patch, presetConfig('tank'))!;
const bom = (c: Config, name: string) => buildAssembly(c).bom.filter((b) => b.name === name);
const axles = (c: Config, what: string) => buildAssembly(c).fixings!.filter((f) => f.what === what).length;
const msgs = (c: Config) => buildAssembly(c).warnings.map((w) => `${w.level}: ${w.msg}`);

const worldBox = (mesh: { positions: ArrayLike<number> }, m: ArrayLike<number>) => {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const p = mesh.positions;
  for (let v = 0; v < p.length; v += 3) for (const a of [0, 1, 2]) {
    const q = m[a] * p[v] + m[4 + a] * p[v + 1] + m[8 + a] * p[v + 2] + m[12 + a];
    min[a] = Math.min(min[a], q);
    max[a] = Math.max(max[a], q);
  }
  return { min, max };
};

// User (via a side session): «какой смысл у катков без натяжителей? может сделать галочку "натяжители"?
// обычная пружина, указываем её размеры: длина спокойного состояния, диаметр и толщина проволоки»
describe('idler tensioner', () => {
  it('is off by default; the spring is normalised and clamped', () => {
    const c = tank();
    expect(c.tracks.tensioner).toBe(false);
    expect(c.tracks.spring).toEqual({ L0: 20, D: 5, d: 0.5, n: 0 });
    const s = tank({ tracks: { tensioner: true, spring: { L0: 200, D: 30, d: 9, n: -3 } } }).tracks.spring;
    expect(s).toEqual({ L0: 60, D: 12, d: 1.5, n: 0 });
    expect(tank({ tracks: { spring: { D: 4, d: 2 } } }).tracks.spring.d).toBe(1); // at most a quarter of the Ø
    expect(normalizeConfig({ tracks: { tensioner: 'yes', spring: 'x' } }, presetConfig('tank'))!.tracks).toMatchObject({ tensioner: false, spring: { L0: 20, D: 5, d: 0.5, n: 0 } });
  });

  it('spring rate k = G·d⁴ / (8·n·Dm³); coils from the pitch when not given', () => {
    const s = springCalc({ L0: 20, D: 5, d: 0.5, n: 10 });
    expect(s.k).toBeCloseTo((79000 * 0.5 ** 4) / (8 * 10 * 4.5 ** 3), 6);
    expect(s.solid).toBeCloseTo(6, 6);
    expect(s.Di).toBeCloseTo(4, 6);
    const auto = springCalc({ L0: 20, D: 5, d: 0.5, n: 0 });
    expect(auto.n).toBeGreaterThan(5);
    expect(auto.n).toBeLessThan(15);
    // twice the wire: sixteen times stiffer
    expect(springCalc({ L0: 20, D: 5, d: 1, n: 10 }).k / springCalc({ L0: 20, D: 5, d: 0.5, n: 10 }).k).toBeCloseTo(16 * (4.5 / 4) ** 3, 4);
  });

  it('off: the spring fields change nothing and the idler keeps its fixed axle', () => {
    const a = buildAssembly(tank());
    const b = buildAssembly(tank({ tracks: { spring: { L0: 30, D: 7, d: 0.8, n: 6 } } }));
    expect(JSON.stringify(b.parts)).toBe(JSON.stringify(a.parts));
    expect(a.parts.some((p) => /tension|slider/.test(p.id))).toBe(false);
    const n = tank().tracks.roadWheels;
    expect(axles(tank(), 'ось катка')).toBe(2 * n);
    expect(axles(tank(), 'ось ленивца')).toBe(2);
  });

  it('on: slider, spring and stop on both sides; the stop takes the side plate\'s front screw; no clashes', async () => {
    const c = tank({ tracks: { tensioner: true } });
    const r = await runChecks(c);
    expect(r.res.clashes, report(r.asm, r.res)).toHaveLength(0);
    const ids = r.asm.parts.map((p) => p.id);
    for (const id of ['idler-slider-l', 'idler-slider-r', 'tension-stop', 'tension-spring']) expect(ids).toContain(id);
    const count = (id: string) => r.asm.instances.filter((i) => i.part === id).length;
    expect(count('tension-stop')).toBe(2);
    expect(count('tension-spring')).toBe(2);
    expect(count('idler-slider-l') + count('idler-slider-r')).toBe(2);
    const n = c.tracks.roadWheels;
    expect(axles(c, 'ось катка')).toBe(2 * n);
    expect(axles(c, 'ось ленивца')).toBe(2);
    expect(bom(c, 'Пружина сжатия')[0]).toMatchObject({ qty: 2 });
    expect((r.asm.fixings ?? []).filter((f) => f.what === 'борт к упору натяжителя')).toHaveLength(2);
    expect((r.asm.fixings ?? []).filter((f) => f.what === 'борт к днищу')).toHaveLength(2);
    expect((r.asm.fixings ?? []).filter((f) => f.what === 'натяжитель: регулировочный винт')).toHaveLength(2);
    // the slider sits inside the side plate, its tongue through the window
    const sl = r.asm.instances.find((i) => i.part === 'idler-slider-l')!;
    expect(sl.m[13]).toBeCloseTo(c.body.width / 2 - tensionerDepth(c.tracks.spring.D), 3);
    const info = [...r.asm.warnings].find((w) => w.msg.startsWith('Натяжитель ленивца:'))!;
    expect(info.level).toBe('info');
    expect(info.msg).toMatch(/жёсткость ≈0,\d+ Н\/мм/);
    expect(r.asm.warnings.filter((w) => w.level === 'error')).toHaveLength(0);
  });

  it('the adjuster is the spring\'s axis: drawn from the slider\'s front through the whole coil into the stop\'s nut', async () => {
    for (const spring of [{}, { L0: 30 }, { D: 7, d: 0.7 }, { L0: 12, d: 0.4 }]) {
      const r = await runChecks(tank({ tracks: { tensioner: true, spring } }));
      expect(r.res.clashes, report(r.asm, r.res)).toHaveLength(0);
      expect(r.res.warnings.filter((w) => w.key?.startsWith('fix:')).map((w) => w.msg)).toEqual([]);
      const box = (id: string) => r.asm.instances.filter((i) => i.part === id).map((i) => worldBox(r.meshes.get(id)!, i.m));
      const [screws, springs, nuts, stops] = ['tension-screw', 'tension-spring', 'tension-nut', 'tension-stop'].map(box);
      expect(screws).toHaveLength(2);
      expect(nuts).toHaveLength(2);
      screws.forEach((sc, k) => {
        // on the coil's axis, past both of its ends
        for (const a of [1, 2]) expect((sc.min[a] + sc.max[a]) / 2).toBeCloseTo((springs[k].min[a] + springs[k].max[a]) / 2, 0);
        expect(sc.max[0]).toBeGreaterThan(springs[k].max[0] + 3);
        // its tip through the whole nut, which sits inside the stop
        expect(sc.min[0]).toBeLessThan(nuts[k].min[0]);
        expect(nuts[k].min[0]).toBeGreaterThan(stops[k].min[0]);
        expect(nuts[k].max[0]).toBeLessThan(stops[k].max[0]);
      });
    }
  });

  it('small tanks too: room for the side plate screws, no clashes', async () => {
    for (const c of [normalizeConfig({ tracks: { tensioner: true } }, variantConfig('tank', 'mini-n20'))!, normalizeConfig({ tracks: { tensioner: true, kind: 'belt' } }, variantConfig('tank', 'm130'))!]) {
      const r = await runChecks(c);
      expect(r.res.clashes, report(r.asm, r.res)).toHaveLength(0);
      expect(r.asm.warnings.map((w) => w.msg).join('\n')).not.toMatch(/нет места для ушек/);
    }
  });

  it('warns about a spring that will not work', () => {
    const on = (spring: object) => msgs(tank({ tracks: { tensioner: true, spring } }));
    expect(on({ D: 4, d: 0.6 }).join('\n')).toMatch(/error: Пружина натяжителя не надевается на винт M3/);
    expect(on({ L0: 8, d: 0.8, n: 10 }).join('\n')).toMatch(/error: Пружина натяжителя коротка/);
    expect(on({ L0: 8, d: 0.8 }).join('\n')).toMatch(/warn: Пружина натяжителя отпускает ленивец уже через 0,\d мм/);
    expect(on({ d: 0.3 }).join('\n')).toMatch(/warn: Натяг гусеницы слабый/);
    // a stiff spring is barely compressed: the force is right but it lets the idler go only a little way
    expect(on({ d: 1, D: 6 }).join('\n')).toMatch(/warn: Пружина натяжителя отпускает ленивец/);
    expect(on({ d: 1.2, D: 6, n: 3 }).join('\n')).toMatch(/warn: Натяг гусеницы сильный/);
    expect(on({}).filter((m) => /^(error|warn)/.test(m) && /[Нн]атяж|[Пп]ружин/.test(m))).toEqual([]);
  });
});
