import { describe, expect, it } from 'vitest';
import { DriveSim } from '../src/drive/sim';
import { Terrain } from '../src/drive/terrain';
import { kmh, ride, run, sane } from './helpers/drive';

const field = (f: Terrain['field']) => Object.assign(new Terrain([]), { field: f });

/** Turn made (rad) and distance from where it began (mm) in `t` seconds. */
function swing(s: DriveSim, t: number, input: Parameters<typeof run>[2]) {
  const [x0, y0] = s.origin();
  let yaw = 0, ph = s.heading, far = 0;
  run(s, t, input, () => {
    yaw += Math.atan2(Math.sin(s.heading - ph), Math.cos(s.heading - ph));
    ph = s.heading;
    const [x, y] = s.origin();
    far = Math.max(far, Math.hypot(x - x0, y - y0));
  });
  return { yaw, far };
}

describe('the screw vehicle', () => {
  it.each(['', 'mini-n20', 'm370'])('%s turns on the spot on snow, both ways', async (id) => {
    const { model: m } = await ride('screw', id);
    for (const steer of [1, -1]) {
      const s = new DriveSim(m, field('snow'));
      run(s, 0.5);
      expect(s.bites()).toBe(true);
      const { yaw, far } = swing(s, 4, { steer });
      expect(yaw * steer).toBeGreaterThan(5);
      expect(yaw * steer).toBeLessThan(13);
      expect(far).toBeLessThan(200);
      expect(sane(s)).toBe(true);
    }
  });

  it.each(['', 'mini-n20', 'm370'])('%s drives straight and steers on the move on snow', async (id) => {
    const { model: m } = await ride('screw', id);
    const s = new DriveSim(m, field('snow'));
    const limit = Math.min(1, 1400 / m.topSpeed);
    const straight = swing(s, 4, { throttle: 1, limit });
    expect(Math.abs(straight.yaw)).toBeLessThan(0.1);
    expect(s.info().speed).toBeGreaterThan(0.85 * kmh(m.topSpeed) * limit);
    expect(swing(s, 4, { throttle: 1, steer: 1, limit }).yaw).toBeGreaterThan(2);
  });

  it.each(['', 'mini-n20', 'm370'])('%s only rolls sideways on a hard floor, and no faster than a walk of its own', async (id) => {
    const { model: m } = await ride('screw', id);
    const s = new DriveSim(m, field('floor'));
    run(s, 0.5);
    expect(s.bites()).toBe(false);
    const { yaw, far } = swing(s, 3, { steer: 1 });
    expect(Math.abs(yaw)).toBeLessThan(0.3);
    expect(far).toBeGreaterThan(500);
    expect(far).toBeLessThan(1500);
  });

  it('comes out of a spin on a hard floor once the key is let go', async () => {
    const { model: m } = await ride('screw', 'm370');
    const s = new DriveSim(m, field('floor'));
    const limit = 1400 / m.topSpeed;
    // gas and steering at once from a standstill: the screws lose their hold
    const spin = swing(s, 4, { throttle: 1, steer: 1, limit });
    expect(spin.yaw).toBeLessThan(8);
    run(s, 1.2, { throttle: 1, limit });
    expect(Math.abs(swing(s, 2, { throttle: 1, limit }).yaw)).toBeLessThan(0.15);
    expect(s.info().speed).toBeGreaterThan(4);
  });
});

describe('snow', () => {
  it('holds a wheeled vehicle worse than the floor, and it still drives', async () => {
    const { model: m } = await ride('truck', '');
    const way = (f: Terrain['field']) => {
      const s = new DriveSim(m, field(f));
      run(s, 0.5);
      return swing(s, 1, { throttle: 1 }).far;
    };
    const snow = way('snow');
    expect(snow).toBeGreaterThan(200);
    expect(snow).toBeLessThan(way('floor'));
  });
});

// User: «шнекоход … почему он не может развернуться на месте» on a hard floor: two screws cannot, four crossed ones can
describe('four screws, the threads crossed', () => {
  it.each(['floor', 'snow'] as const)('turns on the spot on %s, both ways, and drives straight', async (f) => {
    const { model: m } = await ride('screw', 'quad');
    expect(m.crossed && m.crab).toBe(true);
    for (const steer of [1, -1]) {
      const s = new DriveSim(m, field(f));
      run(s, 0.5);
      const { yaw, far } = swing(s, 4, { steer });
      expect(yaw * steer).toBeGreaterThan(5);
      expect(yaw * steer).toBeLessThan(13);
      expect(far).toBeLessThan(150);
      expect(sane(s)).toBe(true);
    }
    const s = new DriveSim(m, field(f));
    run(s, 0.5);
    expect(Math.abs(swing(s, 4, { throttle: 1 }).yaw)).toBeLessThan(0.05);
    expect(s.info().speed).toBeGreaterThan(0.9 * kmh(m.topSpeed));
  });

  it('drives sideways on a hard floor without turning, and says that it does not on snow', async () => {
    const { model: m } = await ride('screw', 'quad');
    for (const crab of [1, -1]) {
      const s = new DriveSim(m, field('floor'));
      run(s, 0.5);
      const { yaw, far } = swing(s, 3, { crab });
      expect(s.origin()[1] * crab).toBeGreaterThan(700);
      expect(Math.abs(s.origin()[0])).toBeLessThan(60);
      expect(far).toBeLessThan(1500);
      expect(Math.abs(yaw)).toBeLessThan(0.1);
      expect(s.info().stuck).toBeNull();
    }
    const s = new DriveSim(m, field('snow'));
    run(s, 3, { crab: 1 });
    expect(s.info().stuck?.text).toMatch(/боком едет только по твёрдому/);
  });

  it('on two channels it still turns, but has no sideways', async () => {
    const { model: m } = await ride('screw', '', (c) => { c.augers.count = 4; });
    expect(m.crossed).toBe(true);
    expect(m.crab).toBe(false);
    const s = new DriveSim(m, field('floor'));
    run(s, 0.5);
    expect(swing(s, 3, { crab: 1 }).far).toBeLessThan(5);
    expect(swing(s, 4, { steer: 1 }).yaw).toBeGreaterThan(5);
  });

  it('keeps the keys’ meaning on its back', async () => {
    const { model: m } = await ride('screw', 'mini-n20', (c) => { c.augers.count = 4; });
    const s = new DriveSim(m, field('floor'));
    const body = s as unknown as { q: number[]; z: number };
    body.q = [0, 1, 0, 0];
    body.z = 60;
    run(s, 1);
    expect(s.rides()).toBe(true);
    expect(swing(s, 3, { steer: 1 }).yaw).toBeGreaterThan(3);
    run(s, 2, { throttle: 1 });
    expect(s.info().speed).toBeGreaterThan(0.85 * kmh(m.topSpeed));
  });
});
