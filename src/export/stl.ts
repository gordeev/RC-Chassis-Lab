/**
 * Binary STL writer (little endian).
 * Pure TypeScript: DataView + TextEncoder only, so it also runs in the geometry worker.
 */

/** Minimal structural mesh view (the geometry-relevant part of MeshData from cad/evalManifold). */
export interface MeshLike {
  /** xyz per vertex, millimetres */
  positions: Float32Array;
  /** 3 vertex indices per triangle, CCW seen from outside */
  indices: Uint32Array;
}

const BYTES_PER_TRI = 50;
const HEADER_BYTES = 80;
const HEADER_PREFIX = 'RC Chassis Lab';
const headerEncoder = new TextEncoder();

/** Triangle count stored as uint32 at offset 80; 0 for data too short to be an STL. */
export function parseStlTriangleCount(data: Uint8Array): number {
  if (data.length < HEADER_BYTES + 4) return 0;
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(HEADER_BYTES, true);
}

/** Header must stay printable ASCII and must not begin with "solid" (ASCII-STL sniffing). */
function writeHeader(out: Uint8Array, name: string): void {
  const safe = name.replace(/[^ -~]+/g, ' ').trim();
  const text = safe ? `${HEADER_PREFIX} ${safe}` : HEADER_PREFIX;
  const bytes = headerEncoder.encode(text.slice(0, HEADER_BYTES));
  out.set(bytes.subarray(0, HEADER_BYTES), 0);
}

/** Mesh -> binary STL: 80-byte header, uint32 triangle count, 50 bytes per triangle. */
export function meshToStl(mesh: MeshLike, name = 'model'): Uint8Array {
  const { positions, indices } = mesh;
  const triCount = Math.floor(indices.length / 3);
  const out = new Uint8Array(HEADER_BYTES + 4 + triCount * BYTES_PER_TRI);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  writeHeader(out, name);
  view.setUint32(HEADER_BYTES, triCount, true);

  for (let t = 0; t < triCount; t++) {
    const base = t * 3;
    const ia = indices[base] * 3;
    const ib = indices[base + 1] * 3;
    const ic = indices[base + 2] * 3;
    const ax = positions[ia], ay = positions[ia + 1], az = positions[ia + 2];
    const ux = positions[ib] - ax, uy = positions[ib + 1] - ay, uz = positions[ib + 2] - az;
    const vx = positions[ic] - ax, vy = positions[ic + 1] - ay, vz = positions[ic + 2] - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (Number.isFinite(len) && len > 0) {
      nx /= len;
      ny /= len;
      nz /= len;
    } else {
      nx = ny = nz = 0; // degenerate triangle
    }
    const o = HEADER_BYTES + 4 + t * BYTES_PER_TRI;
    view.setFloat32(o, nx, true);
    view.setFloat32(o + 4, ny, true);
    view.setFloat32(o + 8, nz, true);
    view.setFloat32(o + 12, ax, true);
    view.setFloat32(o + 16, ay, true);
    view.setFloat32(o + 20, az, true);
    view.setFloat32(o + 24, positions[ib], true);
    view.setFloat32(o + 28, positions[ib + 1], true);
    view.setFloat32(o + 32, positions[ib + 2], true);
    view.setFloat32(o + 36, positions[ic], true);
    view.setFloat32(o + 40, positions[ic + 1], true);
    view.setFloat32(o + 44, positions[ic + 2], true);
    view.setUint16(o + 48, 0, true); // attribute byte count, unused
  }
  return out;
}
