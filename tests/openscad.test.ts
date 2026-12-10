import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { at, box, circle, cyl, cylX, diff, diff2, EMPTY, extrude, inter, mirror, move, move2, plate, poly, polar, rect, rot2, revolve, rotate, scale, sphere, union, union2 } from '../src/cad/csg';
import type { S3 } from '../src/cad/csg';
import { loadManifold, ManifoldEvaluator, QUALITY_EXPORT } from '../src/cad/evalManifold';
import { mul, rotXYZ, translation } from '../src/cad/transform';
import { FINISH_HEX, fmt, ident } from '../src/export/format';
import { emitOpenScad, nodeToScad, shapeToScad } from '../src/export/openscad';
import type { Instance, PartDef } from '../src/assembly/types';

const hasOpenscad = spawnSync('openscad', ['--version']).status === 0;

function part(id: string, node: S3, over: Partial<PartDef> = {}): PartDef {
  return { id, name: id, role: 'print', group: 'chassis', node, finish: 'dark', ...over };
}

// ---------------------------------------------------------------------------
// node -> statement
// ---------------------------------------------------------------------------

describe('nodeToScad', () => {
  it('spells primitives like OpenSCAD', () => {
    expect(nodeToScad(box(10, 20, 30))).toBe('cube([10, 20, 30]);\n');
    expect(nodeToScad(cyl(2, 5))).toBe('cylinder(h=5, r=2);\n');
    expect(nodeToScad(cyl(2, 5, { center: true }))).toBe('translate([0, 0, -2.5]) cylinder(h=5, r=2);\n');
    expect(nodeToScad(cyl(3, 6, { r2: 0, seg: 24 }))).toBe('cylinder(h=6, r1=3, r2=0, $fn=24);\n');
    expect(nodeToScad(sphere(4))).toBe('sphere(r=4);\n');
    expect(nodeToScad(sphere(4, 16))).toBe('sphere(r=4, $fn=16);\n');
    expect(nodeToScad(EMPTY)).toBe('union() {}\n');
  });

  it('spells extrude, revolve and their 2D profiles', () => {
    expect(nodeToScad(extrude(rect(30, 12, 3), 4, { top: 0.8 }))).toBe(
      'linear_extrude(height=4, scale=0.8) offset(r=3) square([24, 6], center=true);\n',
    );
    expect(nodeToScad(extrude(rect(10, 10), 2, { twist: 30, div: 8 }))).toBe(
      'linear_extrude(height=2, twist=-30, slices=8) square([10, 10], center=true);\n',
    );
    expect(nodeToScad(revolve(poly([[4, 0], [9, 0], [9, 6], [4, 6]])))).toBe(
      'rotate_extrude() polygon(points=[[4, 0], [9, 0], [9, 6], [4, 6]]);\n',
    );
    expect(nodeToScad(revolve(circle(5), 48, 180))).toBe('rotate_extrude(angle=180, $fn=48) circle(r=5);\n');
  });

  it('spells 2D nodes', () => {
    expect(shapeToScad(rect(8, 4))).toBe('square([8, 4], center=true);\n');
    expect(shapeToScad(rect(8, 4, 1))).toBe('offset(r=1) square([6, 2], center=true);\n');
    expect(shapeToScad(circle(2.5))).toBe('circle(r=2.5);\n');
    expect(shapeToScad(circle(2.5, 12))).toBe('circle(r=2.5, $fn=12);\n');
    expect(shapeToScad(poly([[0, 0], [4, 0], [4, 3]]))).toBe('polygon(points=[[0, 0], [4, 0], [4, 3]]);\n');
    expect(shapeToScad(move2(circle(1), 3, -2))).toBe('translate([3, -2]) circle(r=1);\n');
    expect(shapeToScad(rot2(poly([[0, 0], [1, 0]]), 45))).toBe('rotate(45) polygon(points=[[0, 0], [1, 0]]);\n');
    expect(shapeToScad(union2(rect(2, 2), circle(1)))).toBe('union() {\n  square([2, 2], center=true);\n  circle(r=1);\n}\n');
    expect(shapeToScad(diff2(circle(2), circle(1)), '  ')).toBe(
      '  difference() {\n    circle(r=2);\n    circle(r=1);\n  }\n',
    );
  });

  it('indents nested n-ary nodes by two spaces per level', () => {
    const tree = diff(union(box(10, 10, 10), cyl(2, 20, { center: true })), move(box(4, 4, 4), 0, 0, 20), extrude(union2(rect(2, 2), diff2(circle(1), circle(0.4))), 2));
    expect(nodeToScad(tree)).toBe(
      'difference() {\n' +
      '  union() {\n' +
      '    cube([10, 10, 10]);\n' +
      '    translate([0, 0, -10]) cylinder(h=20, r=2);\n' +
      '  }\n' +
      '  translate([0, 0, 20]) cube([4, 4, 4]);\n' +
      '  linear_extrude(height=2) union() {\n' +
      '    square([2, 2], center=true);\n' +
      '    difference() {\n' +
      '      circle(r=1);\n' +
      '      circle(r=0.4);\n' +
      '    }\n' +
      '  }\n' +
      '}\n',
    );
    expect(nodeToScad(union(), '  ')).toBe('  union() {}\n');
    expect(nodeToScad(union(box(1, 1, 1), box(2, 2, 2)), '  ')).toBe('  union() {\n    cube([1, 1, 1]);\n    cube([2, 2, 2]);\n  }\n');
  });

  it('spells transforms with the csg conventions', () => {
    expect(nodeToScad(move(box(1, 1, 1), 1, 2, 3))).toBe('translate([1, 2, 3]) cube([1, 1, 1]);\n');
    expect(nodeToScad(rotate(box(1, 1, 1), 90, 0, 0))).toBe('rotate([90, 0, 0]) cube([1, 1, 1]);\n');
    expect(nodeToScad(mirror(box(1, 1, 1), 0, 0, -1))).toBe('mirror([0, 0, -1]) cube([1, 1, 1]);\n');
    expect(nodeToScad(scale(box(1, 1, 1), 2, 1, 1))).toBe('scale([2, 1, 1]) cube([1, 1, 1]);\n');
    expect(nodeToScad(inter(box(1, 1, 1), box(2, 2, 2)))).toContain('intersection() {\n  cube([1, 1, 1]);');
  });

  it('covers the strings the emitter contract asks for', () => {
    const scad = nodeToScad(diff(box(20, 10, 5), cyl(2, 20, { center: true })))
      + nodeToScad(extrude(rect(30, 12, 3), 4, { top: 0.8 }))
      + nodeToScad(revolve(poly([[4, 0], [9, 0], [9, 6], [4, 6]])));
    for (const needle of ['difference()', 'cube([', 'cylinder(', 'linear_extrude(height=', 'rotate_extrude(', 'offset(r=', 'polygon(points=']) {
      expect(scad).toContain(needle);
    }
  });
});

// ---------------------------------------------------------------------------
// file layout
// ---------------------------------------------------------------------------

describe('emitOpenScad', () => {
  const parts: PartDef[] = [
    part('wheel-hub', diff(box(20, 10, 5), cyl(2, 20, { center: true })), { name: 'Wheel hub', finish: 'alu', note: 'print without support' }),
    part('plate', extrude(rect(30, 12, 3), 4, { top: 0.8 }), { finish: 'dark' }),
    part('bearing', cyl(2, 6), { role: 'buy', finish: 'steel', group: 'hardware' }),
  ];
  const instances: Instance[] = [
    { part: 'wheel-hub', m: translation(0, 0, 5) },
    { part: 'plate', m: mul(rotXYZ(90, 0, 0), translation(1, 2, 3)) },
    { part: 'bearing', m: translation(-40, 0, 0) },
    { part: 'ghost', m: translation(0, 0, 0) },
  ];
  const out = emitOpenScad(parts, instances, { title: 'Test Rig', params: { wheelbase: 260, theme: 'alu' } });

  it('writes the header', () => {
    const head = out.slice(0, out.indexOf('// Wheel hub'));
    expect(head).toContain('// Test Rig\n// Generated by RC Chassis Lab\n');
    expect(head).toContain('// wheelbase: 260\n// theme: alu\n');
    expect(head).toContain('$fa = 4; $fs = 0.4;');
    expect(head).toContain('PART = "assembly"; // "assembly" or one of: wheel-hub, plate');
  });

  it('writes one module per part, bought parts included', () => {
    expect(out).toContain(`module ${ident('wheel-hub')}() {\n  difference() {\n    cube([20, 10, 5]);\n    translate([0, 0, -10]) cylinder(h=20, r=2);\n  }\n}`);
    expect(out).toContain('// Wheel hub — print without support');
    expect(out).toContain('module plate() {\n  linear_extrude(height=4, scale=0.8) offset(r=3) square([24, 6], center=true);\n}');
    expect(out).toContain('module bearing() {\n  cylinder(h=6, r=2);\n}');
  });

  it('writes the assembly dispatcher with colours and matrices', () => {
    const body = out.slice(out.indexOf('if (PART == "assembly")'));
    expect(body).toContain(`  color("${FINISH_HEX.alu}") multmatrix([[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 5], [0, 0, 0, 1]]) wheel_hub();`);
    expect(body).toContain(`  color("${FINISH_HEX.dark}") multmatrix(${matRows(mul(rotXYZ(90, 0, 0), translation(1, 2, 3)))}) plate();`);
    expect(body).toContain(`  color("${FINISH_HEX.steel}") multmatrix([[1, 0, 0, -40], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]]) bearing();`);
    expect(body).not.toContain('ghost');
    expect(body).toContain('else if (PART == "wheel-hub") wheel_hub();\nelse if (PART == "plate") plate();\n');
    expect(body).not.toContain('else if (PART == "bearing")');
  });
});

/** Row-major matrix literal as the emitter writes it (column-major in -> rows out). */
function matRows(m: number[]): string {
  const r: number[][] = [];
  for (let i = 0; i < 4; i++) r.push([m[i], m[4 + i], m[8 + i], m[12 + i]]);
  return `[${r.map((row) => `[${row.map(fmt).join(', ')}]`).join(', ')}]`;
}

// ---------------------------------------------------------------------------
// integration: does OpenSCAD build the same solids we do?
// ---------------------------------------------------------------------------

/** Vertex triples of an ASCII STL, facet by facet. */
function parseAsciiStl(text: string): number[][][] {
  const tris: number[][][] = [];
  let facet: number[][] = [];
  for (const line of text.split('\n')) {
    const v = /^\s*vertex\s+(\S+)\s+(\S+)\s+(\S+)/.exec(line);
    if (v) facet.push([Number(v[1]), Number(v[2]), Number(v[3])]);
    else if (/^\s*endfacet/.test(line)) {
      expect(facet.length).toBe(3);
      tris.push(facet);
      facet = [];
    }
  }
  return tris;
}

/** Signed volume of a closed triangle soup: sum of tetra determinants. */
function meshVolume(tris: number[][][]): number {
  let v = 0;
  for (const [a, b, c] of tris) {
    const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2];
    const cx = c[0] - a[0], cy = c[1] - a[1], cz = c[2] - a[2];
    v += (a[0] * (by * cz - bz * cy) - a[1] * (bx * cz - bz * cx) + a[2] * (bx * cy - by * cx)) / 6;
  }
  return v;
}

const SOLIDS: { id: string; node: S3; m: number[] }[] = [
  { id: 'diff', node: diff(box(20, 10, 5), cyl(2, 20, { center: true })), m: translation(0, 0, 5) },
  { id: 'ext', node: extrude(rect(30, 12, 3), 4, { top: 0.8 }), m: translation(1, -2, 0) },
  { id: 'rev', node: move(rotate(revolve(poly([[4, 0], [9, 0], [9, 6], [4, 6]])), 90, 0, 0), -5, 0, 20), m: rotXYZ(0, 0, 30) },
  { id: 'mixed', node: diff(inter(box(14, 14, 14), sphere(8)), mirror(union(cyl(3, 6, { r2: 1, seg: 32 }), move(extrude(diff2(circle(3), circle(1.2)), 4), 0, 0, 6)), 0, 0, -1)), m: translation(0, 0, 0) },
];

it.skipIf(!hasOpenscad)('OpenSCAD renders every part within 2% of the evaluator volume', async () => {
  const evalr = new ManifoldEvaluator(await loadManifold(), QUALITY_EXPORT);
  const dir = await mkdtemp(join(tmpdir(), 'csc-openscad-'));
  try {
    const file = join(dir, 'model.scad');
    await writeFile(file, emitOpenScad(
      SOLIDS.map((s) => part(s.id, s.node)),
      SOLIDS.map((s) => ({ part: s.id, m: s.m })),
      { title: 'volume check' },
    ));

    for (const s of SOLIDS) {
      const stl = join(dir, `${s.id}.stl`);
      const run = spawnSync('openscad', ['--export-format=asciistl', '-o', stl, '-D', `PART="${s.id}"`, file], { encoding: 'utf8' });
      expect(run.status, `${s.id}: ${run.stderr}`).toBe(0);
      // instance transforms are rigid, so volume is transform-independent
      const got = Math.abs(meshVolume(parseAsciiStl(readFileSync(stl, 'utf8'))));
      const want = Math.abs(evalr.toMesh(s.node).volume);
      expect(Math.abs(got - want) / want, `${s.id}: openscad ${got} vs manifold ${want}`).toBeLessThan(0.02);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it.skipIf(!hasOpenscad)('OpenSCAD accepts a file that uses every node type', async () => {
  const whole = union(
    box(6, 6, 6),
    move(scale(sphere(4, 16), 1, 1, 0.5), 10, 0, 0),
    rotate(cyl(3, 6, { r2: 1, seg: 24 }), 45, 0, 90),
    mirror(plate(8, 8, 2, 2), 0, 0, -1),
    extrude(union2(rect(6, 6, 1), move2(rot2(poly([[0, 0], [3, 0], [3, 2]]), 30), 2, 3)), 3, { twist: 25, div: 6, top: 0.6 }),
    extrude(diff2(circle(4, 12), circle(2, 8)), 2),
    revolve(poly([[1, 0], [3, 0], [3, 4], [1, 4]]), 24, 200),
    inter(cyl(5, 4, { center: true }), box(8, 8, 8, true)),
    cylX(1, 9),
    at(box(1, 1, 1), [[-4, -4], [-4, 4]]),
    polar(cyl(0.8, 3), 4),
  );
  const dir = await mkdtemp(join(tmpdir(), 'csc-openscad-all-'));
  try {
    const file = join(dir, 'all.scad');
    await writeFile(file, emitOpenScad(
      [part('whole', whole), part('void', EMPTY, { role: 'buy', finish: 'steel' })],
      [{ part: 'whole', m: rotXYZ(0, 0, 20) }, { part: 'void', m: translation(0, 0, 3) }],
      { title: 'every node type' },
    ));
    // assembly branch (multmatrix + colour) and the part branch both have to parse and render
    for (const args of [['--export-format=asciistl', '-o', join(dir, 'assembly.stl')], ['-o', join(dir, 'whole.stl'), '-D', 'PART="whole"']]) {
      const run = spawnSync('openscad', [...args, file], { encoding: 'utf8' });
      expect(run.stderr, run.stderr).not.toMatch(/ERROR/);
      expect(run.status, `${args.join(' ')}: ${run.stderr}`).toBe(0);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
