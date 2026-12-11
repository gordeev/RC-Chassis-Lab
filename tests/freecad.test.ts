import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { box, circle, cyl, diff, diff2, EMPTY, extrude, inter, mirror, move, move2, poly, rect, rot2, revolve, rotate, scale, sphere, union, union2 } from '../src/cad/csg';
import type { S3 } from '../src/cad/csg';
import { loadManifold, ManifoldEvaluator, QUALITY_EXPORT } from '../src/cad/evalManifold';
import { mul, rotXYZ, translation } from '../src/cad/transform';
import { FINISH_HEX, fmt } from '../src/export/format';
import { emitFreecadMacro, nodeToPython, shapeToPython } from '../src/export/freecad';
import type { Instance, PartDef } from '../src/assembly/types';

/** FreeCAD console binary: app bundle first, then PATH. */
function findFreecad(): string | null {
  const app = '/Applications/FreeCAD.app/Contents/Resources/bin/freecadcmd';
  if (existsSync(app)) return app;
  return spawnSync('freecadcmd', ['--version']).error ? null : 'freecadcmd';
}
const FC = findFreecad();

function part(id: string, node: S3, over: Partial<PartDef> = {}): PartDef {
  return { id, name: id, role: 'print', group: 'chassis', node, finish: 'dark', ...over };
}

/** Tree depth, used to prove the "60 levels deep" case really is that deep. */
function depth(node: S3): number {
  switch (node.t) {
    case 'u': case 'd': case 'i':
      return 1 + Math.max(0, ...node.ch.map(depth));
    case 'tr': case 'rot': case 'mir': case 'sc':
      return 1 + depth(node.ch);
    default:
      return 1;
  }
}

/** `FINISH_HEX` spelled the way the macro writes the colour tuple. */
function rgb(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `(${fmt(((n >> 16) & 255) / 255)}, ${fmt(((n >> 8) & 255) / 255)}, ${fmt((n & 255) / 255)})`;
}

/** Row-major `App.Matrix` argument list (column-major array in). */
function matrixArgs(m: number[]): string {
  const rows: number[][] = [];
  for (let r = 0; r < 4; r++) rows.push([m[r], m[4 + r], m[8 + r], m[12 + r]]);
  return rows.map((row) => row.map(fmt).join(', ')).join(', ');
}

// ---------------------------------------------------------------------------
// node -> statements
// ---------------------------------------------------------------------------

describe('nodeToPython', () => {
  it('spells primitives as one flat assignment', () => {
    expect(nodeToPython(box(10, 20, 30), 's')).toEqual({ code: ['s1 = box(10, 20, 30)'], result: 's1' });
    expect(nodeToPython(cyl(2, 5), 's')).toEqual({ code: ['s1 = cyl(5, 2)'], result: 's1' });
    expect(nodeToPython(cyl(3, 6, { r2: 1, seg: 24 }), 's')).toEqual({ code: ['s1 = cyl(6, 3, 1)'], result: 's1' });
    expect(nodeToPython(sphere(4), 's')).toEqual({ code: ['s1 = sphere(4)'], result: 's1' });
    expect(nodeToPython(EMPTY, 's')).toEqual({ code: [], result: 'None' });
  });

  it('numbers go through fmt', () => {
    expect(nodeToPython(box(10.123456, 2, 3), 's').code).toEqual(['s1 = box(10.1235, 2, 3)']);
    expect(nodeToPython(box(0.00001, 0, 3), 's').code).toEqual(['s1 = box(0, 0, 3)']);
  });

  it('spells booleans and transforms with temporaries, never nesting', () => {
    expect(nodeToPython(diff(box(20, 10, 5), cyl(2, 20, { center: true })), 's')).toEqual({
      code: ['s1 = box(20, 10, 5)', 's2 = cyl(20, 2)', 's3 = tr(s2, 0, 0, -10)', 's4 = d(s1, s3)'],
      result: 's4',
    });
    expect(nodeToPython(inter(box(1, 1, 1), sphere(4)), 's').code).toEqual(['s1 = box(1, 1, 1)', 's2 = sphere(4)', 's3 = i(s1, s2)']);
    expect(nodeToPython(scale(mirror(rotate(move(inter(box(2, 2, 2), box(3, 3, 3)), 1, 2, 3), 90, 0, 0), 0, 0, -1), 2, 1, 1), 's')).toEqual({
      code: [
        's1 = box(2, 2, 2)',
        's2 = box(3, 3, 3)',
        's3 = i(s1, s2)',
        's4 = tr(s3, 1, 2, 3)',
        's5 = rot(s4, 90, 0, 0)',
        's6 = sc(s5, 2, 1, 1)',
        's7 = mir(s6, 0, 0, -1)',
      ],
      result: 's7',
    });
  });

  it('a non-uniform scale goes under booleans and moves onto the leaves (OCC makes a scaled fuse invalid)', () => {
    expect(nodeToPython(scale(union(sphere(5), move(cyl(2, 4), 0, 0, 3), box(1, 2, 3)), 0.5, 0.8, 1), 's').code).toEqual([
      's1 = sphere(5)',
      's2 = sc(s1, 0.5, 0.8, 1)',
      's3 = cyl(4, 2)',
      's4 = sc(s3, 0.5, 0.8, 1)',
      's5 = tr(s4, 0, 0, 3)',
      's6 = box(0.5, 1.6, 3)',
      's7 = u(s2, s5, s6)',
    ]);
    // a uniform scale stays one transform
    expect(nodeToPython(scale(union(sphere(5), box(1, 1, 1)), 2), 's').code.at(-1)).toBe('s4 = sc(s3, 2, 2, 2)');
  });

  it('hands empty children to the helpers as None', () => {
    expect(nodeToPython({ t: 'd', ch: [EMPTY, box(1, 1, 1)] }, 's').code).toEqual(['s1 = box(1, 1, 1)', 's2 = d(None, s1)']);
    expect(nodeToPython(union(box(1, 1, 1), EMPTY), 's').code).toEqual(['s1 = box(1, 1, 1)']);
  });

  it('spells extrude, revolve and their 2D profiles', () => {
    expect(nodeToPython(extrude(rect(30, 12, 3), 4, { top: 0.8 }), 's')).toEqual({
      code: ['s1 = rect2(30, 12, 3)', 's2 = ext(s1, 4, 0.8)'],
      result: 's2',
    });
    // twist / div have no B-rep spelling: plain extrude
    expect(nodeToPython(extrude(circle(5), 2, { twist: 30, div: 8 }), 's').code).toEqual(['s1 = circle2(5)', 's2 = ext(s1, 2)']);
    expect(nodeToPython(revolve(poly([[4, 0], [9, 0], [9, 6], [4, 6]]), 24, 180), 's')).toEqual({
      code: ['s1 = poly2([(4, 0), (9, 0), (9, 6), (4, 6)])', 's2 = rev(s1, 180)'],
      result: 's2',
    });
    expect(nodeToPython(revolve(circle(3)), 's').code).toEqual(['s1 = circle2(3)', 's2 = rev(s1)']);
  });

  it('spells 2D nodes', () => {
    expect(shapeToPython(rect(8, 4), 'p')).toEqual({ code: ['p1 = rect2(8, 4)'], result: 'p1' });
    expect(shapeToPython(circle(2.5), 'p')).toEqual({ code: ['p1 = circle2(2.5)'], result: 'p1' });
    expect(shapeToPython(poly([[0, 0], [4, 0], [4, 3]]), 'p').code).toEqual(['p1 = poly2([(0, 0), (4, 0), (4, 3)])']);
    expect(shapeToPython(diff2(circle(10), move2(rect(4, 4), 2, 0)), 'p')).toEqual({
      code: ['p1 = circle2(10)', 'p2 = rect2(4, 4)', 'p3 = tr2(p2, 2, 0)', 'p4 = d2(p1, p3)'],
      result: 'p4',
    });
    expect(shapeToPython(union2(rect(2, 2), rot2(poly([[0, 0], [1, 0]]), 45)), 'p').code).toEqual([
      'p1 = rect2(2, 2)',
      'p2 = poly2([(0, 0), (1, 0)])',
      'p3 = rot2(p2, 45)',
      'p4 = u2(p1, p3)',
    ]);
  });

  it('uses a unique temporary per node', () => {
    let deep: S3 = box(2, 2, 2);
    for (let i = 0; i < 30; i++) deep = union(move(deep, 3, 0, 0), box(1, 1, 1));
    expect(depth(deep)).toBeGreaterThanOrEqual(60);
    const { code, result } = nodeToPython(deep, 's');
    expect(code).toHaveLength(91);
    expect(new Set(code.map((l) => l.split(' = ')[0])).size).toBe(code.length);
    expect(result).toBe('s91');
    for (const line of code) expect(line.length).toBeLessThan(2000);
  });
});

// ---------------------------------------------------------------------------
// whole macro
// ---------------------------------------------------------------------------

describe('emitFreecadMacro', () => {
  const parts: PartDef[] = [
    part('wheel-hub', diff(box(20, 10, 5, 'xy'), cyl(2, 20, { center: true })), { name: 'Ступица', finish: 'alu', note: 'print without support' }),
    part('plate', extrude(rect(30, 12, 3), 4, { top: 0.8 }), { name: 'Пластина "top"', finish: 'dark' }),
    part('bearing', cyl(2, 6), { role: 'buy', finish: 'steel', group: 'hardware' }),
    part('void', EMPTY, { role: 'buy', finish: 'rubber', group: 'hardware' }),
  ];
  const instances: Instance[] = [
    { part: 'wheel-hub', m: translation(0, 0, 5) },
    { part: 'plate', m: mul(rotXYZ(90, 0, 0), translation(1, 2, 3)) },
    { part: 'ghost', m: translation(0, 0, 0) },
  ];
  const out = emitFreecadMacro(parts, instances, { title: 'Test Rig', params: { wheelbase: 260, theme: 'alu' } });

  it('writes the header and the prelude', () => {
    const head = out.slice(0, out.indexOf('def make_wheel_hub'));
    expect(head).toContain('# Test Rig\n# Generated by RC Chassis Lab\n');
    expect(head).toContain('# wheelbase: 260\n# theme: alu\n');
    expect(head).toContain('import math\nimport FreeCAD as App\nimport Part\n\nV = App.Vector\n');
    for (const helper of ['def _bake(', 'def rect2(', 'def circle2(', 'def poly2(', 'def ext(', 'def rev(', 'def box(', 'def cyl(', 'def sphere(', 'def u(', 'def d(', 'def i(', 'def tr(', 'def rot(', 'def mir(', 'def sc(', 'def u2(', 'def d2(', 'def tr2(', 'def rot2(']) {
      expect(head).toContain(helper);
    }
  });

  it('writes one def per part returning the shape', () => {
    expect(out).toContain(
      'def make_wheel_hub():\n' +
      '    s1 = box(20, 10, 5)\n' +
      '    s2 = tr(s1, -10, -5, 0)\n' +
      '    s3 = cyl(20, 2)\n' +
      '    s4 = tr(s3, 0, 0, -10)\n' +
      '    s5 = d(s2, s4)\n' +
      '    return s5',
    );
    expect(out).toContain('def make_plate():\n    s1 = rect2(30, 12, 3)\n    s2 = ext(s1, 4, 0.8)\n    return s2');
    expect(out).toContain('def make_void():\n    return None');
    expect(out).toContain('# Ступица — print without support');
  });

  it('writes the document section: groups, features, layout and colours', () => {
    expect(out).toContain('doc = App.newDocument("test_rig")');
    expect(out).toContain('grp_print = doc.addObject("App::DocumentObjectGroup", "Print_parts")');
    expect(out).toContain('grp_buy = doc.addObject("App::DocumentObjectGroup", "Purchased")');
    expect(out).toContain('grp_asm = doc.addObject("App::DocumentObjectGroup", "Assembly")');

    // zero-size primitives are empty (manifold) instead of degenerate OCC solids
    expect(out).toContain('    if min(x, y, z) <= 1e-9:\n        return None\n    return Part.makeBox(x, y, z)');
    expect(out).toContain('    if h <= 1e-9 or max(r, r2 or 0) <= 1e-9:\n        return None');
    // a part's own Placement (a top-level tr/rot) goes into its geometry: App::Link would drop it
    expect(out).toContain('shape = _bake(make_wheel_hub())');
    expect(out).toContain('    s.transformShape(m, True)');
    const hub = out.slice(out.indexOf('shape = _bake(make_wheel_hub())'), out.indexOf('shape = _bake(make_plate())'));
    expect(hub).toContain('    o = doc.addObject("Part::Feature", "wheel_hub")');
    expect(hub).toContain('    o.Label = "Ступица"');
    expect(hub).toContain('    o.Shape = shape');
    expect(hub).toContain('    grp_print.addObject(o)');
    expect(hub).toContain('    o.Placement.Base = App.Vector(x_print - shape.BoundBox.XMin, 0, 0)');
    expect(hub).toContain('    x_print = x_print + shape.BoundBox.XLength + 10');
    expect(hub).toContain(`        o.ViewObject.ShapeColor = ${rgb(FINISH_HEX.alu)}`);

    const bearing = out.slice(out.indexOf('shape = _bake(make_bearing())'), out.indexOf('shape = _bake(make_void())'));
    expect(bearing).toContain('    grp_buy.addObject(o)');
    expect(bearing).toContain('    o.Placement.Base = App.Vector(x_buy - shape.BoundBox.XMin, -200, 0)');
    expect(bearing).toContain(`        o.ViewObject.ShapeColor = ${rgb(FINISH_HEX.steel)}`);
  });

  it('escapes labels and keeps an empty part out of the document', () => {
    expect(out).toContain('    o.Label = "Пластина \\"top\\"');
    expect(out).toContain('shape = _bake(make_void())\nif shape is not None:\n    o = doc.addObject("Part::Feature", "void")');
    // every line of the section sits inside the guard, so make_void() returning None adds no object
    const voidSection = out.slice(out.indexOf('shape = _bake(make_void())'), out.indexOf('l = doc.addObject("App::Link", "asm_1")'));
    for (const line of voidSection.split('\n').slice(1)) {
      if (line === '') continue;
      expect(line === 'if shape is not None:' || line.startsWith('    '), line).toBe(true);
    }
  });

  it('writes one link per instance with the instance matrix', () => {
    expect(out).toContain(
      'l = doc.addObject("App::Link", "asm_1")\n' +
      'l.LinkedObject = doc.getObject("wheel_hub")\n' +
      `l.Placement = App.Placement(App.Matrix(${matrixArgs(translation(0, 0, 5))}))\n` +
      'grp_asm.addObject(l)',
    );
    expect(out).toContain(`l.Placement = App.Placement(App.Matrix(${matrixArgs(mul(rotXYZ(90, 0, 0), translation(1, 2, 3)))}))`);
    expect(out).not.toContain('ghost');
    expect(out.endsWith('doc.recompute()\nif App.GuiUp:\n    import FreeCADGui\n    FreeCADGui.SendMsgToActiveView("ViewFit")\n')).toBe(true);
  });

  it('keeps every line short for a 60-level tree', () => {
    let deep: S3 = box(2, 2, 2);
    for (let i = 0; i < 30; i++) deep = union(move(deep, 3, 0, 0), box(1, 1, 1));
    expect(depth(deep)).toBeGreaterThanOrEqual(60);
    const macro = emitFreecadMacro([part('deep', deep)], [{ part: 'deep', m: translation(1, 2, 3) }], { title: 'Deep tree' });
    const body = macro.slice(macro.indexOf('def make_deep():'), macro.indexOf('doc = App.newDocument'));
    expect(body).toContain('    s1 = ');
    expect(body).toContain('    return s91');
    // flat statements: one line per node instead of one 60-level expression
    expect(body.split('\n').filter((l) => l.startsWith('    s')).length).toBe(91);
    for (const line of macro.split('\n')) expect(line.length).toBeLessThanOrEqual(2000);
  });
});

// ---------------------------------------------------------------------------
// integration: does FreeCAD build the same solids we do?
// ---------------------------------------------------------------------------

/** Printed by the appended checker for every Part::Feature in grp_print. */
const CHECK = `
for o in grp_print.Group:
    if o.isDerivedFrom("Part::Feature"):
        print("CHECK", o.Label, o.Shape.Volume, o.Shape.isValid())
`;

function parseChecks(out: string): Map<string, { volume: number; valid: boolean }> {
  const found = new Map<string, { volume: number; valid: boolean }>();
  for (const line of out.split('\n')) {
    const m = /^CHECK (\S+) (\S+) (\S+)$/.exec(line.trim());
    if (m) found.set(m[1], { volume: Number(m[2]), valid: m[3] === 'True' });
  }
  return found;
}

/** Writes a macro, runs it through freecadcmd and returns its stdout. */
function runMacro(prefix: string, macro: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    const file = join(dir, 'model.FCMacro');
    writeFileSync(file, macro);
    const run = spawnSync(FC as string, ['-c', `exec(open('${file}').read())`], { encoding: 'utf8', timeout: 120_000 });
    expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    return run.stdout;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const SOLIDS: { id: string; node: S3 }[] = [
  { id: 'diff', node: diff(box(20, 10, 5, 'xy'), cyl(2, 20, { center: true })) },
  { id: 'ext', node: extrude(rect(30, 12, 3), 4, { top: 0.8 }) },
  { id: 'rev', node: revolve(poly([[4, 0], [9, 0], [9, 6], [4, 6]])) },
  { id: 'hole', node: extrude(diff2(circle(10), move2(rect(4, 4), 2, 0)), 3) },
];

it.skipIf(!FC)('FreeCAD rebuilds every part within 2% of the evaluator volume', async () => {
  const evalr = new ManifoldEvaluator(await loadManifold(), QUALITY_EXPORT);
  const macro =
    emitFreecadMacro(
      SOLIDS.map((s) => part(s.id, s.node)),
      SOLIDS.map((s, i) => ({ part: s.id, m: translation(i * 30, 0, 0) })),
      { title: 'volume check' },
    ) + CHECK;

  const checks = parseChecks(runMacro('csc-freecad-', macro));
  expect([...checks.keys()].sort()).toEqual(SOLIDS.map((s) => s.id).sort());

  for (const s of SOLIDS) {
    const got = checks.get(s.id)!;
    const want = Math.abs(evalr.toMesh(s.node).volume);
    expect(got.valid, `${s.id}: invalid solid`).toBe(true);
    expect(Math.abs(got.volume - want) / want, `${s.id}: freecad ${got.volume} vs manifold ${want}`).toBeLessThan(0.02);
  }
}, 180_000);

it.skipIf(!FC)('FreeCAD accepts a macro that uses every node type', () => {
  const whole = union(
    box(6, 6, 6),
    move(scale(sphere(4), 1, 1, 0.5), 10, 0, 0),
    rotate(cyl(3, 6, { r2: 1 }), 45, 0, 90),
    mirror(inter(box(8, 8, 8, true), cyl(5, 4)), 0, 0, -1),
    extrude(union2(rect(6, 6, 1), move2(rot2(poly([[0, 0], [3, 0], [3, 2]]), 30), 2, 3)), 3, { top: 0.6 }),
    extrude(diff2(circle(4), circle(2)), 2),
    revolve(poly([[1, 0], [3, 0], [3, 4], [1, 4]]), 24, 200),
  );
  const macro =
    emitFreecadMacro(
      [part('whole', whole), part('void', EMPTY, { role: 'buy', finish: 'steel' })],
      [{ part: 'whole', m: rotXYZ(0, 0, 20) }, { part: 'void', m: translation(0, 0, 3) }],
      { title: 'every node type' },
    ) + CHECK;

  const checks = parseChecks(runMacro('csc-freecad-all-', macro));
  expect([...checks.keys()]).toEqual(['whole']);
  expect(checks.get('whole')!.valid).toBe(true);
  expect(checks.get('whole')!.volume).toBeGreaterThan(0);
}, 180_000);
