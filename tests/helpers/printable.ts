import type { S3 } from '../../src/cad/csg';
import type { ManifoldEvaluator } from '../../src/cad/evalManifold';

/** Area (mm²) of faces that overhang more than 45° and are not on the bed. */
export function overhang(ev: ManifoldEvaluator, node: S3): number {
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

/** Separate bodies of a node's mesh: 1 for a part in one piece. */
export function shells(ev: ManifoldEvaluator, node: S3): number {
  const { positions: p, indices } = ev.toMesh(node);
  const n = indices ? indices.length : p.length / 3;
  const parent = new Map<string, string>();
  const root = (k: string): string => {
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(k, r);
    return r;
  };
  const key = (i: number) => {
    const v = 3 * (indices ? indices[i] : i);
    const k = [p[v], p[v + 1], p[v + 2]].map((x) => x.toFixed(3)).join();
    if (!parent.has(k)) parent.set(k, k);
    return k;
  };
  for (let i = 0; i < n; i += 3) {
    const a = root(key(i));
    for (const q of [i + 1, i + 2]) parent.set(root(key(q)), a);
  }
  return new Set([...parent.keys()].map(root)).size;
}
