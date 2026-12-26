import { expect, it } from 'vitest';
import { DriveSim } from '../../src/drive/sim';
import { Terrain, rng } from '../../src/drive/terrain';
import { type Car, ride, run, sane } from './drive';

const ground = new Terrain();

/** A minute of random keys all over the ground: nothing breaks. */
export function randomSuite(cars: Car[]) {
  it.each(cars)('%s %s stays in one piece', async (type, variant) => {
    const { model } = await ride(type, variant);
    const sim = new DriveSim(model, ground);
    const r = rng(type.length * 7 + variant.length);
    for (let k = 0; k < 30; k++) {
      // every few seconds it is put before another station
      if (k % 5 === 0) {
        const s = ground.stations[Math.floor(r() * ground.stations.length)];
        const [x, y] = Terrain.world(s, -250, (r() - 0.5) * s.wid * 0.8);
        sim.place(x, y, Math.atan2(s.dir[1], s.dir[0]) + (r() - 0.5) * 0.8);
      }
      run(sim, 2, { throttle: r() < 0.8 ? 1 : -1, steer: Math.round(r() * 2 - 1), brake: r() < 0.1, limit: r() < 0.5 ? 1 : 0.25 });
      expect(sane(sim)).toBe(true);
      // never deep in the ground
      const [x, y, z] = sim.origin();
      expect(z).toBeGreaterThan(ground.height(x, y) - 120);
      if (sim.info().over) sim.upright();
    }
  });
}
