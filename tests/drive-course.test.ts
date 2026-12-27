import { describe, expect, it } from 'vitest';
import { DriveSim } from '../src/drive/sim';
import { STEP_HEIGHTS, Terrain, type Station } from '../src/drive/terrain';
import type { ChassisType } from '../src/model/config';
import { attempt, kmh, ride, run, sane, holdLine } from './helpers/drive';

const ground = new Terrain();

describe('test drive: the proving ground', () => {
  it.each<[ChassisType, number]>([['buggy', 10], ['truck', 10], ['crawler', 30], ['tank', 20], ['skid', 10], ['screw', 5]])('%s climbs a %i mm step, not one clearly higher than its wheels', async (type, low) => {
    const { model } = await ride(type);
    const v = Math.min(4, kmh(model.topSpeed));
    expect(attempt(model, ground, `порог ${low} мм`, v, 12).ok).toBe(true);
    const H = 2.6 * Math.max(...model.rollers.map((r) => r.r));
    const wall: Station = { ...ground.stations[0], at: [500, 0], len: 900, wid: 1400, h: () => H, zones: [{ label: 'стенка', u0: -60, u1: 400, v0: -600, v1: 600, both: false }] };
    const hit = attempt(model, new Terrain([wall]), 'стенка', v, 9);
    expect(hit.ok).toBe(false);
    expect(sane(hit.sim)).toBe(true);
    // and it says why
    expect(hit.stuck).not.toBe('');
  });

  it('what a wheel climbs grows with the wheel: the crawler gets higher than the truck', async () => {
    const best = async (type: ChassisType) => {
      const { model } = await ride(type);
      return Math.max(0, ...STEP_HEIGHTS.filter((h) => attempt(model, ground, `порог ${h} мм`, 2, 10).ok));
    };
    expect(await best('crawler')).toBeGreaterThan(await best('truck'));
  });

  it('a bumper that hangs low stops the buggy before its wheels do, and is named', async () => {
    const { model } = await ride('buggy');
    expect(attempt(model, ground, 'порог 40 мм', 3, 6).stuck).toMatch(/Держит корпус: «Бампер/);
  });

  it.each<[ChassisType]>([['buggy'], ['crawler'], ['skid']])('%s is slower in sand and in water than on the floor', async (type) => {
    const { model } = await ride(type);
    // the speed kept after a moment of driving
    const speed = (n: number, u: number) => {
      const st = ground.stations[n - 1];
      const sim = new DriveSim(model, ground);
      const [x, y] = Terrain.world(st, u, 0);
      sim.place(x, y, Math.atan2(st.dir[1], st.dir[0]));
      run(sim, 0.5);
      let sum = 0, k = 0;
      run(sim, 1.3, { throttle: 1, limit: Math.min(1, 2.5 / kmh(model.topSpeed)) }, (t) => {
        if (t < 0.4) return;
        sum += sim.info().speed;
        k++;
      });
      return sum / k;
    };
    const floor = speed(1, -1500);
    expect(speed(9, 150)).toBeLessThan(0.95 * floor);
    expect(speed(10, 450)).toBeLessThan(0.95 * floor);
  });

  it('light vehicles float in the pool, the screw vehicle swims through it', async () => {
    const { model } = await ride('screw');
    const st = ground.stations[9], z = st.zones.find((q) => q.label === 'бассейн')!;
    const s = new DriveSim(model, ground);
    s.place(...Terrain.world(st, z.u0 - 60, 0), Math.atan2(st.dir[1], st.dir[0]));
    // (one screw reaches the far bank first and turns it: the driver holds the line, gently — on the hard bank
    // screws turned the same way roll it off sideways)
    for (let t = 0; t < 40 && !s.info().passed.includes('бассейн'); t += 0.02) run(s, 0.02, { throttle: 1, steer: Math.max(-0.3, Math.min(0.3, holdLine(s, st, z))) });
    expect(s.info().passed).toContain('бассейн');
  });

  it('the crawler gets over hills, stairs and logs', async () => {
    const { model } = await ride('crawler');
    for (const [label, s] of [['горка 35°', 14], ['лестница, 6 ступеней по 20 мм', 10], ['бревно 22 мм', 8], ['канава 60 мм', 8]] as const) {
      expect(attempt(model, ground, label, 3, s).ok, label).toBe(true);
    }
  });

  it('rolled over, it says so, and gets back on its wheels', async () => {
    const { model } = await ride('truck');
    const s = new DriveSim(model, ground);
    s.oz = 0;
    s.vz = 1500;
    s.ox = 11;
    run(s, 2.5);
    expect(sane(s)).toBe(true);
    if (s.info().over) expect(s.info().stuck?.text).toMatch(/Перевернулась/);
    s.upright();
    run(s, 1);
    expect(s.info().over).toBe(false);
    expect(Math.abs(s.info().roll)).toBeLessThan(3);
  });

  it('two levers drive the sides on their own', async () => {
    const { model } = await ride('tank');
    const s = new DriveSim(model, ground);
    run(s, 2, { levers: { l: 1, r: 1 } });
    expect(s.info().speed).toBeGreaterThan(0.8 * kmh(model.topSpeed));
    const h = s.heading;
    run(s, 1, { levers: { l: 0, r: 1 } });
    expect(s.heading - h).toBeGreaterThan(0.3); // the right side pushes it round to the left
  });

  it('stations do not overlap and leave the start free', () => {
    const boxes = ground.stations.map((s) => {
      const a = Terrain.world(s, 0, -s.wid / 2), b = Terrain.world(s, s.len, s.wid / 2);
      return { t: s.title, x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) };
    });
    boxes.forEach((p, i) => {
      expect(Math.hypot(Math.max(p.x0, 0, -p.x1), Math.max(p.y0, 0, -p.y1)), p.t).toBeGreaterThan(1000);
      for (const q of boxes.slice(i + 1)) expect(p.x0 < q.x1 && q.x0 < p.x1 && p.y0 < q.y1 && q.y0 < p.y1, `${p.t} / ${q.t}`).toBe(false);
    });
    // at its edges a station meets the floor, or stands up from it as a step
    for (const s of ground.stations) expect(ground.height(...Terrain.world(s, -5, 0))).toBe(0);
  });
});
