import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { BOARDS, cloneSpec, getBattery, getMotor } from '../src/model/catalog';
import { normalizeConfig, type Config } from '../src/model/config';
import { presetConfig } from '../src/model/presets';
import { SECTIONS } from '../src/model/schema';
import { describe as report, runChecks } from './helpers/checkRun';

/** The user's small tank: N20 gearmotors, 11T sprocket, base 103, 1S battery, ESP32-C3 + TB6612. */
function smallTank(motor = 'n20', extra: object = {}): Config {
  const base = presetConfig('tank');
  const boards = ['esp32-c3-supermini', 'tb6612'].map((id) => structuredClone(BOARDS.find((b) => b.id === id)!));
  return normalizeConfig({
    battery: { ...cloneSpec(getBattery('lipo-1s-600')!) },
    boards,
    body: { wheelbase: 103, track: 102, clearance: 12, length: 210, width: 96, lightening: 'slots' },
    tracks: { width: 20, pitch: 12.5, sprocketTeeth: 11, roadWheels: 2, roadWheelD: 19, linkThickness: 3.5 },
    motor: cloneSpec(getMotor(motor)!),
    ...extra,
  }, base);
}

const worldBox = (asm: Awaited<ReturnType<typeof runChecks>>, id: string) => {
  const mesh = asm.meshes.get(id)!;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const inst of asm.asm.instances.filter((i) => i.part === id)) {
    const m = inst.m;
    const p = mesh.positions;
    for (let i = 0; i < p.length; i += 3) {
      const v = [0, 1, 2].map((r) => m[r] * p[i] + m[4 + r] * p[i + 1] + m[8 + r] * p[i + 2] + m[12 + r]);
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], v[k]);
        hi[k] = Math.max(hi[k], v[k]);
      }
    }
  }
  return { lo, hi };
};

describe('tank adapts to its motor', () => {
  for (const [label, cfg] of [
    ['small N20 tank (user link)', smallTank()],
    ['small TT tank (track 110: room for both shaft tails)', smallTank('tt', { body: { wheelbase: 103, track: 110, clearance: 12, length: 210, width: 96 } })],
    ['preset', presetConfig('tank')],
    ['preset with N20', normalizeConfig({ motor: cloneSpec(getMotor('n20')!) }, presetConfig('tank'))],
    ['130 gear stage, wide hull', normalizeConfig({ motor: cloneSpec(getMotor('130')!), body: { width: 120, track: 160 } }, presetConfig('tank'))],
  ] as const) {
    it(`${label}: zero clashes, no errors`, async () => {
      const r = await runChecks(cfg);
      const notes = report(r.asm, r.res);
      expect(r.res.clashes, notes).toEqual([]);
      expect([...r.asm.warnings, ...r.res.warnings].filter((w) => w.level === 'error'), notes).toEqual([]);
    }, 60000);
  }

  it('N20 turns the sprocket straight off its shaft: no gears, a hub boss through the side plate', async () => {
    const r = await runChecks(smallTank());
    expect(r.asm.parts.some((p) => /^(pinion|spur)-/.test(p.id))).toBe(false);
    expect(r.asm.parts.some((p) => /^sprocket-b\d+$/.test(p.id))).toBe(true);
  }, 60000);

  it('side plates stay inside the track loop: nothing below the lower run or ahead of the idler', async () => {
    const cfg = smallTank();
    const r = await runChecks(cfg);
    const sp = worldBox(r, 'side-plate-r');
    const links = worldBox(r, 'track-link');
    expect(sp.lo[2]).toBeGreaterThan(cfg.tracks.linkThickness);
    expect(sp.lo[0]).toBeGreaterThan(links.lo[0] + cfg.tracks.linkThickness);
    expect(sp.hi[0]).toBeLessThan(links.hi[0] - cfg.tracks.linkThickness);
  }, 60000);

  it('TT tails meeting in a narrow hull are explained', async () => {
    const r = await runChecks(smallTank('tt'));
    const w = r.res.warnings.find((x) => x.key === 'clash:motor|motor');
    expect(w?.msg, report(r.asm, r.res)).toMatch(/хвостовики валов/);
    expect(w?.paths).toContain('body.width');
  }, 60000);

  it('a deck too long for the free span is an error with fix paths, not a clash', async () => {
    const big = smallTank('tt', { body: { wheelbase: 103, track: 110, clearance: 12, length: 210, width: 96 } });
    big.boards = ['esp32-devkit', 'l298n', 'esc-brushed-30a'].map((id) => structuredClone(BOARDS.find((b) => b.id === id)!));
    const r = await runChecks(big);
    expect(r.res.clashes, report(r.asm, r.res)).toEqual([]);
    const w = r.asm.warnings.find((x) => /Площадка электроники/.test(x.msg));
    expect(w?.level).toBe('error');
    expect(w?.paths).toContain('body.wheelbase');
  }, 60000);

  it('boards too long along the hull are turned across when that lets the deck stand over the battery', async () => {
    const cfg = smallTank('tt', { body: { wheelbase: 103, track: 110, clearance: 12, length: 210, width: 96 } });
    cfg.boards = ['esp32-devkit', 'l298n'].map((id) => structuredClone(BOARDS.find((b) => b.id === id)!));
    const r = await runChecks(cfg);
    const notes = report(r.asm, r.res);
    expect(r.res.clashes, notes).toEqual([]);
    expect([...r.asm.warnings, ...r.res.warnings].filter((w) => w.level === 'error'), notes).toEqual([]);
    expect(r.asm.warnings.some((w) => /повёрнуты на 90°/.test(w.msg))).toBe(true);
    const deck = worldBox(r, 'electronics-deck');
    const batt = worldBox(r, 'battery');
    expect(deck.lo[2]).toBeGreaterThan(batt.hi[2]);
  }, 60000);

  for (const wb of [66, 50]) it(`a compact N20 belt tank (user link, base ${wb}): the receiver-driver stands over the battery and drives both sides, the side plates bolt on`, async () => {
    const cfg = normalizeConfig({
      battery: { ...cloneSpec(getBattery('lipo-1s-600')!) },
      boards: [structuredClone(BOARDS.find((b) => b.id === 'fc5tpro-plus')!)],
      body: { wheelbase: wb, track: 103, clearance: 22, length: 210, width: 96, lightening: 'slots' },
      tracks: { kind: 'belt', width: 20, pitch: 7, sprocketTeeth: 10, roadWheels: 2, roadWheelD: 18, linkThickness: 2, pinD: 2 },
      drive: { module: 1.1 },
      motor: cloneSpec(getMotor('n20')!),
    }, presetConfig('tank'));
    const r = await runChecks(cfg);
    const notes = report(r.asm, r.res);
    expect(r.res.clashes, notes).toEqual([]);
    expect([...r.asm.warnings, ...r.res.warnings].filter((w) => w.level === 'error' || /Борта:/.test(w.msg)), notes).toEqual([]);
    const deck = worldBox(r, 'electronics-deck');
    const batt = worldBox(r, 'battery');
    expect(deck.lo[2]).toBeGreaterThan(batt.hi[2]);
    expect(deck.lo[0]).toBeLessThan(batt.hi[0]);
    expect(deck.hi[0]).toBeGreaterThan(batt.lo[0]);
    // the receiver's two motor outputs are the driver: no extra regulator bought
    expect(r.asm.bom.some((l) => /Двухканальный регулятор/.test(l.name))).toBe(false);
    // two lips a side, each with a screw through the side plate
    expect((r.asm.fixings ?? []).filter((f) => f.what === 'борт к днищу')).toHaveLength(4);
  }, 60000);

  it('electronics pack against the free front end', async () => {
    const r = await runChecks(smallTank());
    const hull = worldBox(r, 'hull-plate');
    const deck = worldBox(r, 'electronics-deck');
    const batt = worldBox(r, 'battery-holder');
    const front = Math.max(deck.hi[0], batt.hi[0]);
    expect(hull.hi[0] - front).toBeLessThan(8);
  }, 60000);
});

describe('coaxial N20 mount (user link: «why so much plastic»)', () => {
  it('slim: thin cradle walls, a tapered face, base ears beside the cradle (the motor hangs over the base behind it)', async () => {
    const r = await runChecks(smallTank());
    const mesh = r.meshes.get('motor-mount')!;
    // the user's tank had 3.8 cm³ (a 30 mm face, a solid 18 mm cradle, a base reaching 8 mm behind it), now 2.6
    expect(mesh.volume).toBeLessThan(3000);
    const inst = r.asm.instances.filter((i) => i.part === 'motor-mount');
    const motor = r.asm.instances.filter((i) => i.part === 'motor');
    expect(inst.length).toBe(2);
    // the base screws stand beside the cradle, clear of the motor: the screw check passes
    expect([...r.asm.warnings, ...r.res.warnings].filter((w) => w.key?.startsWith('fix:')).map((w) => w.msg)).toEqual([]);
    expect(motor.length).toBe(2);
  }, 60000);
});

describe('tank bumpers (user: «the bumpers toggle does nothing on the tank»)', () => {
  const xMin = (r: Awaited<ReturnType<typeof runChecks>>, part: string) => {
    let lo = Infinity;
    for (const inst of r.asm.instances.filter((i) => i.part === part)) {
      const p = r.meshes.get(part)!.positions;
      for (let i = 0; i < p.length; i += 3) lo = Math.min(lo, inst.m[0] * p[i] + inst.m[4] * p[i + 1] + inst.m[8] * p[i + 2] + inst.m[12]);
    }
    return lo;
  };
  for (const [label, base] of [['preset (TT cans out past the hull)', presetConfig('tank')], ['small N20 tank (user link)', smallTank()]] as const) {
    it(`${label}: front and rear bumpers under the hull, bolted, clear of everything`, async () => {
      const r = await runChecks(normalizeConfig({ body: { bumpers: true } }, base));
      const notes = report(r.asm, r.res);
      expect(r.asm.parts.filter((p) => p.id.startsWith('bumper')).length, notes).toBeGreaterThanOrEqual(1);
      expect(r.asm.instances.filter((i) => i.part.startsWith('bumper')).length).toBe(2);
      expect(r.res.clashes, notes).toEqual([]);
      const ws = [...r.asm.warnings, ...r.res.warnings];
      // (that a bumper stands out of the tracks is a note, not a fault of its mounting)
      expect(ws.filter((w) => w.level === 'error' || (/бампер/i.test(w.msg) && !/^(Спереди|Сзади) за гусеницы/.test(w.msg))).map((w) => w.msg), notes).toEqual([]);
      // bolted (no «бампер без крепления» above): two screws per bumper, merged into the BOM lines of their
      // size, or a post's screw made 3 mm longer
      const m3 = (asm: typeof r.asm) => asm.bom.filter((l) => l.category === 'hardware' && /^Винт DIN/.test(l.name) && /^M3×/.test(l.spec)).reduce((n, l) => n + l.qty, 0);
      const plain = await runChecks(base);
      expect(m3(r.asm)).toBeGreaterThanOrEqual(m3(plain.asm));
      // the rear bar stands behind the motors
      expect(xMin(r, 'bumper')).toBeLessThan(xMin(r, 'motor'));
    }, 60000);
  }
});

// User: «кажется что моторы то можно было бы и развернуть чтоб не торчали»
describe('TT gearmotors on a tank: inside the hull or behind it', () => {
  const turned = (turn: 'front' | 'back', patch: object = {}) => normalizeConfig({ drive: { motorTurn: turn }, ...patch }, presetConfig('tank'));
  const errors = (r: Awaited<ReturnType<typeof runChecks>>) => [...r.asm.warnings, ...r.res.warnings].filter((w) => w.level === 'error');

  it('inside by default: nothing stands out past the side plates', async () => {
    expect(presetConfig('tank').motor.kind).toBe('tt');
    const r = await runChecks(presetConfig('tank'));
    const motor = worldBox(r, 'motor');
    const plate = worldBox(r, 'side-plate-r');
    expect(motor.lo[0]).toBeGreaterThan(plate.lo[0]);
    expect(motor.hi[0]).toBeLessThan(worldBox(r, 'electronics-deck').lo[0]);
    // the cradle lies on the hull and both its screws are on it
    const holes = worldBox(r, 'hull-plate');
    expect(worldBox(r, 'tt-cradle').lo[0]).toBeGreaterThan(holes.lo[0] - 2);
  }, 60000);

  it('behind when asked', async () => {
    const r = await runChecks(turned('back'));
    expect(worldBox(r, 'motor').lo[0]).toBeLessThan(worldBox(r, 'side-plate-r').lo[0] - 20);
    expect(r.res.clashes, report(r.asm, r.res)).toEqual([]);
    expect(errors(r)).toEqual([]);
  }, 60000);

  for (const [name, patch] of [
    ['belt', { tracks: { kind: 'belt' } }],
    ['tensioner and bumpers', { tracks: { tensioner: true }, body: { bumpers: true } }],
    ['short hull', { body: { length: 187 } }],
    ['hull far too short', { body: { length: 150 } }],
    ['narrow', { body: { track: 130, width: 90 } }],
  ] as const) it(`inside, ${name}: zero clashes, no errors`, async () => {
    const r = await runChecks(turned('front', patch));
    const notes = report(r.asm, r.res);
    expect(r.res.clashes, notes).toEqual([]);
    expect(errors(r), notes).toEqual([]);
    expect(r.asm.warnings.some((w) => w.msg.includes('свисают с днища')), notes).toBe(name === 'hull far too short');
  }, 60000);

  for (const kind of ['links', 'belt'] as const) it(`small tank on ${kind} with a tensioner: the lips stand beside the motors`, async () => {
    const small = smallTank('tt', { body: { wheelbase: 103, track: 110, clearance: 12, length: 210, width: 96 } });
    const r = await runChecks(normalizeConfig({ tracks: { kind, tensioner: true } }, small));
    const notes = report(r.asm, r.res);
    expect(r.res.clashes, notes).toEqual([]);
    expect(r.asm.warnings.some((w) => w.msg.includes('ушек крепления')), notes).toBe(false);
  }, 60000);

  it('the choice shows for such motors only; a buggy’s "up" is not one of a tank’s', () => {
    const field = SECTIONS.flatMap((s) => s.fields).find((f) => 'path' in f && f.path === 'drive.motorTurn' && f.kind === 'segmented' && f.options.length === 2)!;
    expect(field.show!(presetConfig('tank'))).toBe(true);
    expect(field.show!(smallTank('n20'))).toBe(false);
    expect(field.show!(presetConfig('skid'))).toBe(false);
    expect(normalizeConfig({ drive: { motorTurn: 'up' } }, presetConfig('tank')).drive.motorTurn).toBe('front');
  });

  it('no room for the boards ahead of the motors: they stay behind the hull, with a note at the setting', async () => {
    const cfg = smallTank('tt', { body: { wheelbase: 103, track: 110, clearance: 12, length: 210, width: 96 } });
    cfg.boards = ['esp32-devkit', 'l298n'].map((id) => structuredClone(BOARDS.find((b) => b.id === id)!));
    const r = await runChecks(cfg);
    const notes = report(r.asm, r.res);
    expect(r.res.clashes, notes).toEqual([]);
    expect(errors(r), notes).toEqual([]);
    expect(worldBox(r, 'motor').lo[0]).toBeLessThan(worldBox(r, 'side-plate-r').lo[0]);
    const w = r.asm.warnings.find((x) => x.msg.startsWith('Внутрь моторы не помещаются'));
    expect(w?.paths, notes).toContain('drive.motorTurn');
    // asked for: no note
    const back = buildAssembly(normalizeConfig({ drive: { motorTurn: 'back' } }, cfg));
    expect(back.warnings.some((x) => x.msg.startsWith('Внутрь моторы'))).toBe(false);
    expect(back.instances).toEqual(r.asm.instances);
  }, 60000);
});
