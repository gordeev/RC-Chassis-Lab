import { expect, it } from 'vitest';
import { DriveSim } from '../../src/drive/sim';
import { Terrain } from '../../src/drive/terrain';
import { type Car, kmh, ride, run, sane } from './drive';

const flat = new Terrain([]);

/** It settles, drives straight up to its stated speed, stops, reverses and turns. */
export function flatSuite(cars: Car[]) {
  it.each(cars)('%s %s stands, drives straight, turns and stops', async (type, variant) => {
    const { model: m } = await ride(type, variant);
    const s = new DriveSim(m, flat);

    // it settles where it stands, level
    run(s, 1);
    const [x0, y0, z0] = s.origin();
    expect(Math.hypot(s.vx, s.vy, s.vz)).toBeLessThan(2);
    expect(Math.hypot(x0, y0)).toBeLessThan(3);
    expect(Math.abs(z0)).toBeLessThan(6);
    expect(Math.abs(s.info().pitch)).toBeLessThan(2.5);
    expect(Math.abs(s.info().roll)).toBeLessThan(1.5);

    // full throttle: straight ahead, up to the speed the constructor states
    run(s, 8, { throttle: 1 });
    const [x1, y1] = s.origin();
    const top = kmh(m.topSpeed);
    expect(x1 - x0).toBeGreaterThan(500);
    // (nobody steers, and a motor or a pack off the middle pulls a little to its side)
    expect(Math.abs(y1 - y0)).toBeLessThan(0.03 * (x1 - x0));
    expect(s.info().speed).toBeGreaterThan(0.9 * top);
    expect(s.info().speed).toBeLessThan(1.06 * top);

    // the brake
    run(s, 6, { brake: true }, () => Math.abs(s.info().speed) > 0.05 ? undefined : false);
    expect(Math.abs(s.info().speed)).toBeLessThan(0.1);

    // backwards
    run(s, 1.5, { throttle: -1, limit: 0.5 });
    expect(s.info().speed).toBeLessThan(-0.1 * top);

    // round to the left
    s.place(0, 0, 0);
    const car = m.kind === 'car';
    const drive = { throttle: car ? 1 : 0, steer: 1, limit: car ? Math.min(1, 700 / m.topSpeed) : 1 };
    run(s, 2, drive);
    let way = 0, yaw = 0, [px, py] = s.origin(), ph = s.heading;
    run(s, 6, drive, () => {
      const [x, y] = s.origin();
      way += Math.hypot(x - px, y - py);
      yaw += Math.atan2(Math.sin(s.heading - ph), Math.cos(s.heading - ph));
      [px, py, ph] = [x, y, s.heading];
    });
    if (car) {
      expect(yaw).toBeGreaterThan(1);
      expect(way / yaw).toBeGreaterThan(0.7 * m.turnRadius!);
      // (locked axles scrub wide of it)
      expect(way / yaw).toBeLessThan(1.45 * m.turnRadius!);
    } else if (m.kind === 'tank' || m.crossed) {
      // on the spot (four screws: slower, their blades scrape)
      expect(yaw).toBeGreaterThan(m.crossed ? 4 : 6);
      expect(yaw).toBeLessThan(40);
      // about a point well inside its wheels: which pair slips decides where
      expect(way / yaw).toBeLessThan(Math.max(40, 0.4 * m.base));
    } else {
      // two screws turning against each other roll the vehicle sideways on a hard floor
      expect(way).toBeGreaterThan(200);
      expect(Math.abs(yaw)).toBeLessThan(0.6);
    }
    expect(sane(s)).toBe(true);
  });
}
