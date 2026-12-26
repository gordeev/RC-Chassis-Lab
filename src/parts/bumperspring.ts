/**
 * Bumper on springs: between the chassis and the bar stand two printed wave springs, parts of their own, so a
 * broken one is swapped, or a softer or stiffer one put in. The wave lies flat on the bed: it bends within its
 * layers. Behind, the spring bolts on where a rigid bumper's own tabs or lugs do; in front its block goes into a
 * socket under the bar and one screw from above holds it (its nut sits in the block).
 */
import type { S3, V2 } from '../cad/csg';
import { box, diff, extrude, move, poly, rotate, union } from '../cad/csg';
import { screwSpec } from '../model/catalog/hardware';
import { nutTrap, screwClear } from './common';

/** The bar's height, and the wave's. */
export const BUMPER_H = 10;
/** Air between neighbouring runs of the wave: they close up one after another, then the spring is solid. */
const RUN_GAP = 1.8;
/** The wall at the chassis end of the wave, along X. */
export const SPRING_WALL = 3;
/** Width of the block in the bar's socket, of the wall and of the tab. */
export const SPRING_W = 12;
/** The socket's roof (the bar's top), the air over the block and round it. */
export const SOCKET_ROOF = 3;
const SOCKET_AIR = 0.2;
/** The socket's cheeks beside the block and the bar's skin ahead of it. */
export const SOCKET_WALL = 2.4;
const BLOCK_H = BUMPER_H - SOCKET_ROOF - SOCKET_AIR;

export interface Wave {
  /** full waves: 2n + 1 runs across */
  n: number;
  /** thickness of the wave's wall */
  t: number;
  /** how far its centre line swings to each side */
  a: number;
}

export const waveLen = (w: Pick<Wave, 'n' | 't'>): number => RUN_GAP + (2 * w.n + 1) * (w.t + RUN_GAP);
/** Until the runs meet. */
export const waveTravel = (w: Pick<Wave, 'n'>): number => 2 * w.n * RUN_GAP;
/** The block's length along X: the nut and 2 mm round it. */
export const blockLen = (m: number): number => screwSpec(m).nutAF + 4.5;
/** Screw of the bar: through the roof and the block into the nut, flush below. */
export const SOCKET_SCREW = BUMPER_H;

/** Centre line of the wave from x = 0 to `waveLen`, starting and ending on y = 0 (point-symmetric: the bar moves straight). */
function centreLine({ n, t, a }: Wave): V2[] {
  const p = t + RUN_GAP;
  const r = p / 2;
  const pts: V2[] = [[0, 0]];
  const arc = (cx: number, cy: number, from: number, to: number, k: number) => {
    for (let i = 0; i <= k; i++) {
      const u = ((from + ((to - from) * i) / k) * Math.PI) / 180;
      pts.push([cx + r * Math.cos(u), cy + r * Math.sin(u)]);
    }
  };
  const x0 = RUN_GAP / 2;
  arc(x0, r, -90, 0, 6);
  for (let i = 0; i < 2 * n; i++) {
    const cx = x0 + r + i * p + r;
    if (i % 2 === 0) arc(cx, a - r, 180, 0, 12);
    else arc(cx, -(a - r), 180, 360, 12);
  }
  arc(x0 + 2 * r + 2 * n * p, -r, 180, 90, 6);
  pts.push([waveLen({ n, t }), 0]);
  return pts;
}

/** Outline of the wave's wall; behind it runs 0.5 mm into the wall it grows from (in front the block comes to it: the wave is taller and must not reach under the socket's roof). */
function waveOutline(w: Wave): V2[] {
  const c = centreLine(w);
  const left: V2[] = [];
  const right: V2[] = [];
  const h = w.t / 2;
  c.forEach(([x, y], i) => {
    const [px, py] = c[Math.max(0, i - 1)];
    const [qx, qy] = c[Math.min(c.length - 1, i + 1)];
    const d = Math.hypot(qx - px, qy - py) || 1;
    const end = i === 0 ? -0.5 : 0;
    const [nx, ny] = i === 0 || i === c.length - 1 ? [0, 1] : [-(qy - py) / d, (qx - px) / d];
    left.push([x + end + nx * h, y + ny * h]);
    right.push([x + end - nx * h, y - ny * h]);
  });
  return [...right, ...left.reverse()];
}

/** Printed plastics along the layers: modulus, N/mm², and the strain they stand now and then. */
const PLASTIC: Record<string, { E: number; strain: number }> = {
  PLA: { E: 3000, strain: 0.02 },
  PETG: { E: 1900, strain: 0.04 },
  ABS: { E: 2000, strain: 0.03 },
  ASA: { E: 2000, strain: 0.03 },
};

/** One spring pressed along X: stiffness, travel until solid and the wall's largest strain there. */
export function waveCalc(w: Wave, material: string): { k: number; travel: number; strain: number; limit: number } {
  const c = centreLine(w);
  // the force runs along y = 0, so the moment at a point is F·y: compliance = ∫ y² ds / EI
  let sum = 0;
  for (let i = 1; i < c.length; i++) {
    const [[x0, y0], [x1, y1]] = [c[i - 1], c[i]];
    sum += (Math.hypot(x1 - x0, y1 - y0) * (y0 * y0 + y0 * y1 + y1 * y1)) / 3;
  }
  const { E, strain: limit } = PLASTIC[material] ?? PLASTIC.PETG;
  const travel = waveTravel(w);
  // the inside of the turns is strained more than a straight wall would be (Winkler)
  const ri = RUN_GAP / 2;
  const rn = w.t / Math.log((ri + w.t) / ri);
  const curved = ((rn - ri) * w.t) / (6 * (ri + w.t / 2 - rn) * ri);
  return { k: (E * BUMPER_H * w.t ** 3) / 12 / sum, travel, strain: ((travel * w.a * w.t) / 2 / sum) * curved, limit };
}

/**
 * Flat tongues of a ladder-frame bumper: they slide into the rail channels against the underside of the top flange.
 * Its screws go down through the flange into nuts pressed into the tongue from below.
 */
export interface RailTongue {
  /** across the channel, y > 0 side */
  y0: number;
  y1: number;
  /** thickness: the bumper's bed is the tongue's underside */
  t: number;
  /** screws: x < 0 (behind the bar), and their y */
  holesX: number[];
  holeY: number;
}

/** The tongue's thickness: a nut and 1.8 mm over it, to half a millimetre. */
export const tongueT = (m: number, tol: number): number => Math.ceil(2 * (screwSpec(m).nutH + tol + 1.8)) / 2;

/** Both tongues, reaching to x = `x1(y)`: what to add and to cut. */
export function railTongues(g: RailTongue, x1: (y: number) => number, m: number, tol: number): { add: S3[]; cut: S3[] } {
  const x0 = Math.min(...g.holesX) - 5;
  const y = (g.y0 + g.y1) / 2;
  return {
    add: [-1, 1].map((s) => move(box(x1(y) - x0, g.y1 - g.y0, g.t, 'y'), x0, s * y, 0)),
    cut: [-1, 1].flatMap((s) => g.holesX.flatMap((x) => [move(screwClear(m, tol), x, s * g.holeY, 0), move(nutTrap(m, tol, 0), x, s * g.holeY, -0.01)])),
  };
}

/** What the spring bolts to the chassis with: flat tabs under a plate (screws at x < 0), an upright lug at a side plate or two tongues in the frame rails. */
export interface SpringFoot {
  tabs?: [number, number][];
  lug?: { t: number; h: number; x0: number; holesX: number[]; holeZ: number };
  tongue?: RailTongue;
}

/**
 * The spring: x = 0 at the back of its wall, the bed at z = 0. `at`: the waves' centre lines, y (one, or a pair
 * on a common wall when the tabs stand closer together than the waves).
 */
export function bumperSpring(o: { wave: Wave; at: number[]; foot: SpringFoot; m: number; tol: number }): S3 {
  const { wave, at, foot, m, tol } = o;
  const L = SPRING_WALL + waveLen(wave);
  const Lb = blockLen(m);
  const tabs = foot.tabs ?? [];
  const half = Math.max(foot.tongue?.y1 ?? 0, Math.max(...at.map(Math.abs), ...tabs.map(([, y]) => Math.abs(y))) + SPRING_W / 2);
  const solids: S3[] = [move(box(SPRING_WALL, 2 * half, BUMPER_H, 'y'), 0, 0, 0)];
  const cuts: S3[] = [];
  const outline = extrude(poly(waveOutline(wave)), BUMPER_H);
  for (const y of at) {
    solids.push(move(outline, SPRING_WALL, y, 0), move(box(Lb + 0.5, SPRING_W, BLOCK_H, 'y'), L - 0.5, y, 0));
    cuts.push(move(screwClear(m, tol), L + Lb / 2, y, 0), move(nutTrap(m, tol, 0), L + Lb / 2, y, -0.01));
  }
  for (const [x, y] of tabs) {
    solids.push(move(box(1 - (x - 5), SPRING_W, 3, 'y'), x - 5, y, 0));
    cuts.push(move(screwClear(m, tol), x, y, 0));
  }
  if (foot.tongue) {
    const g = railTongues(foot.tongue, () => 1, m, tol);
    solids.push(...g.add);
    cuts.push(...g.cut);
  }
  if (foot.lug) {
    const g = foot.lug;
    solids.push(move(box(1 - g.x0, g.t, g.h, 'y'), g.x0, 0, 0));
    for (const hx of g.holesX) cuts.push(move(rotate(screwClear(m, tol, 2 * g.t + 4), 90, 0, 0), hx, 0, g.holeZ));
  }
  return diff(union(...solids), ...cuts);
}

/**
 * The bar's socket for a spring's block at `y`, the bar lying on its top face (as printed): what to add and to cut.
 * `back`: the bar's back face, x at y; `skin`: its thickness. `front`: where the block's front face comes to.
 */
export function bumperSocket(o: { y: number; back: (y: number) => number; skin: number; m: number; tol: number }): { add: S3; cut: S3; front: number } {
  const { y, back, skin, m, tol } = o;
  const Lb = blockLen(m);
  const hw = SPRING_W / 2 + SOCKET_AIR;
  const out = hw + SOCKET_WALL;
  const least = Math.min(back(y - hw), back(y), back(y + hw));
  const front = least + skin - SOCKET_WALL - SOCKET_AIR;
  const x0 = front - Lb;
  const ys = Array.from({ length: 9 }, (_, i) => y + out - (2 * out * i) / 8);
  const add = extrude(poly([[x0, y - out], [Math.max(x0, back(y - out)) + 1, y - out], ...ys.slice(1, -1).reverse().map((v): V2 => [back(v) + 1, v]), [Math.max(x0, back(y + out)) + 1, y + out], [x0, y + out]]), BUMPER_H);
  const cut = union(
    move(box(Lb + SOCKET_AIR + 1, 2 * hw, BUMPER_H, 'y'), x0 - 1, y, SOCKET_ROOF),
    move(screwClear(m, tol), x0 + Lb / 2, y, 0),
  );
  return { add, cut, front };
}
