/**
 * Plain-JSON CSG tree. Single source of truth for all geometry.
 *
 * Evaluated by `evalManifold.ts` (browser/worker/tests) and emitted as
 * FreeCAD Python / OpenSCAD by `src/export/*`. Keep the node set small: every
 * node type must be supported by every backend.
 *
 * Canonical placements (all backends agree on these):
 *  - box:    corner at origin, extends +X +Y +Z
 *  - cyl:    axis Z, base at z=0, centred on the Z axis
 *  - sphere: centred on origin
 *  - rect:   centred on origin (2D), optional corner radius
 *  - circle: centred on origin (2D)
 *  - ext:    2D shape extruded from z=0 to z=h, optional uniform top scale
 *  - rev:    2D profile (x = radius >= 0, y = height) revolved about Z
 *  - rot:    degrees about the fixed X, then Y, then Z axes
 */

export type V2 = readonly [number, number];
export type V3 = readonly [number, number, number];

export type S2 =
  | { t: 'rect'; w: number; h: number; r?: number }
  | { t: 'circle'; r: number; seg?: number }
  | { t: 'poly'; pts: V2[] }
  | { t: 'u2'; ch: S2[] }
  | { t: 'd2'; ch: S2[] }
  | { t: 'tr2'; v: V2; ch: S2 }
  | { t: 'rot2'; a: number; ch: S2 };

export type S3 =
  | { t: 'box'; s: V3 }
  | { t: 'cyl'; h: number; r: number; r2?: number; seg?: number }
  | { t: 'sphere'; r: number; seg?: number }
  | { t: 'ext'; h: number; s: S2; top?: number; twist?: number; div?: number }
  | { t: 'rev'; s: S2; seg?: number; deg?: number }
  | { t: 'u'; ch: S3[] }
  | { t: 'd'; ch: S3[] }
  | { t: 'i'; ch: S3[] }
  | { t: 'tr'; v: V3; ch: S3 }
  | { t: 'rot'; a: V3; ch: S3 }
  | { t: 'mir'; n: V3; ch: S3 }
  | { t: 'sc'; s: V3; ch: S3 }
  | { t: 'empty' };

export const EMPTY: S3 = { t: 'empty' };

// ---------------------------------------------------------------- 2D builders

export const rect = (w: number, h: number, r = 0): S2 =>
  r > 0 ? { t: 'rect', w, h, r: Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3) } : { t: 'rect', w, h };
export const circle = (r: number, seg?: number): S2 => (seg ? { t: 'circle', r, seg } : { t: 'circle', r });
export const poly = (pts: V2[]): S2 => ({ t: 'poly', pts });
export const union2 = (...ch: S2[]): S2 => (ch.length === 1 ? ch[0] : { t: 'u2', ch });
export const diff2 = (a: S2, ...b: S2[]): S2 => (b.length === 0 ? a : { t: 'd2', ch: [a, ...b] });
export const move2 = (s: S2, x: number, y: number): S2 => (x === 0 && y === 0 ? s : { t: 'tr2', v: [x, y], ch: s });
export const rot2 = (s: S2, a: number): S2 => (a === 0 ? s : { t: 'rot2', a, ch: s });

// ---------------------------------------------------------------- 3D builders

type Center = boolean | 'x' | 'y' | 'z' | 'xy' | 'xz' | 'yz' | 'xyz';

function centerOffset(c: Center | undefined, s: V3): V3 {
  if (!c) return [0, 0, 0];
  const axes = c === true ? 'xyz' : c;
  return [axes.includes('x') ? -s[0] / 2 : 0, axes.includes('y') ? -s[1] / 2 : 0, axes.includes('z') ? -s[2] / 2 : 0];
}

/** Axis-aligned box. `center` picks the axes to centre on (default: corner at origin). */
export function box(x: number, y: number, z: number, center?: Center): S3 {
  const s: V3 = [x, y, z];
  const o = centerOffset(center, s);
  return move({ t: 'box', s }, o[0], o[1], o[2]);
}

/** Cylinder or cone along Z. `center` true centres along Z. */
export function cyl(r: number, h: number, opts: { r2?: number; seg?: number; center?: boolean } = {}): S3 {
  const n: S3 = { t: 'cyl', h, r, ...(opts.r2 !== undefined ? { r2: opts.r2 } : {}), ...(opts.seg ? { seg: opts.seg } : {}) };
  return opts.center ? move(n, 0, 0, -h / 2) : n;
}

export const sphere = (r: number, seg?: number): S3 => (seg ? { t: 'sphere', r, seg } : { t: 'sphere', r });

export function extrude(s: S2, h: number, opts: { top?: number; twist?: number; div?: number; center?: boolean } = {}): S3 {
  const n: S3 = {
    t: 'ext', h, s,
    ...(opts.top !== undefined && opts.top !== 1 ? { top: opts.top } : {}),
    ...(opts.twist ? { twist: opts.twist } : {}),
    ...(opts.div ? { div: opts.div } : {}),
  };
  return opts.center ? move(n, 0, 0, -h / 2) : n;
}

export const revolve = (s: S2, seg?: number, deg?: number): S3 => ({
  t: 'rev', s, ...(seg ? { seg } : {}), ...(deg !== undefined && deg !== 360 ? { deg } : {}),
});

function flat(kind: 'u' | 'd' | 'i', ch: S3[]): S3[] {
  const out: S3[] = [];
  for (const c of ch) {
    if (c.t === 'empty') continue;
    if (kind === 'u' && c.t === 'u') out.push(...c.ch);
    else out.push(c);
  }
  return out;
}

export function union(...ch: S3[]): S3 {
  const f = flat('u', ch);
  if (f.length === 0) return EMPTY;
  return f.length === 1 ? f[0] : { t: 'u', ch: f };
}

/** `a` minus every other argument. */
export function diff(a: S3, ...b: S3[]): S3 {
  if (a.t === 'empty') return EMPTY;
  const cut = b.filter((c) => c.t !== 'empty');
  return cut.length === 0 ? a : { t: 'd', ch: [a, ...cut] };
}

export function inter(...ch: S3[]): S3 {
  const f = ch.filter((c) => c.t !== 'empty');
  if (f.length !== ch.length || f.length === 0) return EMPTY;
  return f.length === 1 ? f[0] : { t: 'i', ch: f };
}

export function move(s: S3, x: number, y = 0, z = 0): S3 {
  if (s.t === 'empty' || (x === 0 && y === 0 && z === 0)) return s;
  if (s.t === 'tr') return move(s.ch, s.v[0] + x, s.v[1] + y, s.v[2] + z);
  return { t: 'tr', v: [x, y, z], ch: s };
}

export function rotate(s: S3, x: number, y = 0, z = 0): S3 {
  if (s.t === 'empty' || (x === 0 && y === 0 && z === 0)) return s;
  return { t: 'rot', a: [x, y, z], ch: s };
}

export function mirror(s: S3, nx: number, ny: number, nz: number): S3 {
  if (s.t === 'empty') return s;
  return { t: 'mir', n: [nx, ny, nz], ch: s };
}

export function scale(s: S3, x: number, y = x, z = x): S3 {
  if (s.t === 'empty' || (x === 1 && y === 1 && z === 1)) return s;
  return { t: 'sc', s: [x, y, z], ch: s };
}

// ---------------------------------------------------------------- helpers

/** Same node placed at several XY(Z) points. */
export function at(s: S3, pts: readonly (readonly number[])[]): S3 {
  return union(...pts.map((p) => move(s, p[0], p[1] ?? 0, p[2] ?? 0)));
}

/** Cylinder along X, centred on the X axis, from x=0 to x=h. */
export function cylX(r: number, h: number, opts: { r2?: number; seg?: number; center?: boolean } = {}): S3 {
  return rotate(cyl(r, h, opts), 0, 90, 0);
}

/** Cylinder along Y, centred on the Y axis, from y=0 to y=h. */
export function cylY(r: number, h: number, opts: { r2?: number; seg?: number; center?: boolean } = {}): S3 {
  return rotate(cyl(r, h, opts), -90, 0, 0);
}

/** Rounded-corner plate: rect(w,h,r) extruded by `t`, centred in XY, base at z=0. */
export function plate(w: number, h: number, t: number, r = 0): S3 {
  return extrude(rect(w, h, r), t);
}

/** Polar array of a node about Z. */
export function polar(s: S3, n: number, startDeg = 0): S3 {
  const out: S3[] = [];
  for (let i = 0; i < n; i++) out.push(rotate(s, 0, 0, startDeg + (360 * i) / n));
  return union(...out);
}

/** Stable short hash of a node tree, used for mesh caching. */
export function hashNode(s: S3): string {
  const str = JSON.stringify(s);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 2246822519);
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36) + str.length.toString(36);
}
