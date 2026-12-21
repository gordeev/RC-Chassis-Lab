import { describe, expect, it } from 'vitest';
import type { S3 } from '../src/cad/csg';
import { ManifoldEvaluator, loadManifold } from '../src/cad/evalManifold';
import { normalizeConfig } from '../src/model/config';
import { presetConfig } from '../src/model/presets';
import { rim, rimPrint, tire, tireShape } from '../src/parts/wheels';
import { diff, poly, revolve } from '../src/cad/csg';
import { buildAssembly } from '../src/assembly/build';
import { getMotor } from '../src/model/catalog';
import { sideShaftMount } from '../src/parts/components';
import { hornLink } from '../src/parts/steering';

/** Area (mm²) of faces that overhang more than 45° and are not on the bed. */
function overhang(ev: ManifoldEvaluator, node: S3): number {
  const m = ev.toMesh(node);
  const p = m.positions;
  let minZ = Infinity;
  for (let i = 2; i < p.length; i += 3) minZ = Math.min(minZ, p[i]);
  const idx = m.indices;
  const n = idx ? idx.length / 3 : p.length / 9;
  let bad = 0;
  for (let k = 0; k < n; k++) {
    const [a, b, c] = idx ? [idx[3 * k], idx[3 * k + 1], idx[3 * k + 2]] : [3 * k, 3 * k + 1, 3 * k + 2];
    const ux = p[3 * b] - p[3 * a], uy = p[3 * b + 1] - p[3 * a + 1], uz = p[3 * b + 2] - p[3 * a + 2];
    const vx = p[3 * c] - p[3 * a], vy = p[3 * c + 1] - p[3 * a + 1], vz = p[3 * c + 2] - p[3 * a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const ar = Math.hypot(nx, ny, nz) / 2;
    if (Math.min(p[3 * a + 2], p[3 * b + 2], p[3 * c + 2]) < minZ + 0.05) continue;
    if (ar > 0 && nz / (2 * ar) < -Math.cos(Math.PI / 4) - 0.02) bad += ar;
  }
  return bad;
}

// TPU tyres and rims print without supports: only tiny ledges / bridged seat roofs remain.
describe('wheels print without supports', () => {
  it('tyres', async () => {
    const ev = new ManifoldEvaluator(await loadManifold());
    for (const tread of ['knobby', 'crawler', 'chevron', 'slick'] as const) for (const [d, w] of [[80, 34], [108, 42], [60, 20]]) {
      const c = presetConfig('buggy');
      c.wheels.tread = tread;
      c.wheels.d = d;
      c.wheels.w = w;
      expect(overhang(ev, tire(c)), `${tread} ${d}×${w}`).toBeLessThan(25);
    }
  });
  it('tread never stands off the shoulders (no lug hangs past the carcass)', async () => {
    const ev = new ManifoldEvaluator(await loadManifold());
    for (const tread of ['knobby', 'crawler', 'chevron'] as const) for (const [d, w] of [[108, 30], [80, 34], [60, 20]]) {
      const c = presetConfig('buggy');
      c.wheels.tread = tread;
      c.wheels.d = d;
      c.wheels.w = w;
      const { surf, depth } = tireShape(c);
      const zs = Array.from({ length: 61 }, (_, i) => (w * i) / 60);
      // everything within `depth` of the carcass surface, all the way round (+0.3: flat block faces, facets)
      // (the round shoulder is steep at the edge: compare against the highest surface within ±0.6 mm in z)
      const near = (z: number) => Math.max(surf(z), surf(Math.max(0, z - 0.6)), surf(Math.min(w, z + 0.6)));
      const env = revolve(poly([[0, -1], ...zs.map((z) => [near(z) + depth + 0.3, z] as [number, number]), [near(w) + depth + 0.3, w + 1], [0, w + 1]]), 96);
      expect(ev.toMesh(diff(tire(c), env)).volume, `${tread} ${d}×${w}`).toBeLessThan(1);
    }
  });
  it('rims (show face down)', async () => {
    const ev = new ManifoldEvaluator(await loadManifold());
    for (const style of ['spoke5', 'dish', 'mesh', 'beadlock'] as const) for (const hub of ['hex12', 'hex7', 'bearing'] as const) {
      const c = presetConfig('buggy');
      c.wheels.rim = style;
      c.wheels.hub = hub;
      // only the roof of the collar / bearing seat (a bridged circle) may overhang
      expect(overhang(ev, rimPrint(rim(c), c).node), `${style} ${hub}`).toBeLessThan(80);
    }
  });
});

// Printed driveshafts and the U-joints in the knuckles print standing as modelled, no supports.
describe('driveshaft parts print without supports', () => {
  it('yokes, blocks, tube, rod', async () => {
    const ev = new ManifoldEvaluator(await loadManifold());
    const asm = buildAssembly(presetConfig('crawler'));
    const ids = ['uj-yoke', 'uj-block', 'ds-tube-front', 'ds-rod-front', 'ds-tube-rear', 'ds-rod-rear'];
    for (const id of ids) {
      const p = asm.parts.find((x) => x.id === id);
      expect(p, id).toBeDefined();
      expect(overhang(ev, p!.node), id).toBeLessThan(25);
    }
  });
});

// Axle housing halves print split face down, knuckles arm-side down, C-hub plates flat: no supports.
// What remains is flat bridges (cavity roof, the joint chamber roof), not overhangs.
describe('axles and knuckles print without supports', () => {
  it('truck, crawler, buggy', async () => {
    const ev = new ManifoldEvaluator(await loadManifold());
    const limits: Record<string, number> = { 'axle-front-top': 260, 'axle-front-bottom': 260, 'axle-rear-top': 260, 'axle-rear-bottom': 260, 'c-hub-plate': 5, 'knuckle-l': 210 };
    for (const preset of ['truck', 'crawler', 'buggy'] as const) {
      const asm = buildAssembly(presetConfig(preset));
      for (const [id, lim] of Object.entries(limits)) {
        const p = asm.parts.find((x) => x.id === id);
        if (p) expect(overhang(ev, p.node), `${preset} ${id}`).toBeLessThan(lim);
      }
    }
  });
});

// The lying servo's link stands on its flat bar; the side-shaft motor mount lies on its plate, its only roofs
// the two tie grooves (4.4 mm bridges) and the screw bores.
describe('steering link and side-shaft motor mount print without supports', () => {
  it('horn link, mount in its three positions', async () => {
    const ev = new ManifoldEvaluator(await loadManifold());
    expect(overhang(ev, hornLink(70, { t: 4, pin: 2.4, screw: 3.4 }))).toBeLessThan(40);
    const tt = getMotor('tt')!;
    const grooves = 2 * 4.4 * (tt.gearbox!.w + 0.4 + 4);
    for (const turn of ['front', 'up', 'back'] as const) {
      const { node } = sideShaftMount(tt, { axisZ: 24, turn, tol: 0.2, screw: 3 });
      expect(overhang(ev, node), turn).toBeLessThan(grooves + 40);
    }
  });
});

// Wishbone parts: hinge bores and the fork's slot are the only roofs.
describe('double wishbones print without supports', () => {
  it('hub, arms, bulkhead, tower, shock body', async () => {
    const ev = new ManifoldEvaluator(await loadManifold());
    const c = presetConfig('buggy');
    c.suspension.front = 'wishbone';
    c.make.shocks = 'print';
    const parts = buildAssembly(normalizeConfig(c, c)).parts.filter((p) => p.role === 'print' && /^(wish-|shock-)/.test(p.id));
    expect(parts.length).toBe(9);
    for (const p of parts) expect(overhang(ev, p.node), p.id).toBeLessThan(90);
  });
});
