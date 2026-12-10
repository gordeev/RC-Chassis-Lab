import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { meshesTo3mf, type ThreeMfObject } from '../src/export/threemf';
import type { MeshLike } from '../src/export/stl';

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

function open(data: Uint8Array): { names: string[]; text(name: string): string } {
  const files = unzipSync(data);
  return { names: Object.keys(files).sort(), text: (name) => strFromU8(files[name]) };
}

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

const CUBE: ThreeMfObject = { name: 'cube <a&b>', mesh: cubeMesh(), copies: 2, color: '#ff8800' };

describe('3MF writer', () => {
  it('packages the three required parts', () => {
    const pkg = open(meshesTo3mf([CUBE]));
    expect(pkg.names).toEqual(['3D/3dmodel.model', '[Content_Types].xml', '_rels/.rels']);

    const types = pkg.text('[Content_Types].xml');
    expect(types).toContain('Extension="rels"');
    expect(types).toContain('Extension="model"');
    expect(types).toContain('application/vnd.ms-package.3dmanufacturing-3dmodel+xml');

    const rels = pkg.text('_rels/.rels');
    expect(rels).toContain('Target="/3D/3dmodel.model"');
    expect(rels).toContain('Id="rel0"');
    expect(rels).toContain('http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel');
  });

  it('writes objects, meshes, colours and build items', () => {
    const model = open(meshesTo3mf([CUBE])).text('3D/3dmodel.model');
    expect(count(model, '<vertex ')).toBe(8);
    expect(count(model, '<triangle ')).toBe(12);
    expect(count(model, '<item ')).toBe(2);
    expect(model).toContain('unit="millimeter"');
    expect(model).toContain('xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"');
    expect(model).toContain('cube &lt;a&amp;b&gt;');
    expect(model).toContain('displaycolor="#FF8800"');
    expect(model).toContain('pid="1" pindex="0"');
    expect(model).toContain('<object id="1" type="model"');
    expect(model).toContain('<metadata name="Title">');
  });

  it('places the two copies at different positions', () => {
    const model = open(meshesTo3mf([CUBE])).text('3D/3dmodel.model');
    const transforms = [...model.matchAll(/<item objectid="\d+" transform="([^"]+)"/g)].map((m) => m[1]);
    expect(transforms.length).toBe(2);
    expect(transforms[0]).not.toBe(transforms[1]);
    expect(transforms[0].startsWith('1 0 0 0 1 0 0 0 1 ')).toBe(true);
    const tx = transforms.map((t) => t.split(' ').slice(9).map(Number));
    expect(tx[0][2]).toBe(0); // min z sits on the bed
    expect(tx[1][2]).toBe(0);
    expect(tx[1][0] - tx[0][0]).toBeCloseTo(6); // cube width 1 + 5 mm gap
  });

  it('wraps to a new row instead of passing the bed edge', () => {
    const wide = (name: string): ThreeMfObject => ({ name, mesh: scaled(150, 150, 4) });
    const model = open(meshesTo3mf([wide('left'), wide('right')])).text('3D/3dmodel.model');
    const t = [...model.matchAll(/transform="([^"]+)"/g)].map((m) => m[1].split(' ').slice(9).map(Number));
    expect(t.length).toBe(2);
    expect(t[0][0]).toBe(0);
    expect(t[0][1]).toBe(0);
    expect(t[1][0]).toBe(0); // wrapped to the start of the next row
    expect(t[1][1]).toBeCloseTo(155); // 150 depth + 5 gap
  });

  it('keeps several objects and their copy counts', () => {
    const model = open(
      meshesTo3mf(
        [
          { name: 'a', mesh: cubeMesh(), copies: 3 },
          { name: 'b', mesh: scaled(10, 10, 2) },
        ],
        { title: 'Chassis <1> & more', bedX: 400 },
      ),
    ).text('3D/3dmodel.model');
    expect(count(model, '<object ')).toBe(2);
    expect(count(model, '<item ')).toBe(4);
    expect(model).toContain('Chassis &lt;1&gt; &amp; more');
    expect(model).not.toContain('displaycolor'); // no colour requested
    expect(model).toContain('<triangle v1="0" v2="3" v3="2"/>');
  });

  it('prints plain decimal coordinates with up to 4 decimals', () => {
    const model = open(meshesTo3mf([{ name: 'p', mesh: scaled(1 / 3, 1234.56789, 0) }])).text('3D/3dmodel.model');
    expect(model).toContain('x="0.3333"');
    expect(model).toContain('y="1234.5679"');
    const coords = [...model.matchAll(/(?:x|y|z|transform)="([^"]+)"/g)].map((m) => m[1]);
    for (const c of coords) expect(c).not.toMatch(/[eE][+-]?\d/);
  });
});

/** Box from the origin, for predictable bounding boxes. */
function scaled(x: number, y: number, z: number): MeshLike {
  return {
    positions: new Float32Array([
      0, 0, 0, x, 0, 0, x, y, 0, 0, y, 0, //
      0, 0, z, x, 0, z, x, y, z, 0, y, z,
    ]),
    indices: new Uint32Array([
      0, 3, 2, 0, 2, 1, //
      4, 5, 6, 4, 6, 7,
      0, 1, 5, 0, 5, 4, //
      3, 7, 6, 3, 6, 2,
      0, 4, 7, 0, 7, 3, //
      1, 2, 6, 1, 6, 5,
    ]),
  };
}
