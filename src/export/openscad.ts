import type { S2, S3 } from '../cad/csg';
import type { Mat4 } from '../cad/transform';
import type { Instance, PartDef } from '../assembly/types';
import { FINISH_HEX, fmt, ident, mat4Rows } from './format';

/**
 * CSG tree -> OpenSCAD source.
 *
 * The node set in `csg.ts` maps 1:1 onto OpenSCAD primitives, so this emitter
 * is a plain recursive printer: canonical placements, axis order and 2D profile
 * conventions are identical on both sides (see the `csg.ts` header contract).
 * The only spelling differences are the `ext` twist sign and the rounded
 * `rect`, which OpenSCAD builds with `offset()` around an inner square.
 *
 * Every emitted statement is terminated by `;` or `}` and starts at `indent`,
 * so `nodeToScad(node, '  ')` is ready to paste into a module body.
 */

export interface EmitOptions {
  /** first header comment line */
  title: string;
  /** model parameters to echo as comments (the `.scad` is a snapshot, not live) */
  params?: Record<string, string | number>;
}

const IND = '  ';

const nums = (v: readonly number[]): string => `[${v.map(fmt).join(', ')}]`;

const points = (pts: readonly (readonly number[])[]): string => `[${pts.map((p) => nums(p)).join(', ')}]`;

/** `name(arg=v, ...)`, skipping undefined arguments. */
function args(pairs: readonly (readonly [string, number | undefined])[]): string {
  const kept = pairs.filter((p): p is [string, number] => p[1] !== undefined);
  return `(${kept.map(([k, v]) => `${k}=${fmt(v)}`).join(', ')})`;
}

/** Statement text of `child` for the rest of the line a prefix was written on. */
function sameLine(child: string, indent: string): string {
  return child.startsWith(indent) ? child.slice(indent.length) : child;
}

/** n-ary node: `op() {\n  <child>\n  ...\n}` */
function group<T>(op: string, ch: readonly T[], indent: string, emit: (n: T, ind: string) => string): string {
  if (ch.length === 0) return `${indent}${op} {}\n`;
  const inner = indent + IND;
  return `${indent}${op}() {\n${ch.map((c) => emit(c, inner)).join('')}${indent}}\n`;
}

/** One 3D statement (possibly multi-line), terminated and prefixed by `indent`. */
export function nodeToScad(node: S3, indent = ''): string {
  switch (node.t) {
    case 'box':
      return `${indent}cube(${nums(node.s)});\n`;
    case 'cyl':
      return `${indent}cylinder${
        node.r2 === undefined
          ? args([['h', node.h], ['r', node.r], ['$fn', node.seg]])
          : args([['h', node.h], ['r1', node.r], ['r2', node.r2], ['$fn', node.seg]])
      };\n`;
    case 'sphere':
      return `${indent}sphere${args([['r', node.r], ['$fn', node.seg]])};\n`;
    case 'ext': {
      // OpenSCAD twists the other way round, hence the negated angle.
      const head = `linear_extrude${args([
        ['height', node.h],
        ['scale', node.top],
        ['twist', node.twist === undefined ? undefined : -node.twist],
        ['slices', node.div],
      ])}`;
      return `${indent}${head} ${sameLine(shapeToScad(node.s, indent), indent)}`;
    }
    case 'rev': {
      const head = `rotate_extrude${args([['angle', node.deg], ['$fn', node.seg]])}`;
      return `${indent}${head} ${sameLine(shapeToScad(node.s, indent), indent)}`;
    }
    case 'u':
      return group('union', node.ch, indent, nodeToScad);
    case 'd':
      return group('difference', node.ch, indent, nodeToScad);
    case 'i':
      return group('intersection', node.ch, indent, nodeToScad);
    case 'tr':
      return `${indent}translate(${nums(node.v)}) ${sameLine(nodeToScad(node.ch, indent), indent)}`;
    case 'rot':
      // degrees about fixed X, then Y, then Z — same as OpenSCAD's rotate([x,y,z]).
      return `${indent}rotate(${nums(node.a)}) ${sameLine(nodeToScad(node.ch, indent), indent)}`;
    case 'mir':
      return `${indent}mirror(${nums(node.n)}) ${sameLine(nodeToScad(node.ch, indent), indent)}`;
    case 'sc':
      return `${indent}scale(${nums(node.s)}) ${sameLine(nodeToScad(node.ch, indent), indent)}`;
    case 'empty':
      return `${indent}union() {}\n`;
  }
}

/** One 2D statement; profiles use x = radius / y = height, as in `rev`. */
export function shapeToScad(node: S2, indent = ''): string {
  switch (node.t) {
    case 'rect': {
      const r = node.r ?? 0;
      if (r <= 0) return `${indent}square(${nums([node.w, node.h])}, center=true);\n`;
      // OpenSCAD rounds outward, so start from the inset square.
      return `${indent}offset(r=${fmt(r)}) square(${nums([node.w - 2 * r, node.h - 2 * r])}, center=true);\n`;
    }
    case 'circle':
      return `${indent}circle${args([['r', node.r], ['$fn', node.seg]])};\n`;
    case 'poly':
      return `${indent}polygon(points=${points(node.pts)});\n`;
    case 'u2':
      return group('union', node.ch, indent, shapeToScad);
    case 'd2':
      return group('difference', node.ch, indent, shapeToScad);
    case 'tr2':
      return `${indent}translate(${nums(node.v)}) ${sameLine(shapeToScad(node.ch, indent), indent)}`;
    case 'rot2':
      return `${indent}rotate(${fmt(node.a)}) ${sameLine(shapeToScad(node.ch, indent), indent)}`;
  }
}

/** OpenSCAD matrices are row-major lists of rows. */
function matrix(m: Mat4): string {
  return `[${mat4Rows(m).map((row) => nums(row)).join(', ')}]`;
}

/**
 * Whole `.scad` file: header, one module per part, then a `PART` dispatcher so
 * `openscad -o wheel.stl -D 'PART="wheel"' model.scad` renders a single part
 * while the default renders the coloured assembly.
 */
export function emitOpenScad(parts: PartDef[], instances: Instance[], opts: EmitOptions): string {
  const printed = parts.filter((p) => p.role === 'print');
  const byId = new Map(parts.map((p) => [p.id, p]));
  const out: string[] = [`// ${opts.title}`, '// Generated by RC Chassis Lab'];
  for (const [k, v] of Object.entries(opts.params ?? {})) out.push(`// ${k}: ${v}`);
  out.push('', '$fa = 4; $fs = 0.4;', '');
  out.push(`PART = "assembly"; // "assembly" or one of: ${printed.map((p) => p.id).join(', ')}`, '');

  for (const p of parts) {
    out.push(`// ${p.name}${p.note ? ` — ${p.note}` : ''}`);
    out.push(`module ${ident(p.id)}() {`, nodeToScad(p.node, IND).trimEnd(), '}', '');
  }

  out.push('if (PART == "assembly") {');
  for (const inst of instances) {
    const p = byId.get(inst.part);
    if (!p) continue;
    out.push(`${IND}color("${FINISH_HEX[p.finish]}") multmatrix(${matrix(inst.m)}) ${ident(p.id)}();`);
  }
  out.push('}', '');
  for (const p of printed) out.push(`else if (PART == "${p.id}") ${ident(p.id)}();`);
  return `${out.join('\n')}\n`;
}
