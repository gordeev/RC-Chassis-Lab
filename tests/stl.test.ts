import { describe, expect, it } from 'vitest';
import { meshToStl, parseStlTriangleCount, type MeshLike } from '../src/export/stl';

/** Unit cube at the origin: 8 vertices, 12 triangles, CCW seen from outside. */
function cubeMesh(): MeshLike {
  const positions = new Float32Array([
    0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, // z = 0
    0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, // z = 1
  ]);
  const indices = new Uint32Array([
    0, 3, 2, 0, 2, 1, // bottom -Z
    4, 5, 6, 4, 6, 7, // top +Z
    0, 1, 5, 0, 5, 4, // front -Y
    3, 7, 6, 3, 6, 2, // back +Y
    0, 4, 7, 0, 7, 3, // left -X
    1, 2, 6, 1, 6, 5, // right +X
  ]);
  return { positions, indices };
}

function triangleAt(data: Uint8Array, t: number): { normal: number[]; verts: number[][] } {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const o = 84 + t * 50;
  const f = (k: number) => view.getFloat32(o + k * 4, true);
  return {
    normal: [f(0), f(1), f(2)],
    verts: [
      [f(3), f(4), f(5)],
      [f(6), f(7), f(8)],
      [f(9), f(10), f(11)],
    ],
  };
}

describe('binary STL writer', () => {
  it('unit cube: size, triangle count, header, unit normal', () => {
    const stl = meshToStl(cubeMesh(), 'cube');
    expect(stl.length).toBe(84 + 50 * 12);
    expect(parseStlTriangleCount(stl)).toBe(12);

    const header = new TextDecoder().decode(stl.subarray(0, 80));
    expect(header.startsWith('solid')).toBe(false);
    expect(header).toContain('RC Chassis Lab');
    expect(header).toContain('cube');

    const n = triangleAt(stl, 0).normal;
    const len = Math.hypot(n[0], n[1], n[2]);
    expect(len).toBeCloseTo(1, 6);
    expect(n[2]).toBeCloseTo(-1, 6); // bottom face first, outward -Z
  });

  it('triangle bytes hold the mesh vertices and a zero attribute count', () => {
    const stl = meshToStl(cubeMesh());
    const tri = triangleAt(stl, 0);
    expect(tri.verts[0]).toEqual([0, 0, 0]);
    expect(tri.verts[1]).toEqual([0, 1, 0]);
    expect(tri.verts[2]).toEqual([1, 1, 0]);
    expect(new DataView(stl.buffer).getUint16(84 + 12 * 50 - 2, true)).toBe(0);
  });

  it('degenerate triangle gets a zero normal', () => {
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0]);
    const stl = meshToStl({ positions, indices: new Uint32Array([0, 1, 2]) });
    expect(triangleAt(stl, 0).normal).toEqual([0, 0, 0]);
    expect(parseStlTriangleCount(stl)).toBe(1);
  });

  it('header stays printable ASCII and within 80 bytes', () => {
    const stl = meshToStl(cubeMesh(), 'a<b>&\t"tab"\n€'.repeat(20));
    const header = stl.subarray(0, 80);
    expect(header.length).toBe(80);
    for (const b of header) expect(b >= 32 && b <= 126).toBe(true);
    expect(new TextDecoder().decode(header).startsWith('solid')).toBe(false);
  });

  it('empty mesh is a valid zero-triangle file', () => {
    const stl = meshToStl({ positions: new Float32Array(0), indices: new Uint32Array(0) });
    expect(stl.length).toBe(84);
    expect(parseStlTriangleCount(stl)).toBe(0);
    expect(parseStlTriangleCount(new Uint8Array(10))).toBe(0);
  });
});
