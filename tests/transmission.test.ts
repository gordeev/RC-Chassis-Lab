import { describe, expect, it } from 'vitest';
import { cylX, move } from '../src/cad/csg';
import { ManifoldEvaluator, loadManifold } from '../src/cad/evalManifold';
import { MOTORS } from '../src/model/catalog/motors';
import { bearing } from '../src/model/catalog/hardware';
import { gearPitchR, motorScrewAccessR, transmissionCase, transmissionLayout } from '../src/parts/drivetrain';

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

// 4×4: an idler between pinion and spur lifts the motor over the driveshaft yoke without changing the ratio.
describe('transmission idler', () => {
  it('lifts the motor to the needed height; its holes keep off the motor boss and screws', async () => {
    const ev = new ManifoldEvaluator(await loadManifold());
    const b = bearing('MR105')!;
    const tol = 0.2;
    let idlers = 0;
    for (const mo of MOTORS) {
      if (mo.kind === 'tt' || (mo.kind === 'n20' && mo.gearbox)) continue;
      for (const [m, pinion, spur] of [[0.5, 13, 45], [0.8, 11, 48], [1, 9, 30]] as const) {
        const face = { d: mo.d, bossD: mo.bossD, holeSpacing: mo.holeSpacing, holeSpacing2: mo.holeSpacing2, screw: mo.screw };
        const minCd = mo.d / 2 + 7.3; // can radius + printed yoke Ø5 + 1
        const hubR = { pinion: Math.max(mo.shaftD + 6, 8) / 2, spur: Math.max(5.2 + 6, 5.2 * 2.2) / 2 };
        const o = { m, pinion, spur, minCd, motorFace: face, bearing: b, tol, maxW: 59, hubR };
        const lay = transmissionLayout(o);
        const direct = gearPitchR(m, pinion) + gearPitchR(m, spur);
        const tag = `${mo.name} m${m} ${pinion}/${spur}`;
        if (direct >= minCd) {
          expect(lay.idler, tag).toBeNull();
          continue;
        }
        const ig = lay.idler!;
        expect(ig, tag).not.toBeNull();
        idlers++;
        expect(lay.cd, tag).toBeGreaterThanOrEqual(minCd - 1e-9);
        // meshes with both: idler - output and idler - motor at the pitch-radius sums
        expect(Math.hypot(ig.y, ig.z), tag).toBeCloseTo(gearPitchR(m, ig.teeth) + gearPitchR(m, spur), 6);
        expect(Math.hypot(ig.y, ig.z - lay.cd), tag).toBeCloseTo(gearPitchR(m, ig.teeth) + gearPitchR(m, pinion), 6);
        const rSeat = (ig.bearing.D + tol) / 2;
        expect(Math.hypot(ig.y, ig.z - lay.cd) - rSeat - (mo.bossD + 1) / 2, `${tag}: boss`).toBeGreaterThanOrEqual(1 - 1e-9);
        const tr = transmissionCase({ cd: lay.cd, spurR: m * (spur + 2) / 2, gearW: 6, bearing: b, motorFace: face, tol, screw: 3, baseDrop: b.D / 2 + 4, w: lay.w, idler: ig });
        expect(tr.w).toBeLessThanOrEqual(59);
        for (const [y, z] of tr.motorScrews) {
          expect(Math.hypot(y - ig.y, z - ig.z) - rSeat - motorScrewAccessR(mo.screw), `${tag}: screw`).toBeGreaterThanOrEqual(1 - 1e-9);
          // the screwdriver still reaches every screw straight through the front wall
          const path = move(cylX(tr.access - 0.3, tr.len), -tr.len / 2 + tr.wall, y, z);
          expect(ev.intersection(tr.node, I, path, I, false).volume, `${tag}: screw path`).toBeLessThan(0.5);
        }
        // the idler shaft passes through both walls
        const shaft = move(cylX(ig.shaftD / 2, tr.len + 10, { center: true }), 0, ig.y, ig.z);
        expect(ev.intersection(tr.node, I, shaft, I, false).volume, `${tag}: idler shaft`).toBeLessThan(0.5);
      }
    }
    expect(idlers).toBeGreaterThan(5);
  });
});
