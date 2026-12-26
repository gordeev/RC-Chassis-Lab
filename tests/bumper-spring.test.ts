import { describe, expect, it } from 'vitest';
import { runChecks } from './helpers/checkRun';
import { overhang, shells } from './helpers/printable';
import { buildAssembly } from '../src/assembly/build';
import { ManifoldEvaluator, loadManifold } from '../src/cad/evalManifold';
import { mergeDeep, normalizeConfig, type Config } from '../src/model/config';
import { presetConfig, variantConfig } from '../src/model/presets';
import { SECTIONS } from '../src/model/schema';
import { waveCalc, waveTravel } from '../src/parts/bumperspring';

const sprung = (type: Config['type'], variant = '', patch: object = {}): Config => {
  const base = variantConfig(type, variant);
  return normalizeConfig(mergeDeep(mergeDeep(base, { body: { bumpers: true, bumperMount: 'spring' } } as never), patch as never), base);
};
const count = (c: Config, id: string) => buildAssembly(c).instances.filter((i) => i.part === id).length;
const bought = (c: Config, name: RegExp, spec: string) => buildAssembly(c).bom.filter((b) => name.test(b.name) && b.spec === spec).reduce((s, b) => s + b.qty, 0);

describe('bumpers on wave springs', () => {
  it('rigid unless asked for; odd values are put right', () => {
    for (const t of ['buggy', 'truck', 'crawler', 'tank', 'skid'] as const) {
      expect(presetConfig(t).body.bumperMount).toBe('rigid');
      expect(buildAssembly(presetConfig(t)).parts.some((p) => p.id.startsWith('bumper-spring'))).toBe(false);
    }
    const base = presetConfig('buggy');
    const c = normalizeConfig({ body: { bumperMount: 'rubber', bumperWaves: 9, bumperWaveT: 0.2 } } as never, base);
    expect([c.body.bumperMount, c.body.bumperWaves, c.body.bumperWaveT]).toEqual(['rigid', 3, 1.2]);
  });

  it('the settings show with bumpers, the wave’s with springs', () => {
    const show = (path: string, c: Config) => SECTIONS.flatMap((x) => x.fields).find((f) => 'path' in f && f.path === path)!.show!(c);
    const off = normalizeConfig({ body: { bumpers: false } } as never, presetConfig('buggy'));
    expect([show('body.bumperMount', presetConfig('buggy')), show('body.bumperWaves', presetConfig('buggy')), show('body.bumperWaveT', sprung('buggy'))]).toEqual([true, false, true]);
    expect(show('body.bumperMount', off)).toBe(false);
    expect(show('body.bumperMount', presetConfig('screw'))).toBe(false);
  });

  // a ladder frame's lugs, a crawler's side plates, tabs under a plate, a narrow nose between steered tyres, a hull
  it.each([['truck', ''], ['crawler', 'micro'], ['buggy', ''], ['buggy', 'drift'], ['tank', 'mini-n20'], ['skid', '']] as const)('%s %s: nothing collides, every screw has its hole', async (type, variant) => {
    const c = sprung(type, variant);
    const { asm, res } = await runChecks(c);
    const about = [...asm.warnings, ...res.warnings].filter((w) => w.level === 'error' && /ампер/.test(w.msg)).map((w) => w.msg);
    expect(about).toEqual([]);
    expect(res.clashes.filter((x) => `${x.a} ${x.b}`.includes('bumper'))).toEqual([]);
    expect(asm.fixings!.filter((f) => f.what === 'бампер к пружине')).toHaveLength(4);
  });

  it('the springs are parts of their own, the same one at each corner of a ladder frame', () => {
    const c = sprung('truck');
    // both springs of an end hang on one pair of tongues under the rails' top flanges: one part an end
    expect([count(c, 'bumper'), count(c, 'bumper-spring'), count(c, 'bumper-spring-front')]).toEqual([2, 2, 0]);
    const rigid = normalizeConfig({ body: { bumperMount: 'rigid' } } as never, c);
    expect(bought(c, /^Гайка DIN 934/, 'M3') - bought(rigid, /^Гайка DIN 934/, 'M3')).toBe(4);
    expect(bought(c, /^Винт DIN 912/, 'M3×10') - bought(rigid, /^Винт DIN 912/, 'M3×10')).toBe(4);
  });

  // the lugs of old stood on edge over the leaf springs' hanger bolts, their nuts out of reach inside the channel
  it.each([['truck', ''], ['truck', 'short'], ['crawler', ''], ['crawler', 'links']] as const)('%s %s: the bumper goes on a ladder frame from above', (type, variant) => {
    const make = (body: object) => buildAssembly(sprung(type, variant, { body }));
    const flange = (a: ReturnType<typeof buildAssembly>) => a.parts.filter((p) => p.id.startsWith('frame-rail')).map((p) => JSON.stringify(p.node));
    const rails = flange(make({}));
    for (const body of [{}, { bumperMount: 'rigid' }]) {
      const asm = make(body);
      const screws = asm.fixings!.filter((f) => f.what === 'бампер к лонжерону');
      expect(screws).toHaveLength(8); // two a rail end
      for (const f of screws) {
        expect([f.a[0], f.a[1]]).toEqual([f.b[0], f.b[1]]); // upright, the head on top, the nut held in the tongue
        expect(f.b[2]).toBeGreaterThan(f.a[2]);
        expect(f.trap).toBe(true);
      }
      expect(flange(asm)).toEqual(rails);
    }
    // the rails do not change with the bumper: one that breaks, or comes later, is printed alone
    expect(flange(make({ bumpers: false }))).toEqual(rails);
  });

  it('a softer or stiffer spring fits the same bar', () => {
    const bar = (c: Config) => JSON.stringify(buildAssembly(c).parts.find((p) => p.id === 'bumper')!.node);
    const a = bar(sprung('truck'));
    for (const body of [{ bumperWaveT: 2.4 }, { bumperWaves: 1 }, { bumperWaves: 3, bumperWaveT: 1.2 }]) expect(bar(sprung('truck', '', { body }))).toBe(a);
  });

  it('thicker is stiffer, more waves are softer and travel further', () => {
    const k = (n: number, t: number, m = 'PETG') => waveCalc({ n, t, a: 9 }, m).k;
    expect(k(2, 2) / k(2, 1.6)).toBeCloseTo((2 / 1.6) ** 3, 1);
    expect(k(3, 1.6)).toBeLessThan(k(2, 1.6));
    expect(waveTravel({ n: 3 })).toBeGreaterThan(waveTravel({ n: 2 }));
    // a straight run of length 2a swings its ends: five of them, F·y along each, as a hand check
    const I = (10 * 1.6 ** 3) / 12;
    expect(k(2, 1.6) / ((1900 * I) / ((5 * 2 * 9 ** 3) / 3))).toBeGreaterThan(0.8);
    expect(k(2, 1.6) / ((1900 * I) / ((5 * 2 * 9 ** 3) / 3))).toBeLessThan(1.25);
  });

  it('warns when the plastic would crack, with advice that helps', () => {
    const says = (patch: object) => buildAssembly(sprung('truck', '', patch)).warnings.find((w) => w.msg.includes('могут треснуть'))?.msg;
    expect(says({})).toBeUndefined();
    expect(says({ body: { bumperWaveT: 3 } })).toMatch(/— сделайте волну тоньше$/);
    expect(says({ print: { material: 'PLA' } })).toMatch(/— печатайте пружины из PETG или сделайте волну тоньше$/);
  });

  it('no room between the steered tyres: rigid bumpers, and it says so', () => {
    const ids = (maxAngle: number) => {
      const asm = buildAssembly(sprung('buggy', '', { body: { track: 112 }, steering: { maxAngle } }));
      return { springs: asm.parts.some((p) => p.id.startsWith('bumper-spring')), said: asm.warnings.some((w) => w.msg.startsWith('Пружинам переднего бампера нет места')) };
    };
    expect(ids(45)).toEqual({ springs: false, said: true });
    expect(ids(30)).toEqual({ springs: true, said: false });
  });

  it('every piece is one solid and prints without supports', async () => {
    const ev = new ManifoldEvaluator(await loadManifold());
    for (const c of [sprung('truck'), sprung('buggy', 'drift'), sprung('truck', '', { body: { bumperWaves: 3, bumperWaveT: 1.2 } })]) {
      for (const p of buildAssembly(c).parts.filter((q) => q.id.startsWith('bumper'))) {
        expect(shells(ev, p.node), p.id).toBe(1);
        // only the nut pockets' roofs, bridged: two in a plain part, four more in a ladder frame's tongues
        expect(overhang(ev, p.node), p.id).toBeLessThan(p.id === 'bumper-spring' && c.type === 'truck' ? 130 : 60);
      }
    }
  });
});
