/** Chassis plate, ladder frame rails, cross members, bumpers. */
import type { S3 } from '../cad/csg';
import { box, cyl, diff, extrude, move, poly, rect, rotate, union } from '../cad/csg';
import { regularPolygon } from '../cad/profiles';
import { bumperSocket, railTongues, type RailTongue } from './bumperspring';
import { holeZ, nutTrap, screwClear, slotZ } from './common';
import { screwSpec } from '../model/catalog/hardware';

export interface Keepout { x: number; y: number; w: number; h: number }
/**
 * A screw through a plate. How it holds (for the screw check and the nut count): the head rests
 * `seat` mm over the plate top, on the foot of the part it holds (default 3); `below` mm of other
 * parts are clamped under the plate (default 0) and the nut sits under them. `up`: screwed in from
 * under the plate into a tapped hole of the part, `seat` deep (no nut). `flip`: a through bolt the
 * other way round, head under the stack, nut on top. `csk`: countersunk head, flush in the part it
 * rests on. `rest`: its nut lies against a wall and cannot turn. `note`: the BOM note of its screw.
 */
export interface MountHole { x: number; y: number; m: number; seat?: number; below?: number; up?: boolean; flip?: boolean; csk?: boolean; rest?: boolean; elsewhere?: boolean; note?: string }

/**
 * Flat chassis plate centred on the origin, base z=0. Lightening cut-outs avoid
 * every keep-out rectangle (component footprints) and every mount hole. `wings`:
 * local widenings (rounded, full width 2·halfW, `len` along X at `x`), e.g. to
 * carry bearing blocks out next to the wheels; they are never lightened.
 */
export function chassisPlate(o: { L: number; W: number; t: number; r: number; pattern: 'none' | 'slots' | 'hex' | 'circles'; holes: MountHole[]; keepouts: Keepout[]; tol: number; noseTaper?: number; wings?: { x: number; len: number; halfW: number }[] }): S3 {
  const taper = o.noseTaper ?? 0;
  const body = taper > 0
    ? extrude(poly(roundedTaper(o.L, o.W, taper, o.r)), o.t)
    : extrude(rect(o.L, o.W, o.r), o.t);
  const wings = (o.wings ?? []).filter((w) => w.halfW > o.W / 2 + 0.5);
  const outline = wings.length ? union(body, ...wings.map((w) => move(extrude(rect(w.len, 2 * w.halfW, Math.min(4, w.len / 2 - 0.5)), o.t), w.x, 0, 0))) : body;
  const cuts: S3[] = [];
  const margin = 7;
  const holeKeep = o.holes.map((h) => ({ x: h.x, y: h.y, w: 12, h: 12 }));
  const keep = [...o.keepouts.map((k) => ({ ...k, w: k.w + 6, h: k.h + 6 })), ...holeKeep];
  const free = (cx: number, cy: number, rx: number, ry: number) => {
    const halfW = taper > 0 && cx > o.L / 2 - taper * 2.2 ? o.W / 2 - taper * ((cx - (o.L / 2 - taper * 2.2)) / (taper * 2.2)) : o.W / 2;
    if (Math.abs(cx) + rx > o.L / 2 - margin || Math.abs(cy) + ry > halfW - margin) return false;
    return keep.every((k) => Math.abs(cx - k.x) > k.w / 2 + rx || Math.abs(cy - k.y) > k.h / 2 + ry);
  };
  if (o.pattern === 'hex' || o.pattern === 'circles') {
    const cell = Math.max(10, Math.min(o.W / 4, 16));
    const r = cell * 0.4;
    const dx = cell * 0.95;
    const dy = cell * 0.82;
    for (let j = -20; j <= 20; j++) {
      const cy = j * dy;
      if (Math.abs(cy) > o.W / 2) continue;
      for (let i = -40; i <= 40; i++) {
        const cx = i * dx + (j % 2 ? dx / 2 : 0);
        if (Math.abs(cx) > o.L / 2) continue;
        if (!free(cx, cy, r, r)) continue;
        const shape = o.pattern === 'hex' ? extrude(regularPolygon(6, r * 1.732 * 0.98), o.t * 4) : cyl(r, o.t * 4);
        cuts.push(move(shape, cx, cy, -o.t));
      }
    }
  } else if (o.pattern === 'slots') {
    const sw = 6;
    const sl = 22;
    const pitchY = 11;
    const pitchX = sl + 8;
    for (let j = -20; j <= 20; j++) {
      const cy = j * pitchY;
      for (let i = -30; i <= 30; i++) {
        const cx = i * pitchX + (j % 2 ? pitchX / 2 : 0);
        if (!free(cx, cy, sl / 2 + sw / 2, sw / 2)) continue;
        cuts.push(move(slotZ(sl, sw, o.t * 4), cx, cy, 0));
      }
    }
  }
  for (const h of o.holes) {
    cuts.push(move(screwClear(h.m, o.tol, o.t * 4), h.x, h.y, 0));
  }
  return diff(outline, ...cuts);
}

function roundedTaper(L: number, W: number, taper: number, r: number): [number, number][] {
  const hl = L / 2;
  const hw = W / 2;
  const nose = Math.max(hw - taper, hw * 0.45);
  const pts: [number, number][] = [[-hl + r, -hw], [hl - taper * 2.2, -hw], [hl, -nose], [hl, nose], [hl - taper * 2.2, hw], [-hl + r, hw]];
  // rounded rear corners
  const out: [number, number][] = [];
  for (const p of pts) out.push(p);
  for (let i = 0; i <= 6; i++) {
    const a = Math.PI / 2 + (Math.PI / 2) * (i / 6);
    out.push([-hl + r + r * Math.cos(a), hw - r + r * Math.sin(a)]);
  }
  for (let i = 0; i <= 6; i++) {
    const a = Math.PI + (Math.PI / 2) * (i / 6);
    out.push([-hl + r + r * Math.cos(a), -hw + r + r * Math.sin(a)]);
  }
  return out;
}

/**
 * Ladder-frame rail: C-channel, length L along X. Print orientation: web on
 * the bed (z=0), flanges up; `holes` are x positions along the web at height
 * h along the channel. Vehicle placement rotates it so the web is vertical.
 */
export function frameRail(o: { L: number; H: number; F: number; t: number; holes: { x: number; z: number; m: number }[]; flangeHoles?: { x: number; m: number; free?: boolean; d?: number }[]; flangeOff?: number; flangePad?: number; tol: number; pattern: boolean }): S3 {
  const web = extrude(rect(o.L, o.H, 2), o.t);
  const fl = (s: number) => move(box(o.L - 2, o.t, o.F, 'x'), 0, s > 0 ? o.H / 2 - o.t : -o.H / 2, 0);
  const cuts: S3[] = o.holes.map((h) => move(screwClear(h.m, o.tol, 30), h.x, h.z - o.H / 2, 0));
  // vertical (in the vehicle) holes through both flanges, `flangeOff` off the web (default: centred on the free width)
  // (`d`: wider than the screw asks, for a key that goes through one flange to a head on the other)
  for (const h of o.flangeHoles ?? []) cuts.push(move(rotate(h.d ? holeZ(h.d, o.H + 4) : screwClear(h.m, o.tol, o.H + 4), 90, 0, 0), h.x, 0, o.t + (o.flangeOff ?? (o.F - o.t) / 2)));
  if (o.pattern) {
    const n = Math.floor((o.L - 30) / 22);
    for (let i = 0; i < n; i++) {
      const x = -((n - 1) * 22) / 2 + i * 22;
      if (o.holes.some((h) => Math.abs(h.x - x) < 14)) continue;
      cuts.push(move(rotate(extrude(regularPolygon(3, o.H * 0.42), 20), 0, 0, i % 2 ? 90 : -90), x, 0, -5));
    }
  }
  // local flange pads (`flangePad` wide from the outer face) under a nut or head beside each flange hole
  const pads = o.flangePad && o.flangePad > o.F
    ? (o.flangeHoles ?? []).flatMap((h) => [1, -1].map((s) => move(box(screwSpec(h.m).nutAF * 1.2 + 3, o.t, o.flangePad! - o.F + 0.01, 'x'), h.x, s > 0 ? o.H / 2 - o.t : -o.H / 2, o.F - 0.01)))
    : [];
  // on the web beside each flange hole a rest for the nut's flat: no tool has to hold it (`free`: a bumper's tongue or a screw's head goes there)
  const off = o.flangeOff ?? (o.F - o.t) / 2;
  const rests = (o.flangeHoles ?? []).filter((h) => !h.free).flatMap((h) => {
    const s = screwSpec(h.m);
    const hN = s.nutH + 1.6;
    const deep = off - s.nutAF / 2 - o.tol / 2;
    return deep < 0.2 ? [] : [1, -1].map((k) => move(box(s.nutAF + 3, hN + 0.01, deep + 0.01, 'xy'), h.x, k * (o.H / 2 - o.t - hN / 2 + 0.005), o.t - 0.01));
  });
  return diff(union(web, fl(1), fl(-1), ...pads, ...rests), ...cuts);
}

/** Plastic of a cross member's end under the nut. */
const XM_WALL = 2.4;
/** Thickness of a cross member's end flanges: the nut sinks into them. */
export const xmFlange = (m: number, tol: number): number => XM_WALL + screwSpec(m).nutH + tol;

/** Cross member between rails: flat bar with end flanges bolting to the rail webs, nuts in their pockets. Base z=0, along Y. */
export function crossMember(o: { span: number; w: number; h: number; t: number; tol: number; m: number; holeZ?: number; extra?: S3[]; extraCuts?: S3[] }): S3 {
  const bar = box(o.w, o.span, o.t, 'xy');
  const sp = screwSpec(o.m);
  const thick = xmFlange(o.m, o.tol);
  const flange = (s: number) => move(box(o.w, thick, o.h, 'x'), 0, s > 0 ? o.span / 2 - thick : -o.span / 2, 0);
  const hz = o.holeZ ?? o.h * 0.6;
  const holes = [-1, 1].flatMap((s) => [move(rotate(screwClear(o.m, o.tol, 20), 90, 0, 0), 0, s * (o.span / 2 - thick / 2), hz)]);
  // the nuts sit in pockets on the inner faces, a corner up; a low one goes in through a notch in the bar
  const af = sp.nutAF + o.tol + 0.15;
  const deep = thick - XM_WALL;
  const pockets = [-1, 1].map((s) => move(rotate(nutTrap(o.m, o.tol, 0, 1), s > 0 ? -90 : 90, 0, 0), 0, s * (o.span / 2 - thick), hz)).map((n, i) => move(n, 0, (i ? 1 : -1) * (deep - sp.nutH - o.tol - 1), 0));
  const notches = hz - af / Math.sqrt(3) < o.t ? [-1, 1].map((s) => move(box(af, sp.nutH + 1.6, o.t + 1, 'x'), 0, s > 0 ? o.span / 2 - thick - sp.nutH - 1.6 : -o.span / 2 + thick, -0.5)) : [];
  return diff(union(bar, flange(1), flange(-1), ...(o.extra ?? [])), ...holes, ...pockets, ...notches, ...(o.extraCuts ?? []));
}

/** Upright lugs of a bumper between two side plates: they bolt through the plates. */
export interface BumperLugs {
  /** lug centre |y| */
  y: number;
  /** thickness (Y) and height (Z) */
  t: number;
  h: number;
  /** inner end of the lugs (x < 0, behind the bar) */
  x0: number;
  /** bolt holes along Y: x positions and height */
  holesX: number[];
  holeZ: number;
}

/** Back face of a bumper's bar, x at `y`: 0 at its ends. */
export const bumperBack = (W: number, depth: number) => (y: number): number => depth * (1 - Math.pow((2 * y) / W, 2)) * 0.5;
/** The bar's thickness along X. */
export const BUMPER_SKIN = 6;

/**
 * Bumper: curved bar along Y (local X out of the vehicle), base z=0, its back edge at x ≥ 0 (0 at the
 * ends). Mounted by flat tabs that bolt under a plate: at (x, ±y) for each of `holes` (x < 0), by
 * default at (1 − depth, ±tabSpan/2); or by two upright lugs that slide between the frame's side plates
 * and bolt through them (holes along Y); or by two flat tongues in the frame rail channels; or, on
 * springs, by `sockets` at ±y — that bar is modelled as printed, on its top face.
 */
export function bumper(o: { W: number; depth: number; h: number; tabSpan: number; m: number; tol: number; lugs?: BumperLugs; tongue?: RailTongue; holes?: [number, number][]; sockets?: number }): S3 {
  const back = bumperBack(o.W, o.depth);
  const pts: [number, number][] = [];
  const n = 12;
  for (let i = 0; i <= n; i++) {
    const y = -o.W / 2 + (o.W * i) / n;
    pts.push([back(y) + BUMPER_SKIN, y]);
  }
  for (let i = n; i >= 0; i--) {
    const y = -o.W / 2 + (o.W * i) / n;
    pts.push([back(y), y]);
  }
  const bar = extrude(poly(pts), o.h);
  if (o.sockets !== undefined) {
    const so = [-1, 1].map((k) => bumperSocket({ y: k * o.sockets!, back, skin: BUMPER_SKIN, m: o.m, tol: o.tol }));
    return diff(union(bar, ...so.map((q) => q.add)), ...so.map((q) => q.cut));
  }
  if (o.tongue) {
    const g = railTongues(o.tongue, (y) => back(y) + 3, o.m, o.tol);
    return diff(union(bar, ...g.add), ...g.cut);
  }
  if (o.lugs) {
    const g = o.lugs;
    const lugs: S3[] = [];
    const cuts: S3[] = [];
    for (const s of [-1, 1]) {
      const x1 = back(g.y) + 4; // runs into the bar
      lugs.push(move(box(x1 - g.x0, g.t, g.h, 'y'), g.x0, s * g.y, 0));
      for (const hx of g.holesX) cuts.push(move(rotate(screwClear(o.m, o.tol, 2 * g.t + 4), 90, 0, 0), hx, s * g.y, g.holeZ));
    }
    return diff(union(bar, ...lugs), ...cuts);
  }
  const holes: [number, number][] = (o.holes ?? [[1 - o.depth, o.tabSpan / 2]]).flatMap(([x, y]) => (y ? [[x, -y], [x, y]] : [[x, 0]]) as [number, number][]);
  // each tab runs from 5 mm past its hole into the bar
  const tabs = holes.map(([x, y]) => move(box(back(y) + 3 - (x - 5), 12, 3, 'y'), x - 5, y, 0));
  return diff(union(bar, ...tabs), ...holes.map(([x, y]) => move(screwClear(o.m, o.tol), x, y, 0)));
}
