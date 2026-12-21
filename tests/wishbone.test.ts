import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { mergeDeep, normalizeConfig, type Config } from '../src/model/config';
import { paramLimits } from '../src/model/limits';
import { SECTIONS, getPath } from '../src/model/schema';
import { presetConfig, variantConfig } from '../src/model/presets';
import { SPRINGS } from '../src/model/catalog/springs';
import { WISH_MIN_ARM, bumpSteer, shockLen, shockStroke, wishGeom, wishPose, type WishIn } from '../src/parts/wishbone';
import { checkAssembly } from '../src/assembly/check';
import { makeCheckOps } from '../src/cad/checkOps';
import { describe as report, evalForTests, runChecks } from './helpers/checkRun';

const getSpring = (id: string) => SPRINGS.find((s) => s.id === id);
type Patch = Record<string, Record<string, unknown>>;
function wish(patch: Patch = {}, variant = ''): Config {
  const b = variantConfig('buggy', variant);
  return normalizeConfig(mergeDeep(mergeDeep(structuredClone(b), { suspension: { front: 'wishbone' } }), patch), b);
}

const IN: WishIn = {
  kp: 56, gap: 16, r: 6, la: 17, alpha: 0.2, maxAngle: 30, linkFront: () => -12, baseZ: -18, travel: 10, spring: getSpring('std-35-med')!,
};
const dist = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const along = (p: readonly [number, number], a: number, l: number): [number, number] => [p[0] + l * Math.cos(a), p[1] + l * Math.sin(a)];

describe('double wishbones: geometry', () => {
  const g = wishGeom(IN);

  it('the arms and the hub keep their lengths through the travel, the wheel moves by the asked height', () => {
    const La = dist(g.lowIn, g.lowOut);
    const Lb = dist(g.upIn, g.upOut);
    const H = dist(g.lowOut, g.upOut);
    for (let dz = -g.droop; dz <= g.bump; dz += 1) {
      const p = wishPose(g, dz);
      const low = along(g.lowIn, p.low, La);
      const up = along(g.upIn, p.up, Lb);
      expect(dist(low, up)).toBeCloseTo(H, 3);
      expect(dist(low, p.at)).toBeLessThan(1e-6);
      // the hub stays within a few degrees of upright
      expect(Math.abs((p.tilt * 180) / Math.PI)).toBeLessThan(6);
    }
    const rest = wishPose(g, 0);
    expect(rest.tilt).toBeCloseTo(0, 3);
    expect(dist(rest.at, g.lowOut)).toBeLessThan(0.01);
    expect(wishPose(g, 5).at[1] - wishPose(g, 0).at[1]).toBeGreaterThan(4.5);
  });

  it('the wheel gains camber in bump: its top leans in', () => {
    expect(wishPose(g, g.bump).tilt).toBeGreaterThan(0); // turns the top of the left wheel towards the car
  });

  it('the shock is extended at full droop and never shorter than it compresses', () => {
    const len = (dz: number) => dist(g.shock.top, along(g.lowIn, wishPose(g, dz).low, g.shock.at));
    expect(len(-g.droop)).toBeCloseTo(shockLen(IN.spring), 1);
    expect(len(0)).toBeCloseTo(g.shock.ride, 1);
    expect(len(g.bump)).toBeGreaterThanOrEqual(shockLen(IN.spring) - shockStroke(IN.spring) - 0.01);
    expect(g.bump + g.droop).toBeCloseTo(IN.travel, 5);
    // a short spring gives less travel than asked, and says how much is missing
    const s = wishGeom({ ...IN, travel: 20, spring: getSpring('mini-24')! });
    expect(s.short).toBeGreaterThan(5);
    expect(s.bump + s.droop + s.short).toBeCloseTo(20, 5);
  });

  it('level links steer the wheels little, steep ones more', () => {
    const o = { tipY: 53, linkZ: 2, armX: 16 };
    expect(Math.abs(bumpSteer(g, 0, o))).toBeLessThan(0.05);
    expect(Math.abs(bumpSteer(g, g.bump, o))).toBeLessThan(4);
  });
});

describe('double wishbones: config', () => {
  it('a rigid beam by default; old links stay on it; other types ignore the choice', () => {
    expect(presetConfig('buggy').suspension.front).toBe('beam');
    const b = presetConfig('buggy');
    const { front: _f, ...old } = b.suspension;
    expect(normalizeConfig({ ...b, suspension: old } as never, b).suspension.front).toBe('beam');
    expect(buildAssembly(b).parts.some((p) => p.id.startsWith('wish-'))).toBe(false);
    const t = presetConfig('truck');
    const tw = normalizeConfig(mergeDeep(structuredClone(t), { suspension: { front: 'wishbone' } }), t);
    expect(tw.steering).toEqual(t.steering);
    expect(buildAssembly(tw).parts.some((p) => p.id.startsWith('wish-'))).toBe(false);
  });

  it('puts the servo on the plate with two links, whatever was chosen for the beam; it stands or lies as asked', () => {
    const c = wish({ steering: { kind: 'linear', servoMount: 'bridge', servoOrient: 'side-left', linkage: 'rod' } });
    expect(c.steering).toMatchObject({ kind: 'servo', servoMount: 'plate', servoOrient: 'side-left', linkage: 'split' });
    expect(wish().steering.servoOrient).toBe('up');
    const orient = SECTIONS.flatMap((s) => s.fields).find((f) => 'path' in f && f.path === 'steering.servoOrient')!;
    expect(orient.show!(c)).toBe(true);
    expect(orient.show!(variantConfig('buggy', 'drift'))).toBe(true);
    const ids = buildAssembly(c).parts.map((p) => p.id);
    for (const id of ['wish-hub-l', 'wish-hub-r', 'wish-arm-low-l', 'wish-arm-up-r', 'wish-bulkhead', 'wish-tower']) expect(ids).toContain(id);
    expect(ids).not.toContain('front-beam');
  });

  it('too narrow a track is refused with the width it needs; the limit agrees', () => {
    const c = wish({ body: { track: 130, width: 80 } });
    const lim = paramLimits(c)['body.track'].min!;
    expect(lim).toBeGreaterThan(130);
    const err = (track: number) => buildAssembly(wish({ body: { track, width: 80 } })).warnings.some((w) => w.level === 'error' && w.msg.includes(`короче ${WISH_MIN_ARM} мм`));
    expect(err(130)).toBe(true);
    expect(err(lim)).toBe(false);
  });

  it('a nose too short for the bulkhead is an error', () => {
    const bad = (length: number) => buildAssembly(wish({ body: { length } })).warnings.some((w) => w.level === 'error' && w.msg.includes('свисает'));
    expect(bad(230)).toBe(true);
    expect(bad(250)).toBe(false);
  });
});

describe('double wishbones: the whole car', () => {
  const top = paramLimits(wish())['body.clearance'].max!;
  const CASES: [string, Config][] = [
    ['base', wish()],
    ['printed shocks', wish({ make: { shocks: 'print' } })],
    ['45° lock, no room for wide bumper tabs', wish({ steering: { maxAngle: 45 } })],
    ['highest chassis', wish({ body: { clearance: top } })],
    ['low chassis, short arm', wish({ body: { clearance: 10, track: 143, width: 90 } })],
    ['long travel on big wheels', wish({ body: { track: 230, clearance: 28 }, wheels: { d: 110, w: 40 }, suspension: { travel: 24, spring: { ...getSpring('long-50')! } } })],
    ['1:10 on-road, 50° lock', wish({ steering: { maxAngle: 50 }, body: { track: 184 } }, 'onroad')],
    ['servo on its side', wish({ steering: { servoOrient: 'side-left' } })],
    ['servo on its side, bought links, low chassis', wish({ steering: { servoOrient: 'side-right' }, make: { links: 'buy' }, body: { clearance: 10, track: 143, width: 90 } })],
    ['servo on its side, long travel on big wheels', wish({ steering: { servoOrient: 'side-left' }, body: { track: 230, clearance: 28 }, wheels: { d: 110, w: 40 }, suspension: { travel: 24, spring: { ...getSpring('long-50')! } } })],
    ['drift 1:10, servo standing', wish({ steering: { servoOrient: 'up' } }, 'drift')],
    ['prerunner, servo on its side', wish({ steering: { servoOrient: 'side-right' } }, 'prerunner')],
  ];
  for (const [name, c] of CASES) {
    it(`${name}: nothing touches at rest, in the turn, in bump and in droop`, async () => {
      const r = await runChecks(c);
      const notes = report(r.asm, r.res);
      expect(r.res.clashes, notes).toEqual([]);
      expect([...r.asm.warnings, ...r.res.warnings].filter((w) => w.level === 'error'), notes).toEqual([]);
      expect(r.res.steer!.left, notes).toBeGreaterThanOrEqual(c.steering.maxAngle);
      expect(r.res.steer!.right, notes).toBeGreaterThanOrEqual(c.steering.maxAngle);
      expect(r.asm.poses!.length).toBe(2);
      expect(r.res.passed.filter((p) => p.startsWith('Подвеска')).length, notes).toBe(2);
      // both wheels, their hubs and the shocks take part
      const ids = (k: number) => new Set(r.asm.poses![k].moves.map(([i]) => r.asm.instances[i].part));
      for (const id of ['wish-hub-l', 'wish-hub-r', 'tyre', 'rim', 'wish-arm-up-l', 'wish-arm-low-r', 'wish-kingpin']) expect([...ids(0)].some((x) => x.startsWith(id)), id).toBe(true);
    });
  }

  it('a servo on its side: two links on its horn pin, side by side, nearly level; no slot tab, no bridge', async () => {
    const c = variantConfig('buggy', 'drift');
    expect(c.steering.servoOrient).toBe('side-left');
    const { asm, meshes } = await runChecks(c);
    const ids = asm.parts.map((p) => p.id);
    expect(ids.some((id) => id.startsWith('servo-cradle'))).toBe(true);
    expect(ids.some((id) => /^(tie-rod|steer-link|servo-bridge)/.test(id))).toBe(false);
    const { horn, links } = asm.kin!;
    expect(horn!.aboutX).toBeDefined();
    expect(links!.map((l) => l.to).sort()).toEqual([-1, 1]);
    for (const l of links!) {
      const inst = asm.instances[l.inst];
      const P = meshes.get(inst.part)!.positions;
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) {
        const v = inst.m[k] * P[i] + inst.m[4 + k] * P[i + 1] + inst.m[8 + k] * P[i + 2] + inst.m[12 + k];
        lo[k] = Math.min(lo[k], v);
        hi[k] = Math.max(hi[k], v);
      }
      // reaches from the horn pin on the centre line out to its own knuckle
      expect(l.to * (l.to > 0 ? lo[1] : hi[1])).toBeGreaterThan(-6);
      expect(l.to * (l.to > 0 ? hi[1] : lo[1])).toBeGreaterThan(40);
      expect(hi[2] - lo[2]).toBeLessThan(12);
    }
    const [a, b] = links!.map((l) => l.hx!);
    expect(Math.abs(a - b)).toBeGreaterThanOrEqual(4); // the eyes do not share a place on the pin
  });

  it('a part in the way of the travel is reported', async () => {
    const r = await runChecks(wish());
    const { asm } = r;
    const lift = asm.poses![0].moves.map(([i, m]) => [i, m.map((v, k) => (k === 14 ? v + 15 : v))] as [number, number[]]);
    const { ev, meshes } = await evalForTests(asm);
    // one arm lifted off its pin goes through the others
    const broken = { ...asm, poses: [{ label: 'Проба', moves: lift.slice(0, 1) as never }] };
    const res = checkAssembly(broken, makeCheckOps(ev, broken, meshes), { clearance: 18, maxAngle: null, withMeshes: false });
    expect(res.warnings.some((w) => w.level === 'error' && w.msg.startsWith('Проба:'))).toBe(true);
  });

  it('every bounded value of the car lies within its limits', () => {
    const c = wish();
    for (const [path, l] of Object.entries(paramLimits(c))) {
      const v = getPath(c, path) as number;
      expect(v, path).toBeGreaterThanOrEqual(l.min ?? -Infinity);
      expect(v, path).toBeLessThanOrEqual(l.max ?? Infinity);
    }
  });
});

describe('printed shocks', () => {
  it('stand on the solid axles of a truck without touching anything, rod and spring drawn', async () => {
    const b = presetConfig('truck');
    const c = normalizeConfig(mergeDeep(structuredClone(b), { suspension: { kind: 'coil' }, make: { shocks: 'print' } }), b);
    const r = await runChecks(c);
    expect(r.res.clashes, report(r.asm, r.res)).toEqual([]);
    const ids = r.asm.parts.map((p) => p.id);
    expect(ids.some((x) => /^shock-\d/.test(x))).toBe(true);
    expect(ids.some((x) => x.startsWith('shock-rod-'))).toBe(true);
  });
});
