import { hashNode, type S2, type S3 } from './csg';
import { roundedRectPoints } from './profiles';

/** Minimal surface of the manifold-3d module that we use. */
type Wasm = Awaited<ReturnType<typeof import('manifold-3d').default>>;
type Manifold = InstanceType<Wasm['Manifold']>;
type CrossSection = InstanceType<Wasm['CrossSection']>;

export interface MeshData {
  /** xyz per vertex */
  positions: Float32Array;
  /** 3 indices per triangle, CCW from outside */
  indices: Uint32Array;
  volume: number; // mm^3
  area: number; // mm^2
  min: [number, number, number];
  max: [number, number, number];
  tris: number;
}

export interface EvalQuality {
  /** target max chord length in mm for circles */
  edge: number;
  minSeg: number;
  maxSeg: number;
}

export const QUALITY_PREVIEW: EvalQuality = { edge: 1.2, minSeg: 12, maxSeg: 72 };
export const QUALITY_EXPORT: EvalQuality = { edge: 0.35, minSeg: 24, maxSeg: 180 };

export function segmentsFor(r: number, q: EvalQuality, explicit?: number): number {
  if (explicit && explicit >= 3) return explicit;
  const n = Math.ceil((2 * Math.PI * Math.max(r, 0.01)) / q.edge);
  return Math.max(q.minSeg, Math.min(q.maxSeg, Math.ceil(n / 4) * 4));
}

/**
 * Evaluates CSG trees with manifold. Every intermediate object is freed; the
 * caller owns only the returned MeshData (plain typed arrays).
 */
export class ManifoldEvaluator {
  private live: { delete(): void }[] = [];

  constructor(private readonly wasm: Wasm, private readonly q: EvalQuality = QUALITY_PREVIEW) {}

  private keep<T extends { delete(): void }>(o: T): T {
    this.live.push(o);
    return o;
  }

  private freeAll(): void {
    for (const o of this.live) {
      try { o.delete(); } catch { /* already freed */ }
    }
    this.live = [];
  }

  toMesh(node: S3): MeshData {
    try {
      const m = this.s3(node);
      return toMeshData(m);
    } finally {
      this.freeAll();
    }
  }

  /** Solids kept alive between calls for repeated queries (clash checks). */
  private solids = new Map<string, Manifold>();

  private solid(node: S3): Manifold {
    const h = hashNode(node);
    let m = this.solids.get(h);
    if (m) {
      this.solids.delete(h);
      this.solids.set(h, m);
      return m;
    }
    try {
      const r = this.s3(node);
      r.numTri(); // evaluate before the operands are freed
      this.live = this.live.filter((o) => o !== r);
      m = r;
    } finally {
      this.freeAll();
    }
    this.solids.set(h, m);
    while (this.solids.size > 400) {
      const k = this.solids.keys().next().value as string;
      this.solids.get(k)?.delete();
      this.solids.delete(k);
    }
    return m;
  }

  /**
   * Volume shared by two placed solids (column-major 4x4 placements) and the
   * shared region as a mesh in the placement frame (null when nothing is shared).
   */
  intersection(a: S3, ma: readonly number[], b: S3, mb: readonly number[], withMesh = true): { volume: number; mesh: MeshData | null } {
    type M4 = Parameters<Manifold['transform']>[0];
    const A = this.solid(a).transform([...ma] as M4);
    const B = this.solid(b).transform([...mb] as M4);
    const I = A.intersect(B);
    try {
      const v = I.isEmpty() ? 0 : I.volume();
      return { volume: v, mesh: withMesh && v > 0 ? toMeshData(I) : null };
    } finally {
      A.delete();
      B.delete();
      I.delete();
    }
  }

  /** Frees the kept solids. */
  dispose(): void {
    for (const m of this.solids.values()) m.delete();
    this.solids.clear();
  }

  private cs(s: S2): CrossSection {
    const { CrossSection } = this.wasm;
    switch (s.t) {
      case 'rect': {
        const pts = roundedRectPoints(s.w, s.h, s.r ?? 0, (r) => segmentsFor(r, this.q));
        return this.keep(new CrossSection([pts.map((p) => [p[0], p[1]])]));
      }
      case 'circle':
        return this.keep(CrossSection.circle(s.r, segmentsFor(s.r, this.q, s.seg)));
      case 'poly': {
        // manifold fills only counter-clockwise contours (FreeCAD and OpenSCAD fill either way)
        const pts = s.pts.map((p): [number, number] => [p[0], p[1]]);
        let a2 = 0;
        for (let i = 0; i < pts.length; i++) {
          const [x0, y0] = pts[i];
          const [x1, y1] = pts[(i + 1) % pts.length];
          a2 += x0 * y1 - x1 * y0;
        }
        return this.keep(new CrossSection([a2 < 0 ? pts.reverse() : pts]));
      }
      case 'u2':
        return this.keep(CrossSection.union(s.ch.map((c) => this.cs(c))));
      case 'd2':
        return this.keep(CrossSection.difference(s.ch.map((c) => this.cs(c))));
      case 'tr2':
        return this.keep(this.cs(s.ch).translate([s.v[0], s.v[1]]));
      case 'rot2':
        return this.keep(this.cs(s.ch).rotate(s.a));
    }
  }

  private maxRadius2(s: S2): number {
    switch (s.t) {
      case 'circle': return s.r;
      case 'rect': return Math.hypot(s.w, s.h) / 2;
      case 'poly': return s.pts.reduce((m, p) => Math.max(m, Math.hypot(p[0], p[1])), 0);
      case 'u2': case 'd2': return s.ch.reduce((m, c) => Math.max(m, this.maxRadius2(c)), 0);
      case 'tr2': return this.maxRadius2(s.ch) + Math.hypot(s.v[0], s.v[1]);
      case 'rot2': return this.maxRadius2(s.ch);
    }
  }

  private s3(s: S3): Manifold {
    const { Manifold } = this.wasm;
    switch (s.t) {
      case 'empty':
        return this.keep(Manifold.union([]));
      case 'box':
        if (!(s.s[0] > 0 && s.s[1] > 0 && s.s[2] > 0)) return this.s3({ t: 'empty' });
        return this.keep(Manifold.cube([s.s[0], s.s[1], s.s[2]], false));
      case 'cyl': {
        const rMax = Math.max(s.r, s.r2 ?? s.r);
        if (!(s.h > 0 && rMax > 0 && s.r >= 0 && (s.r2 ?? s.r) >= 0)) return this.s3({ t: 'empty' });
        return this.keep(Manifold.cylinder(s.h, s.r, s.r2 ?? s.r, segmentsFor(rMax, this.q, s.seg), false));
      }
      case 'sphere':
        if (!(s.r > 0)) return this.s3({ t: 'empty' });
        return this.keep(Manifold.sphere(s.r, segmentsFor(s.r, this.q, s.seg)));
      case 'ext': {
        if (isVoid(s)) return this.s3({ t: 'empty' });
        const cs = this.cs(s.s);
        return this.keep(Manifold.extrude(cs, s.h, s.div ?? (s.twist ? Math.max(8, Math.ceil(Math.abs(s.twist) / 10)) : 0), s.twist ?? 0, s.top ?? 1, false));
      }
      case 'rev': {
        const cs = this.cs(s.s);
        return this.keep(Manifold.revolve(cs, segmentsFor(this.maxRadius2(s.s), this.q, s.seg), s.deg ?? 360));
      }
      case 'u':
        return this.keep(Manifold.union(s.ch.filter((c) => !isVoid(c)).map((c) => this.s3(c))));
      case 'd': {
        if (isVoid(s.ch[0])) return this.s3({ t: 'empty' });
        const [a, ...rest] = s.ch.filter((c) => !isVoid(c)).map((c) => this.s3(c));
        if (rest.length === 0) return a;
        const cut = rest.length === 1 ? rest[0] : this.keep(Manifold.union(rest));
        return this.keep(a.subtract(cut));
      }
      case 'i':
        if (s.ch.some(isVoid)) return this.s3({ t: 'empty' });
        return this.keep(Manifold.intersection(s.ch.map((c) => this.s3(c))));
      case 'tr':
        return this.keep(this.s3(s.ch).translate([s.v[0], s.v[1], s.v[2]]));
      case 'rot':
        return this.keep(this.s3(s.ch).rotate([s.a[0], s.a[1], s.a[2]]));
      case 'mir':
        return this.keep(this.s3(s.ch).mirror([s.n[0], s.n[1], s.n[2]]));
      case 'sc':
        return this.keep(this.s3(s.ch).scale([s.s[0], s.s[1], s.s[2]]));
    }
  }
}

/**
 * Nothing by its numbers alone (a size of zero or less). The kernel dies for good, not just for this shape, on some
 * unions and cuts with such operands: they are left out before it sees them.
 */
function isVoid(s: S3): boolean {
  switch (s.t) {
    case 'empty': return true;
    case 'box': return !(s.s[0] > 0 && s.s[1] > 0 && s.s[2] > 0);
    case 'cyl': return !(s.h > 0 && s.r >= 0 && (s.r2 ?? s.r) >= 0 && Math.max(s.r, s.r2 ?? s.r) > 0);
    case 'sphere': return !(s.r > 0);
    case 'ext': return !(s.h > 0);
    case 'rev': return false;
    case 'u': return s.ch.every(isVoid);
    case 'd': return isVoid(s.ch[0]);
    case 'i': return s.ch.some(isVoid);
    default: return isVoid(s.ch);
  }
}

function toMeshData(m: Manifold): MeshData {
  const mesh = m.getMesh();
  const np = mesh.numProp;
  const nv = mesh.vertProperties.length / np;
  const positions = new Float32Array(nv * 3);
  for (let i = 0; i < nv; i++) {
    positions[i * 3] = mesh.vertProperties[i * np];
    positions[i * 3 + 1] = mesh.vertProperties[i * np + 1];
    positions[i * 3 + 2] = mesh.vertProperties[i * np + 2];
  }
  const bb = m.boundingBox();
  const empty = m.isEmpty();
  return {
    positions,
    indices: new Uint32Array(mesh.triVerts),
    volume: empty ? 0 : m.volume(),
    area: empty ? 0 : m.surfaceArea(),
    min: empty ? [0, 0, 0] : [bb.min[0], bb.min[1], bb.min[2]],
    max: empty ? [0, 0, 0] : [bb.max[0], bb.max[1], bb.max[2]],
    tris: mesh.triVerts.length / 3,
  };
}

let wasmPromise: Promise<Wasm> | null = null;

/** Loads manifold once. `locate` returns the URL/path of manifold.wasm (browser) */
export function loadManifold(locate?: () => string): Promise<Wasm> {
  if (!wasmPromise) {
    wasmPromise = (async () => {
      const mod = await import('manifold-3d');
      const w = await mod.default(locate ? { locateFile: locate } : undefined);
      w.setup();
      return w;
    })();
  }
  return wasmPromise;
}
