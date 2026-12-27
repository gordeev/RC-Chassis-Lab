import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { outOfTracks } from '../src/assembly/check';
import { BOARDS, cloneSpec, getBattery } from '../src/model/catalog';
import { mergeDeep, normalizeConfig, type Config } from '../src/model/config';
import { variantConfig } from '../src/model/presets';
import { runChecks } from './helpers/checkRun';

/** A tank with changes on a preset; the body as long as it may be unless said otherwise. */
const tank = (variant: string, patch: object = {}): Config => {
  const base = variantConfig('tank', variant);
  return normalizeConfig(mergeDeep(mergeDeep(base, { body: { length: 260 } } as never), patch as never), base);
};

/** The hull's ends along X (the plate may be in pieces). */
function hullEnds({ asm, meshes }: Awaited<ReturnType<typeof runChecks>>): [number, number] {
  let [lo, hi] = [Infinity, -Infinity];
  for (const inst of asm.instances.filter((i) => i.part.startsWith('hull-plate'))) {
    const p = meshes.get(inst.part)!.positions;
    for (let k = 0; k < p.length; k += 3) {
      const x = inst.m[0] * p[k] + inst.m[4] * p[k + 1] + inst.m[8] * p[k + 2] + inst.m[12];
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
    }
  }
  return [lo, hi];
}

const about = (r: Awaited<ReturnType<typeof runChecks>>, re: RegExp) => [...r.asm.warnings, ...r.res.warnings].filter((w) => re.test(w.msg));

describe('a tank meets an obstacle with its tracks', () => {
  // the user's: 102 between the axles on a belt, and it stopped at the hull's nose
  const users = { boards: [structuredClone(BOARDS.find((b) => b.id === 'fc5tpro-plus')!)], battery: cloneSpec(getBattery('18650')!), body: { wheelbase: 102, track: 129, clearance: 19, length: 242 }, tracks: { kind: 'belt', width: 20, pitch: 8, sprocketTeeth: 13, roadWheels: 2, roadWheelD: 22 } };
  it.each([
    ['the user’s', tank('', users)],
    ['standard', tank('')],
    ['N20', tank('mini-n20')],
    ['N20 on a belt', tank('mini-n20', { tracks: { kind: 'belt' } })],
    ['130 motors', tank('m130')],
    ['130 motors with the tensioner', tank('m130', { tracks: { tensioner: true } })],
  ] as [string, Config][])('%s: the hull stays behind them however long it is set', async (_, c) => {
    const r = await runChecks(c);
    expect(r.res.clashes).toEqual([]);
    expect(about(r, /^Спереди за гусеницы/)).toEqual([]);
    expect(about(r, /^Днище выступает/)).toEqual([]);
    expect(about(r, /^Днище \d+ мм вместо 260|^Днище \d+ мм вместо 242/)).toHaveLength(1);
    // every screw of the hull has the plate round it
    const [lo, hi] = hullEnds(r);
    for (const f of r.asm.fixings!.filter((q) => q.what === 'днище корпуса')) {
      expect(f.a[0] - lo).toBeGreaterThan(3.5);
      expect(hi - f.a[0]).toBeGreaterThan(3.5);
    }
  }, 60000);

  it('the presets say the length they have', () => {
    for (const v of ['', 'mini-n20', 'm130']) expect(buildAssembly(variantConfig('tank', v)).warnings.filter((w) => w.msg.startsWith('Днище')), v).toEqual([]);
  });

  it('more clearance lets the hull be longer', async () => {
    const len = async (clearance: number) => {
      const [lo, hi] = hullEnds(await runChecks(tank('m130', { body: { clearance } })));
      return hi - lo;
    };
    expect(await len(30)).toBeGreaterThan(await len(20) + 5);
  }, 60000);

  it('bumpers stand out, and it says so; without them it passes', async () => {
    const r = await runChecks(tank('', { body: { bumpers: true } }));
    const [front] = about(r, /^Спереди за гусеницы/);
    expect(front).toMatchObject({ level: 'info', paths: ['body.bumpers'] });
    expect(front.msg).toContain('Бампер');
    const bare = await runChecks(tank('', { body: { bumpers: false, length: 210 } }));
    expect(bare.res.passed).toContain('Препятствие спереди и сзади первыми встречают гусеницы');
  }, 60000);

  it('motors put behind stand out there: a note with the way to turn them', async () => {
    const r = await runChecks(tank('', { drive: { motorTurn: 'back' } }));
    const [rear] = about(r, /^Сзади за гусеницы/);
    expect(rear).toMatchObject({ level: 'info' });
    expect(rear.paths).toContain('drive.motorTurn');
  }, 60000);

  it('no room behind the tracks: the hull is longer, said once with the reason', async () => {
    const r = await runChecks(tank('m130', { body: { wheelbase: 108, clearance: 18 }, tracks: { roadWheels: 2 }, drive: { motorTurn: 'back' } }));
    expect(r.res.clashes).toEqual([]);
    expect(about(r, /^Днище выступает за гусеницы/)).toHaveLength(1);
    expect(about(r, /^Спереди за гусеницы/)).toEqual([]);
  }, 60000);

  it('vehicles on wheels are not asked', async () => {
    const shapes = ({ asm, meshes }: Awaited<ReturnType<typeof runChecks>>) => asm.instances.map((i) => ({ min: [0, 0, 0] as [number, number, number], max: [0, 0, 0] as [number, number, number], volume: 0, positions: meshes.get(i.part)!.positions as Float32Array, indices: meshes.get(i.part)!.indices }));
    const skid = await runChecks(variantConfig('skid', ''));
    expect(outOfTracks(skid.asm, shapes(skid))).toBeNull();
    const t = await runChecks(tank('', { body: { bumpers: true } }));
    expect(outOfTracks(t.asm, shapes(t))!.front[0].part).toMatch(/^bumper/);
  }, 60000);
});
