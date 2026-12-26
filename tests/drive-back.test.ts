import { describe, expect, it } from 'vitest';
import type { DriveModel } from '../src/drive/model';
import { DriveSim } from '../src/drive/sim';
import { Terrain } from '../src/drive/terrain';
import { kmh, ride, run, sane, holdLine } from './helpers/drive';

/** Let it down on its back with the nose along `yaw`. */
function onBack(m: DriveModel, ground: Terrain, x = 0, y = 0, yaw = 0): DriveSim {
  const s = new DriveSim(m, ground);
  s.place(x, y, 0);
  const body = s as unknown as { q: number[]; z: number };
  body.q = [0, Math.cos(yaw / 2), Math.sin(yaw / 2), 0];
  body.z = 60;
  run(s, 1);
  return s;
}
const flat = new Terrain([]);

// User: «перевернул танк … кажется, что он мог бы ходить и перевёрнутым, но будто не может зацепиться»
describe('on its back', () => {
  it('a tank whose tracks are its highest part drives as fast as ever, the keys mean the same', async () => {
    const { model: m } = await ride('tank', 'mini-n20');
    for (const way of [1, -1]) {
      const s = onBack(m, flat);
      expect(s.R[8]).toBeLessThan(-0.99);
      expect(s.rides()).toBe(true);
      run(s, 3, { throttle: way });
      expect(s.info().speed * way).toBeGreaterThan(0.9 * kmh(m.topSpeed));
      expect(s.info().stuck).toBeNull();
      // the whole weight on the tracks
      expect(s.pressed.reduce((a, b) => a + b, 0)).toBeGreaterThan(0.95 * m.mass * 9810);
    }
    const s = onBack(m, flat);
    let yaw = 0, ph = s.heading;
    run(s, 3, { steer: 1 }, () => {
      yaw += Math.atan2(Math.sin(s.heading - ph), Math.cos(s.heading - ph));
      ph = s.heading;
    });
    expect(yaw).toBeGreaterThan(2);
    // the left lever is still the track on the left
    const l = onBack(m, flat);
    run(l, 1, { levers: { l: 1, r: 0 } });
    expect(Math.sin(l.heading)).toBeLessThan(-0.1);
    expect(sane(s)).toBe(true);
  });

  it.each(['порог 10 мм', 'порог 20 мм', 'горка 25°', 'гребёнка', 'канава 60 мм'])('the tank passes «%s» on its back', async (label) => {
    const { model: m } = await ride('tank', 'mini-n20');
    const g = new Terrain();
    const st = g.stations.find((q) => q.zones.some((z) => z.label === label))!, z = st.zones.find((q) => q.label === label)!;
    const [x, y] = Terrain.world(st, z.u0 - 180, (z.v0 + z.v1) / 2);
    const s = onBack(m, g, x, y, Math.atan2(st.dir[1], st.dir[0]));
    // (its top catches the crest and turns it a little: the driver holds the line)
    for (let t = 0; t < 14 && !s.info().passed.includes(label); t += 0.02) run(s, 0.02, { throttle: 1, steer: holdLine(s, st, z) });
    expect(s.info().passed).toContain(label);
    expect(s.R[8]).toBeLessThan(0);
  });

  it('names the part it lies on when the tracks do not reach the ground', async () => {
    const { model: m } = await ride('tank', '');
    const s = onBack(m, flat);
    run(s, 2, { throttle: 1 });
    expect(s.rides()).toBe(false);
    expect(s.info().stuck?.text).toMatch(/^Перевернулась, лежит на «.*L298N.*»: R/);
  });

  it('screws push the same way whichever side of them is down', async () => {
    const { model: m } = await ride('screw', 'mini-n20');
    const s = onBack(m, Object.assign(new Terrain([]), { field: 'snow' as const }));
    run(s, 3, { throttle: 1 });
    expect(s.info().speed).toBeGreaterThan(0.85 * kmh(m.topSpeed));
    const [ph] = [s.heading];
    run(s, 0.6, { steer: 1 });
    expect(Math.sin(s.heading - ph)).toBeGreaterThan(0.3);
  });
});
