/**
 * Places set by hand for the battery and the electronics deck (`Config.place`, dragged in the 3D view): the
 * nearest room to the wanted spot among what already stands on the plate, the other one of the two giving way.
 * The automatic layout (nothing set by hand) is `addPayload`'s own.
 */

export type XY = [number, number];
export interface Area { x0: number; x1: number; y0: number; y1: number }
export interface Solid extends Area { z0: number; z1: number }

/**
 * What is free to build on: the plate's usable area at height z, what stands on it, spots no post or screw may
 * take (`feet`: cuts, other parts' screws) and those nothing may cover close to the plate (`heads` on its top).
 */
export interface Site { area: Area; z: number; solids: Solid[]; feet: Area[]; heads: Area[] }

/** An electronics deck: the boards' centre (x, y), its plate and the height and places of its four posts. */
export interface DeckSpot { x: number; y: number; plate: Area; postH: number; posts: XY[] }

/** Deck posts: from the plate's edge to their axis, their radius with a little air, lowest and highest. */
export const POST_IN = 4;
const POST_R = 4.4;
export const POST_LOW = 6;
const POST_MAX = 70;

const meets = (a: Area, b: Area, gap = 0) => a.x0 < b.x1 + gap && a.x1 > b.x0 - gap && a.y0 < b.y1 + gap && a.y1 > b.y0 - gap;
const around = (x: number, y: number, l: number, w: number): Area => ({ x0: x - l / 2, x1: x + l / 2, y0: y - w / 2, y1: y + w / 2 });
const size = (a: Area) => (a.x1 - a.x0) * (a.y1 - a.y0);
const within = (a: Area, b: Area) => a.x0 >= b.x0 - 0.01 && a.x1 <= b.x1 + 0.01 && a.y0 >= b.y0 - 0.01 && a.y1 <= b.y1 + 0.01;

/** Where the centre of an l × w footprint may be inside `a`; null if it does not fit at all. */
export function centreRange(a: Area, l: number, w: number): Area | null {
  const r = { x0: a.x0 + l / 2, x1: a.x1 - l / 2, y0: a.y0 + w / 2, y1: a.y1 - w / 2 };
  if (r.x0 > r.x1 + 0.01 || r.y0 > r.y1 + 0.01) return null;
  return { x0: r.x0, x1: Math.max(r.x0, r.x1), y0: r.y0, y1: Math.max(r.y0, r.y1) };
}

/** The point nearest to `want` in `range` that passes `ok` (the vehicle's centre line and rings `step` mm apart, then to 1 mm); null if none is found. */
export function nearest(want: XY, range: Area, ok: (x: number, y: number) => boolean, step = 3): XY | null {
  const cx = (x: number) => Math.max(range.x0, Math.min(range.x1, x));
  const cy = (y: number) => Math.max(range.y0, Math.min(range.y1, y));
  const start: XY = [cx(want[0]), cy(want[1])];
  if (ok(...start)) return start;
  let best: XY | null = null;
  let bd = Infinity;
  const look = (x: number, y: number) => {
    if (x < range.x0 || x > range.x1 || y < range.y0 || y > range.y1) return;
    const d = Math.hypot(x - start[0], y - start[1]);
    if (d < bd && ok(x, y)) [best, bd] = [[x, y], d];
  };
  const far = Math.max(range.x1 - range.x0, range.y1 - range.y0) + step;
  // the centre line first: between parts that stand in pairs the only room may be right on it
  for (let k = 0; k <= far && k < bd; k += step) for (const x of [start[0] - k, start[0] + k]) look(x, 0);
  for (let r = step; r <= far && r < bd + step; r += step) {
    for (let k = -r; k < r; k += step) {
      look(start[0] + k, start[1] - r);
      look(start[0] + r, start[1] + k);
      look(start[0] - k, start[1] + r);
      look(start[0] - r, start[1] - k);
    }
  }
  if (!best) return null;
  const [bx, by] = best as XY;
  for (let i = -step; i <= step; i++) for (let j = -step; j <= step; j++) look(bx + i, by + j);
  return best;
}

/** Does a block l × w × h stand free at (x, y), its screws (from its centre) in whole plate? */
const stands = (s: Site, l: number, w: number, h: number, screws: XY[]) => (x: number, y: number): boolean => {
  const a = around(x, y, l, w);
  return within(a, s.area) && !s.heads.some((f) => meets(a, f)) && !screws.some(([sx, sy]) => s.feet.some((f) => meets(around(x + sx, y + sy, 6, 6), f))) && !s.solids.some((b) => b.z1 > s.z + 0.3 && b.z0 < s.z + h && meets(a, b, 0.8));
};

/**
 * A deck for boards l × w centred at (x, y): low if nothing is under it, else raised over what is. Where a
 * corner has no room for its post the plate grows, to the side that takes the least, until all four stand.
 */
export function deckAt(s: Site, l: number, w: number, maxL: number): (x: number, y: number) => DeckSpot | null {
  const seen = new Map<number, boolean>();
  const post = (x: number, y: number): boolean => {
    const k = Math.round((x + 1000) * 4) * 10000 + Math.round((y + 1000) * 4);
    let v = seen.get(k);
    if (v === undefined) {
      const d = around(x, y, 2 * POST_R, 2 * POST_R);
      v = !s.feet.some((f) => meets(d, f)) && !s.solids.some((b) => b.z1 > s.z + 0.2 && b.z0 < s.z + POST_MAX && meets(d, b));
      seen.set(k, v);
    }
    return v;
  };
  const i = POST_IN;
  /** the nearest coordinate from `from` on to `to` where both posts of that edge stand */
  const reach = (from: number, to: number, ok: (v: number) => boolean): number | null => {
    const dir = Math.sign(to - from);
    if (ok(from)) return from;
    if (!dir) return null;
    for (let v = from + dir; dir * (to - v) >= -0.01; v += dir) if (ok(v)) return v;
    return null;
  };
  /** `a` stretched along X until the posts at both its ends stand */
  const alongX = (a: Area): Area | null => {
    const pair = (x: number) => post(x, a.y0 + i) && post(x, a.y1 - i);
    const x0 = reach(a.x0, s.area.x0, (v) => pair(v + i));
    const x1 = x0 === null ? null : reach(a.x1, s.area.x1, (v) => pair(v - i));
    return x0 === null || x1 === null ? null : { ...a, x0, x1 };
  };
  const alongY = (a: Area): Area | null => {
    const pair = (y: number) => post(a.x0 + i, y) && post(a.x1 - i, y);
    const y0 = reach(a.y0, s.area.y0, (v) => pair(v + i));
    const y1 = y0 === null ? null : reach(a.y1, s.area.y1, (v) => pair(v - i));
    return y0 === null || y1 === null ? null : { ...a, y0, y1 };
  };
  const grown = (a: Area, x0: number, x1: number, y0: number, y1: number): Area => ({ x0: Math.max(s.area.x0, a.x0 - x0), x1: Math.min(s.area.x1, a.x1 + x1), y0: Math.max(s.area.y0, a.y0 - y0), y1: Math.min(s.area.y1, a.y1 + y1) });
  return (x, y) => {
    const base = around(x, y, l, w);
    if (!within(base, s.area)) return null;
    let plate: Area | null = null;
    const take = (a: Area | null) => {
      if (a && a.x1 - a.x0 <= maxL && (!plate || size(a) < size(plate) - 0.1)) plate = a;
    };
    for (const g of [0, 4, 8, 12, 18, 26, 36]) {
      if (plate && size(plate) <= size(grown(base, g, 0, 0, 0))) break;
      for (const [p, q] of g ? [[g, 0], [0, g], [g, g]] : [[0, 0]]) {
        take(alongX(grown(base, 0, 0, p, q)));
        take(alongY(grown(base, p, q, 0, 0)));
      }
    }
    if (!plate) return null;
    const { x0, x1, y0, y1 } = plate as Area;
    const under = s.solids.filter((b) => b.z1 > s.z + POST_LOW - 1 && b.z0 < s.z + POST_MAX && meets({ x0, x1, y0, y1 }, b, 1));
    const postH = under.length ? Math.ceil(Math.max(...under.map((b) => b.z1)) + 3 - s.z) : POST_LOW;
    if (postH > POST_MAX) return null;
    return { x, y, plate: { x0, x1, y0, y1 }, postH, posts: [[x0 + i, y0 + i], [x1 - i, y0 + i], [x1 - i, y1 - i], [x0 + i, y1 - i]] };
  };
}

export interface Placed { battery: XY; deck: DeckSpot | null }

/**
 * The battery holder and the deck with one or both set by hand (`want`; null = free to give way). `auto`: the
 * battery's automatic place. Null when there is no room for them.
 */
export function placeByHand(site: Site, o: {
  battery: { l: number; w: number; h: number; screws: XY[]; want: XY | null; auto: XY };
  deck: { l: number; w: number; want: XY | null } | null;
  maxL: number;
}): Placed | null {
  const { battery: b, deck: d } = o;
  const range = centreRange(site.area, b.l, b.w);
  if (!range) return null;
  const free = stands(site, b.l, b.w, b.h, b.screws);
  const dRange = d && centreRange(site.area, d.l, d.w);
  if (d && !dRange) return null;
  const clampD = ([x, y]: XY): XY => (dRange ? [Math.max(dRange.x0, Math.min(dRange.x1, x)), Math.max(dRange.y0, Math.min(dRange.y1, y))] : [x, y]);
  const spotsWith = (at: XY) => deckAt({ ...site, solids: [...site.solids, { ...around(at[0], at[1], b.l, b.w), z0: site.z, z1: site.z + b.h }] }, d!.l, d!.w, o.maxL);
  const withDeck = (at: XY): Placed | null => {
    if (!d || !dRange) return { battery: at, deck: null };
    const spot = spotsWith(at);
    const find = (want: XY, ok: (p: DeckSpot | null) => boolean): DeckSpot | null => {
      const p = nearest(want, dRange, (x, y) => ok(spot(x, y)));
      return p && spot(...p);
    };
    // set by hand: as near to that as it stands; else low beside the battery, or raised over it
    const plain = (p: DeckSpot) => p.postH === POST_LOW && size(p.plate) < d.l * d.w + 1;
    const deck = d.want ? find(d.want, (p) => p !== null) : find(at, (p) => !!p && plain(p)) ?? find(at, (p) => p !== null);
    return deck && { battery: at, deck };
  };
  // no room for the deck with the battery there: the battery's nearest place that leaves some
  const making = (want: XY): Placed | null => {
    const at = nearest(want, range, (x, y) => {
      if (!free(x, y)) return false;
      const spot = spotsWith([x, y]);
      return [0, -8, 8, -20, 20].some((dx) => spot(...clampD([x + dx, y])) !== null);
    }, 6);
    return at && withDeck(at);
  };
  if (b.want) {
    const at = nearest(b.want, range, free);
    return at && (withDeck(at) ?? making(b.want));
  }
  // only the deck is set: the battery steps aside if it can, else stays and the deck stands over it
  const want = d?.want ? clampD(d.want) : b.auto;
  const boards = d && around(want[0], want[1], d.l, d.w);
  const spots = [
    boards && nearest(b.auto, range, (x, y) => free(x, y) && !meets(around(x, y, b.l, b.w), boards, 1)),
    nearest(b.auto, range, free),
  ].filter((p): p is XY => !!p);
  const off = (p: Placed) => (p.deck ? Math.hypot(p.deck.x - want[0], p.deck.y - want[1]) : 0);
  const got = spots.map(withDeck).filter((p): p is Placed => !!p);
  return got.length ? got.reduce((a, c) => (off(c) < off(a) - 1 ? c : a)) : making(b.auto);
}
