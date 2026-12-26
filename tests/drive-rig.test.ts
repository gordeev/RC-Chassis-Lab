import { describe, expect, it } from 'vitest';
import { apply, identity, type Mat4 } from '../src/cad/transform';
import { poseRig } from '../src/drive/rig';
import type { ChassisType } from '../src/model/config';
import { ride, type Ride } from './helpers/drive';

const pose = (r: Ride, o: { steer?: number; q?: number[]; path?: number } = {}) => {
  const n = r.model.rollers.length;
  return poseRig(r.model.rig, r.model.rollers, { steer: o.steer ?? 0, q: o.q ?? Array(n).fill(0), path: Array(n).fill(o.path ?? 0) }, { deg: 0, pose: new Map() });
};
/** Where the vehicle-frame point `p` of instance `k` goes. */
const to = (m: Map<number, Mat4>, k: number, p: [number, number, number]) => apply(m.get(k) ?? identity(), p);

describe('test drive: the parts move as the vehicle does', () => {
  it.each<[ChassisType, string]>([['buggy', ''], ['truck', ''], ['crawler', 'links'], ['skid', ''], ['tank', ''], ['screw', ''], ['screw', 'quad'], ['buggy', 'prerunner']])('%s %s: at rest every part is where the assembly has it', async (type, v) => {
    const r = await ride(type, v);
    for (const [k, m] of pose(r)) m.forEach((c, i) => expect(c, `instance ${k}`).toBeCloseTo(identity()[i], 3));
  });

  it.each<[ChassisType]>([['buggy'], ['truck'], ['crawler'], ['skid']])('%s: driving ahead turns the wheels over the top', async (type) => {
    const r = await ride(type);
    r.model.rollers.forEach((w, i) => {
      const on = r.model.rig.spins.filter((s) => s.r === i && s.ratio === 1);
      expect(on.length).toBeGreaterThan(0);
      const m = pose(r, { path: 10 });
      for (const s of on) {
        const top = to(m, s.k, [w.x, w.y, w.z + w.r]), low = to(m, s.k, [w.x, w.y, w.z - w.r]);
        expect(top[0] - w.x).toBeCloseTo(w.r * Math.sin(10 / w.r), 1);
        expect(low[0] - w.x).toBeCloseTo(-w.r * Math.sin(10 / w.r), 1);
      }
    });
  });

  it('a track runs back along the ground and closes on itself', async () => {
    const r = await ride('tank');
    for (const l of r.model.rig.loops) {
      const step = pose(r, { path: 4 });
      const at = (k: number): [number, number, number] => [r.asm.instances[k].m[12], r.asm.instances[k].m[13], r.asm.instances[k].m[14]];
      const low = l.links.reduce((a, b) => (at(b.k)[2] < at(a.k)[2] ? b : a)), high = l.links.reduce((a, b) => (at(b.k)[2] > at(a.k)[2] ? b : a));
      expect(to(step, low.k, at(low.k))[0] - at(low.k)[0]).toBeLessThan(-3);
      expect(to(step, high.k, at(high.k))[0] - at(high.k)[0]).toBeGreaterThan(3);
      const round = pose(r, { path: l.length });
      for (const q of l.links) at(q.k).forEach((c, i) => expect(to(round, q.k, at(q.k))[i]).toBeCloseTo(c, 1));
    }
  });

  it('the front wheels turn, the rear ones do not; a bump lifts the axle on its side', async () => {
    const r = await ride('truck');
    const { rollers, rig } = r.model;
    const wheel = (front: boolean, side: number) => rollers.findIndex((w) => w.front === front && w.side === side);
    const part = (i: number) => rig.spins.find((s) => s.r === i && s.ratio === 1)!.k;
    const ahead = (m: Map<number, Mat4>, i: number) => {
      const w = rollers[i], a = to(m, part(i), [w.x, w.y, w.z]), b = to(m, part(i), [w.x + 10, w.y, w.z]);
      return (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
    };
    const left = pose(r, { steer: 20 });
    expect(ahead(left, wheel(true, 1))).toBeGreaterThan(15);
    expect(ahead(left, wheel(true, -1))).toBeGreaterThan(10);
    expect(Math.abs(ahead(left, wheel(false, 1)))).toBeLessThan(0.01);

    const i = wheel(true, 1), j = wheel(true, -1);
    const up = pose(r, { q: rollers.map((_, k) => (k === i ? 6 : 0)) });
    const lift = (k: number) => to(up, part(k), [rollers[k].x, rollers[k].y, rollers[k].z])[2] - rollers[k].z;
    expect(lift(i)).toBeCloseTo(6, 0);
    expect(Math.abs(lift(j))).toBeLessThan(0.5);
  });
});
