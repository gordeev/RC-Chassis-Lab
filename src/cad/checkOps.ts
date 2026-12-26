import type { Assembly } from '../assembly/types';
import type { CheckOps } from '../assembly/check';
import type { ManifoldEvaluator, MeshData } from './evalManifold';

/** Backs the assembly checks with an evaluator and the already evaluated part meshes. */
export function makeCheckOps(ev: ManifoldEvaluator, asm: Assembly, meshes: Map<string, MeshData>): CheckOps {
  const nodes = new Map(asm.parts.map((p) => [p.id, p.node]));
  return {
    shape(id) {
      const m = meshes.get(id);
      if (!m || !m.tris) return undefined;
      return { min: m.min, max: m.max, volume: m.volume, positions: m.positions, indices: m.indices };
    },
    intersect(a, ma, b, mb, withMesh) {
      const r = ev.intersection(nodes.get(a)!, ma, nodes.get(b)!, mb, withMesh);
      return { volume: r.volume, mesh: r.mesh ? { positions: r.mesh.positions, indices: r.mesh.indices } : null };
    },
    probe(node, m, b, mb) {
      return ev.intersection(node, m, nodes.get(b)!, mb, false).volume;
    },
    overlap(a, ma, b, mb) {
      return ev.intersection(a, ma, b, mb, false).volume;
    },
  };
}
