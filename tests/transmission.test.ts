import { describe, expect, it } from 'vitest';
import { cylX, move } from '../src/cad/csg';
import { ManifoldEvaluator, loadManifold } from '../src/cad/evalManifold';
import { MOTORS } from '../src/model/catalog/motors';
import { bearing } from '../src/model/catalog/hardware';
import { transmissionCase } from '../src/parts/drivetrain';

const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

// Motor screws go in from inside the case: a screwdriver must reach each one straight
// through the front wall, and the screw head must pass the same hole.
describe('transmission motor screws', () => {
  it('every motor screw has a straight screwdriver path through the front wall', async () => {
    const ev = new ManifoldEvaluator(await loadManifold());
    const b = bearing('MR105')!;
    let checked = 0;
    for (const m of MOTORS) {
      if (m.kind === 'tt' || m.kind === 'n20' || (m.holeSpacing <= 0 && m.holeSpacing2 <= 0)) continue;
      const tr = transmissionCase({ cd: 29, spurR: 25, gearW: 7, bearing: b, motorFace: { d: m.d, bossD: m.bossD, holeSpacing: m.holeSpacing, holeSpacing2: m.holeSpacing2, screw: m.screw }, tol: 0.2, screw: 3, baseDrop: b.D / 2 + 4 });
      expect(tr.motorScrews.length, m.name).toBeGreaterThan(0);
      const wall = Math.max(b.B + 2, 5);
      for (const [y, z] of tr.motorScrews) {
        // from the inner face of the rear wall (screw head) out past the front wall
        const x0 = -tr.len / 2 + wall;
        const path = move(cylX(tr.access - 0.3, tr.len), x0, y, z);
        const hit = ev.intersection(tr.node, I, path, I, false).volume;
        expect(hit, `${m.name} screw at y=${y} z=${z}`).toBeLessThan(0.5);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(3);
  });
});
