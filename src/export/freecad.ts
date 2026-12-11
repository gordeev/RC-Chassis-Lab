import type { S2, S3, V3 } from '../cad/csg';
import type { Instance, PartDef } from '../assembly/types';
import { FINISH_HEX, fmt, ident, mat4Rows } from './format';

/**
 * CSG tree -> FreeCAD Python macro (`.FCMacro`).
 *
 * `PRELUDE` spells every node type of `csg.ts` as a Python helper on top of
 * Part's B-rep calls, so the macro rebuilds real solids the user can edit or
 * export as STEP. Canonical placements are the `csg.ts` contract (box corner at
 * origin, cylinder base at z=0, `rect`/`circle` centred, profiles in the XY
 * plane for `ext`, x = radius / y = height for `rev`). `twist` / `div` have no
 * exact B-rep equivalent and are dropped: `ext` is a plain extrude / loft.
 *
 * `nodeToPython` walks the tree once and emits flat assignments
 * (`s1 = box(...)`, `s2 = cyl(...)`, `s3 = d(s1, s2)`) instead of one nested
 * expression: a 60-level tree would exceed Python's parser nesting limits.
 */

export interface EmitOptions {
  /** first header comment line */
  title: string;
  /** model parameters to echo as comments (the macro is a snapshot, not live) */
  params?: Record<string, string | number>;
}

/** Python helpers: same names as the node types (`u`/`d`/`i`/`tr`/...), `*2` for the 2D set. */
const PRELUDE = `import math
import FreeCAD as App
import Part

V = App.Vector


def rect2(w, h, r=0.0):
    hw, hh = w / 2.0, h / 2.0
    if r <= 1e-6:
        return Part.Face(Part.makePolygon([V(-hw, -hh, 0), V(hw, -hh, 0), V(hw, hh, 0), V(-hw, hh, 0), V(-hw, -hh, 0)]))
    r = min(r, hw - 1e-4, hh - 1e-4)
    z = V(0, 0, 1)
    e = [
        Part.LineSegment(V(-hw + r, -hh, 0), V(hw - r, -hh, 0)).toShape(),
        Part.ArcOfCircle(Part.Circle(V(hw - r, -hh + r, 0), z, r), -math.pi / 2, 0).toShape(),
        Part.LineSegment(V(hw, -hh + r, 0), V(hw, hh - r, 0)).toShape(),
        Part.ArcOfCircle(Part.Circle(V(hw - r, hh - r, 0), z, r), 0, math.pi / 2).toShape(),
        Part.LineSegment(V(hw - r, hh, 0), V(-hw + r, hh, 0)).toShape(),
        Part.ArcOfCircle(Part.Circle(V(-hw + r, hh - r, 0), z, r), math.pi / 2, math.pi).toShape(),
        Part.LineSegment(V(-hw, hh - r, 0), V(-hw, -hh + r, 0)).toShape(),
        Part.ArcOfCircle(Part.Circle(V(-hw + r, -hh + r, 0), z, r), math.pi, 1.5 * math.pi).toShape(),
    ]
    return Part.Face(Part.Wire(e))


def circle2(r):
    return Part.Face(Part.Wire(Part.makeCircle(r)))


def poly2(pts):
    vs = [V(p[0], p[1], 0) for p in pts]
    return Part.Face(Part.makePolygon(vs + [vs[0]]))


def _clean(s):
    try:
        return s.removeSplitter()
    except Exception:
        return s


def _fuse_all(lst):
    lst = [x for x in lst if x is not None and not x.isNull()]
    if not lst:
        return None
    if len(lst) == 1:
        return lst[0]
    return _clean(lst[0].fuse(lst[1:]))


def u2(*s):
    return _fuse_all(list(s))


def d2(a, *b):
    b = [x for x in b if x is not None]
    if a is None or not b:
        return a
    return _clean(a.cut(b))


def tr2(s, x, y):
    return s.translated(V(x, y, 0))


def rot2(s, a):
    return s.rotated(V(0, 0, 0), V(0, 0, 1), a)


def _loft(w, h, top):
    w2 = w.copy()
    w2.scale(top, V(0, 0, 0))
    w2.translate(V(0, 0, h))
    return Part.makeLoft([w, w2], True, True)


def ext(s2, h, top=1.0):
    sols = []
    for f in s2.Faces:
        if abs(top - 1.0) < 1e-9:
            sols.append(f.extrude(V(0, 0, h)))
        else:
            s = _loft(f.OuterWire, h, top)
            for w in f.Wires:
                if not w.isSame(f.OuterWire):
                    s = s.cut(_loft(w, h, top))
            sols.append(s)
    return _fuse_all(sols)


def rev(s2, deg=360.0):
    f = s2.rotated(V(0, 0, 0), V(1, 0, 0), 90)
    return _fuse_all([face.revolve(V(0, 0, 0), V(0, 0, 1), deg) for face in f.Faces])


def box(x, y, z):
    # a zero-size primitive is empty in manifold; OCC would make a degenerate solid that spoils every boolean
    if min(x, y, z) <= 1e-9:
        return None
    return Part.makeBox(x, y, z)


def cyl(h, r, r2=None):
    if h <= 1e-9 or max(r, r2 or 0) <= 1e-9:
        return None
    if r2 is None or abs(r2 - r) < 1e-9:
        return Part.makeCylinder(r, h)
    return Part.makeCone(r, r2, h)


def sphere(r):
    return None if r <= 1e-9 else Part.makeSphere(r)


def u(*s):
    return _fuse_all(list(s))


def d(a, *b):
    b = [x for x in b if x is not None]
    if a is None or not b:
        return a
    return _clean(a.cut(b))


def i(a, *b):
    r = a
    for x in b:
        if r is None or x is None:
            return None
        r = r.common(x)
    return r


def tr(s, x, y, z):
    return None if s is None else s.translated(V(x, y, z))


def rot(s, ax, ay, az):
    if s is None:
        return None
    s = s.copy()
    if ax:
        s.rotate(V(0, 0, 0), V(1, 0, 0), ax)
    if ay:
        s.rotate(V(0, 0, 0), V(0, 1, 0), ay)
    if az:
        s.rotate(V(0, 0, 0), V(0, 0, 1), az)
    return s


def _bake(s):
    # tr/rot only move a shape's Placement; a feature copies it and App::Link ignores it,
    # so put the part's own Placement into its geometry (rigid: faces stay analytic)
    if s is None or s.Placement.isIdentity():
        return s
    m = s.Placement.toMatrix()
    s = s.copy()
    s.Placement = App.Placement()
    s.transformShape(m, True)
    return s


def mir(s, nx, ny, nz):
    return None if s is None else s.mirror(V(0, 0, 0), V(nx, ny, nz))


def sc(s, x, y, z):
    if s is None:
        return None
    m = App.Matrix()
    m.scale(x, y, z)
    return s.transformGeometry(m)`;

// ---------------------------------------------------------------- node -> statements

/** Statement sink for one part; `n` keeps every temporary name unique. */
interface Sink {
  code: string[];
  n: number;
}

function temp(st: Sink, prefix: string): string {
  st.n += 1;
  return `${prefix}${st.n}`;
}

const nums = (v: readonly number[]): string => v.map(fmt).join(', ');

const pairs = (pts: readonly (readonly number[])[]): string => `[${pts.map((p) => `(${nums(p)})`).join(', ')}]`;

/** One 2D statement; `result` is the variable holding the Face. */
function emit2(node: S2, prefix: string, st: Sink): string {
  switch (node.t) {
    case 'rect': {
      const r = temp(st, prefix);
      st.code.push(`${r} = rect2(${nums([node.w, node.h])}${node.r === undefined ? '' : `, ${fmt(node.r)}`})`);
      return r;
    }
    case 'circle': {
      const r = temp(st, prefix);
      st.code.push(`${r} = circle2(${fmt(node.r)})`);
      return r;
    }
    case 'poly': {
      const r = temp(st, prefix);
      st.code.push(`${r} = poly2(${pairs(node.pts)})`);
      return r;
    }
    case 'u2':
    case 'd2': {
      const ch = node.ch.map((c) => emit2(c, prefix, st));
      const r = temp(st, prefix);
      st.code.push(`${r} = ${node.t === 'u2' ? 'u2' : 'd2'}(${ch.join(', ')})`);
      return r;
    }
    case 'tr2': {
      const c = emit2(node.ch, prefix, st);
      const r = temp(st, prefix);
      st.code.push(`${r} = tr2(${c}, ${nums(node.v)})`);
      return r;
    }
    case 'rot2': {
      const c = emit2(node.ch, prefix, st);
      const r = temp(st, prefix);
      st.code.push(`${r} = rot2(${c}, ${fmt(node.a)})`);
      return r;
    }
  }
}

/** One 3D statement; `result` is the variable holding the shape (`'None'` for `empty`). */
function emit3(node: S3, prefix: string, st: Sink): string {
  switch (node.t) {
    case 'box': {
      const r = temp(st, prefix);
      st.code.push(`${r} = box(${nums(node.s)})`);
      return r;
    }
    case 'cyl': {
      const r = temp(st, prefix);
      st.code.push(`${r} = cyl(${nums(node.r2 === undefined ? [node.h, node.r] : [node.h, node.r, node.r2])})`);
      return r;
    }
    case 'sphere': {
      const r = temp(st, prefix);
      st.code.push(`${r} = sphere(${fmt(node.r)})`);
      return r;
    }
    case 'ext': {
      const s = emit2(node.s, prefix, st);
      const r = temp(st, prefix);
      st.code.push(`${r} = ext(${s}, ${fmt(node.h)}${node.top === undefined ? '' : `, ${fmt(node.top)}`})`);
      return r;
    }
    case 'rev': {
      const s = emit2(node.s, prefix, st);
      const r = temp(st, prefix);
      st.code.push(`${r} = rev(${s}${node.deg === undefined ? '' : `, ${fmt(node.deg)}`})`);
      return r;
    }
    case 'u':
    case 'd':
    case 'i': {
      const ch = node.ch.map((c) => emit3(c, prefix, st));
      const r = temp(st, prefix);
      st.code.push(`${r} = ${node.t}(${ch.join(', ')})`);
      return r;
    }
    case 'tr': {
      const c = emit3(node.ch, prefix, st);
      const r = temp(st, prefix);
      st.code.push(`${r} = tr(${c}, ${nums(node.v)})`);
      return r;
    }
    case 'rot': {
      const c = emit3(node.ch, prefix, st);
      const r = temp(st, prefix);
      st.code.push(`${r} = rot(${c}, ${nums(node.a)})`);
      return r;
    }
    case 'mir': {
      const c = emit3(node.ch, prefix, st);
      const r = temp(st, prefix);
      st.code.push(`${r} = mir(${c}, ${nums(node.n)})`);
      return r;
    }
    case 'sc': {
      const [x, y, z] = node.s;
      // OCC turns a non-uniformly scaled boolean result into an invalid solid; scaling the pieces first
      // and combining them afterwards stays valid
      if (!(x === y && y === z)) {
        const pushed = scaleDown(node.ch, node.s);
        if (pushed) return emit3(pushed, prefix, st);
      }
      const c = emit3(node.ch, prefix, st);
      const r = temp(st, prefix);
      st.code.push(`${r} = sc(${c}, ${nums(node.s)})`);
      return r;
    }
    case 'empty':
      return 'None';
  }
}

/**
 * `node` scaled by `k`, with the scale moved under booleans and moves onto the leaves (a box takes it
 * into its size). `null` when the node is a leaf already (nothing to push), so the caller keeps its `sc`.
 */
function scaleDown(node: S3, k: V3): S3 | null {
  const leaf = (n: S3): S3 => scaleDown(n, k) ?? (n.t === 'box' ? { t: 'box', s: [n.s[0] * k[0], n.s[1] * k[1], n.s[2] * k[2]] } : { t: 'sc', s: k, ch: n });
  switch (node.t) {
    case 'u':
    case 'd':
    case 'i':
      return { t: node.t, ch: node.ch.map(leaf) };
    case 'tr':
      return { t: 'tr', v: [node.v[0] * k[0], node.v[1] * k[1], node.v[2] * k[2]], ch: leaf(node.ch) };
    case 'sc': {
      const s: V3 = [node.s[0] * k[0], node.s[1] * k[1], node.s[2] * k[2]];
      return scaleDown(node.ch, s) ?? { t: 'sc', s, ch: node.ch };
    }
    case 'mir': {
      // a mirror across an axis plane commutes with an axis scale
      const axis = node.n.filter((v) => Math.abs(v) > 1e-12).length === 1;
      return axis ? { t: 'mir', n: node.n, ch: leaf(node.ch) } : null;
    }
    case 'empty':
      return node;
    default:
      return null;
  }
}

/** Flat Python statements that compute `node`; `result` names the shape variable. */
export function nodeToPython(node: S3, prefix: string): { code: string[]; result: string } {
  const st: Sink = { code: [], n: 0 };
  const result = emit3(node, prefix, st);
  return { code: st.code, result };
}

/** Flat Python statements that compute a 2D profile (the Face `ext` / `rev` consume). */
export function shapeToPython(node: S2, prefix: string): { code: string[]; result: string } {
  const st: Sink = { code: [], n: 0 };
  const result = emit2(node, prefix, st);
  return { code: st.code, result };
}

// ---------------------------------------------------------------- whole macro

/** `"double quoted"`, escaping backslashes and quotes; UTF-8 labels stay as they are. */
function pyStr(s: string): string {
  const esc = s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t');
  return `"${esc}"`;
}

/** `FINISH_HEX` -> the `(r, g, b)` tuple in 0..1 that `ViewObject.ShapeColor` wants. */
function colorTuple(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `(${fmt(((n >> 16) & 255) / 255)}, ${fmt(((n >> 8) & 255) / 255)}, ${fmt((n & 255) / 255)})`;
}

/** Row-major `App.Matrix(...)` arguments for an instance transform. */
function matrixArgs(m: Instance['m']): string {
  return mat4Rows(m).map((row) => nums(row)).join(', ');
}

/**
 * Whole `.FCMacro`: header, prelude, one `make_<id>()` per part, then the
 * document section (grouped `Part::Feature` objects laid out for printing plus
 * one `App::Link` per instance for the assembled view).
 */
export function emitFreecadMacro(parts: PartDef[], instances: Instance[], opts: EmitOptions): string {
  const out: string[] = ['# -*- coding: utf-8 -*-', `# ${opts.title}`, '# Generated by RC Chassis Lab'];
  for (const [k, v] of Object.entries(opts.params ?? {})) out.push(`# ${k}: ${v}`);
  out.push('', PRELUDE, '');

  for (const p of parts) {
    out.push(`# ${p.name}${p.note ? ` — ${p.note}` : ''}`);
    out.push(`def make_${ident(p.id)}():`);
    const { code, result } = nodeToPython(p.node, 's');
    for (const line of code) out.push(`    ${line}`);
    out.push(`    return ${result}`, '');
  }

  const byId = new Map(parts.map((p) => [p.id, p]));
  out.push(`doc = App.newDocument(${pyStr(ident(opts.title))})`);
  out.push('grp_print = doc.addObject("App::DocumentObjectGroup", "Print_parts")');
  out.push('grp_buy = doc.addObject("App::DocumentObjectGroup", "Purchased")');
  out.push('grp_asm = doc.addObject("App::DocumentObjectGroup", "Assembly")');
  out.push('', 'x_print = 0.0', 'x_buy = 0.0', '');

  for (const p of parts) {
    const id = ident(p.id);
    const printed = p.role === 'print';
    const lane = printed ? 'x_print' : 'x_buy';
    out.push(`shape = _bake(make_${id}())`);
    out.push('if shape is not None:');
    out.push(`    o = doc.addObject("Part::Feature", ${pyStr(id)})`);
    out.push(`    o.Label = ${pyStr(p.name)}`);
    out.push('    o.Shape = shape');
    out.push(`    ${printed ? 'grp_print' : 'grp_buy'}.addObject(o)`);
    out.push(`    o.Placement.Base = App.Vector(${lane} - shape.BoundBox.XMin, ${printed ? 0 : -200}, 0)`);
    out.push(`    ${lane} = ${lane} + shape.BoundBox.XLength + 10`);
    out.push('    if App.GuiUp:');
    out.push(`        o.ViewObject.ShapeColor = ${colorTuple(FINISH_HEX[p.finish])}`);
    out.push('');
  }

  instances.forEach((inst, n) => {
    if (!byId.has(inst.part)) return; // unknown part id: nothing to link
    out.push(`l = doc.addObject("App::Link", ${pyStr(`asm_${n + 1}`)})`);
    out.push(`l.LinkedObject = doc.getObject(${pyStr(ident(inst.part))})`);
    out.push(`l.Placement = App.Placement(App.Matrix(${matrixArgs(inst.m)}))`);
    out.push('grp_asm.addObject(l)');
    out.push('');
  });

  out.push('doc.recompute()');
  out.push('if App.GuiUp:');
  out.push('    import FreeCADGui');
  out.push('    FreeCADGui.SendMsgToActiveView("ViewFit")');
  out.push('');
  return out.join('\n');
}
