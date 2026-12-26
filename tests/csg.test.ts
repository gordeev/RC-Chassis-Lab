import { describe, expect, it } from 'vitest';
import { box, cyl, diff, union, move, extrude, rect, revolve, poly, cylX, cylY } from '../src/cad/csg';
import { ManifoldEvaluator, loadManifold, QUALITY_PREVIEW } from '../src/cad/evalManifold';
import { involuteGear, sprocketProfile, gearCenterDistance } from '../src/cad/profiles';
import { Tf } from '../src/cad/transform';
import { LINEARS, cloneSpec } from '../src/model/catalog';
import { linearMock } from '../src/parts/components';

describe('csg + manifold', () => {
  it('box minus hole has expected volume', async () => {
    const w = await loadManifold();
    const ev = new ManifoldEvaluator(w, QUALITY_PREVIEW);
    const m = ev.toMesh(diff(box(10, 10, 10, true), cyl(2, 20, { center: true })));
    expect(m.volume).toBeGreaterThan(1000 - Math.PI * 4 * 10 - 5);
    expect(m.volume).toBeLessThan(1000 - Math.PI * 4 * 10 + 8);
    expect(m.min[0]).toBeCloseTo(-5);
  });

  it('extrude rounded rect, revolve, union', async () => {
    const ev = new ManifoldEvaluator(await loadManifold());
    const plate = extrude(rect(40, 20, 4), 3);
    const ring = revolve(poly([[5, 0], [8, 0], [8, 4], [5, 4]]));
    const m = ev.toMesh(union(plate, move(ring, 0, 0, 3)));
    expect(m.tris).toBeGreaterThan(20);
    expect(m.max[2]).toBeCloseTo(7);
  });

  it('a polygon fills whichever way it winds (as in FreeCAD / OpenSCAD)', async () => {
    const ev = new ManifoldEvaluator(await loadManifold());
    const ccw: [number, number][] = [[0, 0], [10, 0], [0, 6]];
    expect(ev.toMesh(extrude(poly([...ccw].reverse()), 2)).volume).toBeCloseTo(60, 3);
    expect(ev.toMesh(extrude(poly(ccw), 2)).volume).toBeCloseTo(60, 3);
    expect(ev.toMesh(revolve(poly([[5, 0], [5, 4], [8, 4], [8, 0]]))).volume).toBeGreaterThan(400);
  });

  it('cylX / cylY point along +X / +Y', async () => {
    const ev = new ManifoldEvaluator(await loadManifold());
    const x = ev.toMesh(cylX(1, 10));
    expect(x.max[0]).toBeCloseTo(10);
    const y = ev.toMesh(cylY(1, 10));
    expect(y.max[1]).toBeCloseTo(10);
  });

  it('gear and sprocket profiles are valid solids', async () => {
    const ev = new ManifoldEvaluator(await loadManifold());
    const g = ev.toMesh(extrude(involuteGear(1, 17), 5));
    expect(g.volume).toBeGreaterThan(Math.PI * 7 * 7 * 5);
    expect(g.max[0]).toBeLessThanOrEqual(9.6);
    const s = ev.toMesh(extrude(sprocketProfile(11, 12, 3), 4));
    expect(s.volume).toBeGreaterThan(100);
    expect(gearCenterDistance(1, 10, 30)).toBe(20);
  });

  it('shapes of no size leave the kernel alive', async () => {
    const ev = new ManifoldEvaluator(await loadManifold());
    const none = move(box(-3, 2, 1), 4, 0, 0);
    expect(ev.toMesh(union(box(1, 1, 1), none)).volume).toBeCloseTo(1);
    expect(ev.toMesh(diff(box(1, 1, 1), none, cyl(1, -2))).volume).toBeCloseTo(1);
    expect(ev.toMesh(diff(none, box(1, 1, 1))).volume).toBe(0);
    expect(ev.toMesh(extrude(rect(2, 2), 0)).volume).toBe(0);
    // sizes nobody can build: the program says so and goes on
    const lin = cloneSpec(LINEARS[0]);
    expect(ev.toMesh(linearMock({ ...lin, motorL: lin.len + 12 })).volume).toBeGreaterThan(0);
    expect(ev.toMesh(box(2, 2, 2)).volume).toBeCloseTo(8);
  });

  it('Tf applies operations in call order', () => {
    const p = Tf.of().move(1, 0, 0).rot(0, 0, 90).point([0, 0, 0]);
    expect(p[0]).toBeCloseTo(0);
    expect(p[1]).toBeCloseTo(1);
  });
});
