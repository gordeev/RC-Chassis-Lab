/** Column-major 4x4 affine matrices (same layout as three.js Matrix4.elements). */
export type Mat4 = number[];

const DEG = Math.PI / 180;

export const identity = (): Mat4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export function mul(a: Mat4, b: Mat4): Mat4 {
  const o = new Array<number>(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
  }
  return o;
}

export const translation = (x: number, y: number, z: number): Mat4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];

export function rotX(deg: number): Mat4 {
  const c = Math.cos(deg * DEG), s = Math.sin(deg * DEG);
  return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
}
export function rotY(deg: number): Mat4 {
  const c = Math.cos(deg * DEG), s = Math.sin(deg * DEG);
  return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
}
export function rotZ(deg: number): Mat4 {
  const c = Math.cos(deg * DEG), s = Math.sin(deg * DEG);
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

/** Rotation about fixed X, then Y, then Z (same convention as the CSG `rot` node). */
export const rotXYZ = (x: number, y: number, z: number): Mat4 => mul(rotZ(z), mul(rotY(y), rotX(x)));

export function scaling(x: number, y: number, z: number): Mat4 {
  return [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];
}

export function apply(m: Mat4, p: readonly number[]): [number, number, number] {
  const x = p[0], y = p[1], z = p[2];
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

/** Fluent builder: operations apply to the object in call order (first call = first applied). */
export class Tf {
  constructor(public m: Mat4 = identity()) {}
  static of(): Tf { return new Tf(); }
  move(x: number, y = 0, z = 0): Tf { return new Tf(mul(translation(x, y, z), this.m)); }
  rot(x: number, y = 0, z = 0): Tf { return new Tf(mul(rotXYZ(x, y, z), this.m)); }
  scale(x: number, y = x, z = x): Tf { return new Tf(mul(scaling(x, y, z), this.m)); }
  /** Apply this transform, then `outer`. */
  then(outer: Tf | Mat4): Tf { return new Tf(mul(outer instanceof Tf ? outer.m : outer, this.m)); }
  point(p: readonly number[]): [number, number, number] { return apply(this.m, p); }
}
