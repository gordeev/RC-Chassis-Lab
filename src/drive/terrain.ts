/**
 * The proving ground of the test drive: a flat floor with stations round a free square in the middle.
 * World frame: millimetres, X ahead of the vehicle at the start, Y to its left, Z up, the floor at Z = 0.
 * Every station is written once in its own frame: `u` from its entrance onward, `v` across it (0 = its middle).
 */

export type Surface = 'floor' | 'snow' | 'wood' | 'stone' | 'sand' | 'carpet' | 'ice' | 'bottom';

export const SURFACE_NAME: Record<Surface, string> = {
  floor: 'пол', snow: 'снег', wood: 'фанера', stone: 'камни', sand: 'песок', carpet: 'ковёр', ice: 'лёд', bottom: 'дно бассейна',
};

/** A stretch to drive through: passed when the vehicle's middle goes in at one end (u0) and out at the other. */
export interface Zone {
  label: string;
  u0: number;
  u1: number;
  v0: number;
  v1: number;
  /** also passed when driven from u1 to u0 */
  both: boolean;
  /** short text painted on the floor before it */
  mark?: string;
}

export interface Station {
  n: number;
  title: string;
  /** the middle of the entrance edge, and the direction it leads in (unit, along an axis) */
  at: [number, number];
  dir: [number, number];
  /** size along `u` and `v` */
  len: number;
  wid: number;
  h: (u: number, v: number) => number;
  surface: Surface;
  /** water stands at this height wherever the ground is below it */
  water?: number;
  /** lines where the height breaks or jumps, and the step of the drawing mesh between them (0 = straight) */
  cutsU: number[];
  cutsV: number[];
  du: number;
  dv: number;
  zones: Zone[];
}

const rad = Math.PI / 180;
const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

export const STEP_HEIGHTS = [5, 10, 15, 20, 30, 40, 60];
export const HILL_ANGLES = [15, 25, 35, 45];
export const DITCH_WIDTHS = [20, 40, 60, 80, 120];
export const LOG_RADII = [8, 12, 16, 22, 30];
export const WATER_LEVEL = -8;

/** Repeatable pseudo-random numbers in 0..1. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function steps(): Station {
  const bay = 380;
  const n = STEP_HEIGHTS.length;
  const wid = bay * n;
  const top = 500;
  const down = 6; // the way down behind is a ramp of 1:6
  // from the left: 5 mm first
  const at = (v: number) => STEP_HEIGHTS[Math.min(n - 1, Math.max(0, Math.floor((wid / 2 - v) / bay)))];
  return {
    n: 1, title: 'Пороги', at: [1500, 0], dir: [1, 0], len: top + 60 * down, wid, surface: 'wood',
    h: (u, v) => {
      const H = at(v);
      return u < top ? H : Math.max(0, H - (u - top) / down);
    },
    cutsU: [0, top, ...STEP_HEIGHTS.map((H) => top + H * down)],
    cutsV: STEP_HEIGHTS.map((_, i) => wid / 2 - i * bay),
    du: 0, dv: 0,
    zones: STEP_HEIGHTS.map((H, i) => ({ label: `порог ${H} мм`, mark: `${H}`, u0: -60, u1: 300, v1: wid / 2 - i * bay, v0: wid / 2 - (i + 1) * bay, both: false })),
  };
}

function hills(): Station {
  const lane = 410;
  const crest = 150;
  const flat = 250;
  const n = HILL_ANGLES.length;
  const wid = lane * n;
  const run = HILL_ANGLES.map((a) => crest / Math.tan(a * rad));
  const len = 2 * run[0] + flat;
  const at = (v: number) => Math.min(n - 1, Math.max(0, Math.floor((wid / 2 - v) / lane)));
  // every hill stands in the middle of the station's length
  const u0 = run.map((r) => (len - flat) / 2 - r);
  return {
    n: 2, title: 'Горки', at: [-420, 1400], dir: [0, 1], len, wid, surface: 'wood',
    h: (u, v) => {
      const i = at(v);
      const d = Math.abs(u - len / 2) - flat / 2;
      return d <= 0 ? crest : Math.max(0, crest - (d * crest) / run[i]);
    },
    cutsU: [...u0, (len - flat) / 2, (len + flat) / 2, ...u0.map((u) => len - u)],
    cutsV: HILL_ANGLES.map((_, i) => wid / 2 - i * lane),
    du: 0, dv: 0,
    zones: HILL_ANGLES.map((a, i) => ({ label: `горка ${a}°`, mark: `${a}°`, u0: u0[i] - 60, u1: len - u0[i] + 60, v1: wid / 2 - i * lane, v0: wid / 2 - (i + 1) * lane, both: true })),
  };
}

function sideSlope(): Station {
  const H = 170;
  const a = H / Math.tan(20 * rad);
  const b = H / Math.tan(30 * rad);
  const wid = a + b;
  const len = 1300;
  const ridge = wid / 2 - a;
  return {
    n: 3, title: 'Косогор', at: [820, 1400], dir: [0, 1], len, wid, surface: 'wood',
    h: (u, v) => {
      const k = smooth(u / 380) * smooth((len - u) / 380);
      return k * H * Math.max(0, v > ridge ? (wid / 2 - v) / a : (v + wid / 2) / b);
    },
    cutsU: [380, len - 380], cutsV: [ridge],
    du: 30, dv: 60,
    zones: [
      { label: 'косогор 20°', mark: '20°', u0: -60, u1: len + 60, v0: ridge, v1: wid / 2, both: true },
      { label: 'косогор 30°', mark: '30°', u0: -60, u1: len + 60, v0: -wid / 2, v1: ridge, both: true },
    ],
  };
}

function stairs(): Station {
  const rise = 20, run = 80, n = 6;
  const top = n * run + 250;
  const H = rise * n;
  const len = top + H / Math.tan(20 * rad);
  return {
    n: 4, title: 'Лестница', at: [-1500, -1070], dir: [-1, 0], len, wid: 440, surface: 'wood',
    h: (u) => (u < n * run ? rise * (Math.floor(Math.max(0, u) / run) + 1) : u < top ? H : Math.max(0, H - (u - top) * Math.tan(20 * rad))),
    cutsU: [...Array.from({ length: n }, (_, i) => i * run), top], cutsV: [],
    du: 0, dv: 0,
    zones: [{ label: `лестница, ${n} ступеней по ${rise} мм`, u0: -60, u1: top - 60, v0: -220, v1: 220, both: false }],
  };
}

function washboard(): Station {
  const lam = 90, len = 11 * lam;
  return {
    n: 5, title: 'Гребёнка', at: [-1500, -580], dir: [-1, 0], len, wid: 440, surface: 'wood',
    h: (u) => 8 * (1 - Math.cos((2 * Math.PI * u) / lam)),
    cutsU: [], cutsV: [],
    du: 7.5, dv: 0,
    zones: [{ label: 'гребёнка', u0: -60, u1: len + 60, v0: -220, v1: 220, both: true }],
  };
}

function ditches(): Station {
  const land = 190;
  const deep = 60;
  const from: number[] = [];
  let u = land;
  for (const w of DITCH_WIDTHS) {
    from.push(u);
    u += w + land;
  }
  const len = u;
  return {
    n: 6, title: 'Канавы', at: [-1500, -90], dir: [-1, 0], len, wid: 440, surface: 'wood',
    h: (x) => (DITCH_WIDTHS.some((w, i) => x > from[i] && x < from[i] + w) ? -deep : 0),
    cutsU: DITCH_WIDTHS.flatMap((w, i) => [from[i], from[i] + w]), cutsV: [],
    du: 0, dv: 0,
    zones: DITCH_WIDTHS.map((w, i) => ({ label: `канава ${w} мм`, u0: from[i] - land / 2, u1: from[i] + w + land / 2, v0: -220, v1: 220, both: true })),
  };
}

function logs(): Station {
  const gap = 240;
  const at = LOG_RADII.map((_, i) => 150 + i * gap);
  const len = at[at.length - 1] + 150;
  return {
    n: 7, title: 'Брёвна', at: [-1500, 400], dir: [-1, 0], len, wid: 440, surface: 'wood',
    h: (u) => {
      for (let i = 0; i < at.length; i++) {
        const d = u - at[i], r = LOG_RADII[i];
        if (d > -r && d < r) return Math.sqrt(r * r - d * d);
      }
      return 0;
    },
    cutsU: at.flatMap((a, i) => Array.from({ length: 17 }, (_, k) => a - Math.cos((k * Math.PI) / 16) * LOG_RADII[i])), cutsV: [],
    du: 0, dv: 0,
    zones: LOG_RADII.map((r, i) => ({ label: `бревно ${r} мм`, u0: at[i] - gap / 2, u1: at[i] + gap / 2, v0: -220, v1: 220, both: true })),
  };
}

interface Stone { u: number; v: number; a: number; b: number; h: number }

function stones(): Station {
  const len = 1150, wid = 620;
  const r = rng(7);
  const list: Stone[] = [];
  for (let i = 0; i < 60; i++) {
    const a = 32 + 42 * r(), b = 32 + 42 * r();
    const u = a + 10 + r() * (len - 2 * a - 20);
    // higher toward the far end
    list.push({ u, v: (r() - 0.5) * (wid - 2 * b - 10), a, b, h: 7 + (r() * 0.7 + 0.3) * (10 + (24 * u) / len) });
  }
  return {
    n: 8, title: 'Камни', at: [-1500, 980], dir: [-1, 0], len, wid, surface: 'stone',
    h: (u, v) => {
      let m = 0;
      for (const s of list) {
        const x = (u - s.u) / s.a, y = (v - s.v) / s.b;
        const q = x * x + y * y;
        if (q < 1) m = Math.max(m, s.h * Math.sqrt(1 - q));
      }
      return m;
    },
    cutsU: [], cutsV: [],
    du: 6, dv: 6,
    zones: [{ label: 'камни', u0: -60, u1: len + 60, v0: -wid / 2, v1: wid / 2, both: true }],
  };
}

function sand(): Station {
  const len = 1100, wid = 800;
  return {
    n: 9, title: 'Песок', at: [820, -1400], dir: [0, -1], len, wid, surface: 'sand',
    h: (u, v) => {
      const e = Math.min(1, Math.min(u, len - u, wid / 2 - Math.abs(v)) / 140);
      if (e <= 0) return 0;
      return e * (9 * Math.sin(u / 95 + Math.sin(v / 130)) + 5 * Math.sin(v / 70 + u / 160));
    },
    cutsU: [], cutsV: [],
    du: 12, dv: 12,
    zones: [{ label: 'песок', u0: -60, u1: len + 60, v0: -wid / 2, v1: wid / 2, both: true }],
  };
}

function pool(): Station {
  const deep = 110, slope = 900, flat = 220;
  const out = deep / Math.tan(20 * rad);
  const len = slope + flat + out;
  return {
    n: 10, title: 'Вода', at: [-60, -1400], dir: [0, -1], len, wid: 800, surface: 'bottom', water: WATER_LEVEL,
    h: (u) => -deep * Math.max(0, Math.min(1, u / slope, (len - u) / out)),
    cutsU: [(-WATER_LEVEL * slope) / deep, slope, slope + flat], cutsV: [],
    du: 0, dv: 0,
    zones: [
      { label: 'брод до 50 мм', u0: -60, u1: ((50 - WATER_LEVEL) * slope) / deep, v0: -400, v1: 400, both: false },
      { label: 'бассейн', u0: -60, u1: len + 60, v0: -400, v1: 400, both: true },
    ],
  };
}

function crater(): Station {
  const R = 340, deep = 120;
  const wid = 740, len = 740;
  return {
    n: 11, title: 'Яма', at: [-900, -1400], dir: [0, -1], len, wid, surface: 'floor',
    h: (u, v) => {
      const d = Math.hypot(u - len / 2, v);
      return d >= R ? 0 : (-deep / 2) * (1 + Math.cos((Math.PI * d) / R));
    },
    cutsU: [], cutsV: [],
    du: 20, dv: 20,
    zones: [{ label: 'яма 120 мм', u0: -60, u1: len + 60, v0: -200, v1: 200, both: true }],
  };
}

function carpet(): Station {
  return {
    n: 12, title: 'Ковёр', at: [1550, -2000], dir: [1, 0], len: 1000, wid: 800, surface: 'carpet',
    h: () => 5, cutsU: [], cutsV: [], du: 0, dv: 0,
    zones: [{ label: 'ковёр', u0: -60, u1: 1060, v0: -400, v1: 400, both: true }],
  };
}

function ice(): Station {
  return {
    n: 13, title: 'Лёд', at: [1550, 2050], dir: [1, 0], len: 1000, wid: 900, surface: 'ice',
    h: () => 0, cutsU: [], cutsV: [], du: 0, dv: 0,
    zones: [{ label: 'лёд', u0: -60, u1: 1060, v0: -450, v1: 450, both: true }],
  };
}

const CELL = 40;
/** Distance between the points kept along an edge, mm. */
const EDGE_STEP = 5;

/** A point of an edge or a narrow crest: what goes into flat faces that stand on it between their own points. */
export interface Ridge {
  x: number;
  y: number;
  z: number;
  /** out of the ground, between the faces that meet here */
  n: [number, number, number];
  s: Station;
}

export class Terrain {
  readonly stations: Station[];
  /** the drawn field: everything outside is floor */
  readonly half = 3000;
  /** what lies between the stations: a hard floor, or packed snow (screws turn on that only) */
  field: 'floor' | 'snow' = 'floor';
  private readonly peak = new Map<number, number>();
  private readonly edge = new Map<number, Ridge[]>();

  constructor(stations?: Station[]) {
    this.stations = stations ?? [steps(), hills(), sideSlope(), stairs(), washboard(), ditches(), logs(), stones(), sand(), pool(), crater(), carpet(), ice()];
  }

  /** Station frame of a world point. */
  static local(s: Station, x: number, y: number): [number, number] {
    const dx = x - s.at[0], dy = y - s.at[1];
    return [dx * s.dir[0] + dy * s.dir[1], -dx * s.dir[1] + dy * s.dir[0]];
  }

  static world(s: Station, u: number, v: number): [number, number] {
    return [s.at[0] + u * s.dir[0] - v * s.dir[1], s.at[1] + u * s.dir[1] + v * s.dir[0]];
  }

  stationAt(x: number, y: number): Station | null {
    for (const s of this.stations) {
      const dx = x - s.at[0], dy = y - s.at[1];
      const u = dx * s.dir[0] + dy * s.dir[1];
      if (u < 0 || u > s.len) continue;
      const v = -dx * s.dir[1] + dy * s.dir[0];
      if (v >= -s.wid / 2 && v <= s.wid / 2) return s;
    }
    return null;
  }

  height(x: number, y: number): number {
    for (const s of this.stations) {
      const dx = x - s.at[0], dy = y - s.at[1];
      const u = dx * s.dir[0] + dy * s.dir[1];
      if (u < 0 || u > s.len) continue;
      const v = -dx * s.dir[1] + dy * s.dir[0];
      if (v >= -s.wid / 2 && v <= s.wid / 2) return s.h(u, v);
    }
    return 0;
  }

  surface(x: number, y: number): Surface {
    return this.kind(this.stationAt(x, y));
  }

  /** What a station is made of, null = the field itself (a station of bare floor changes with it). */
  kind(s: Station | null): Surface {
    return s && s.surface !== 'floor' ? s.surface : this.field;
  }

  /** Water level at a point, null on dry ground. */
  water(x: number, y: number): number | null {
    return this.stationAt(x, y)?.water ?? null;
  }

  /** Not lower than any ground in the rectangle (fast, coarse). */
  maxOver(x0: number, y0: number, x1: number, y1: number): number {
    let m = -Infinity;
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) for (let j = Math.floor(y0 / CELL); j <= Math.floor(y1 / CELL); j++) {
      const k = (i + 512) * 4096 + (j + 512);
      let c = this.peak.get(k);
      if (c === undefined) {
        c = -Infinity;
        for (let a = 0; a <= 10; a++) for (let b = 0; b <= 10; b++) c = Math.max(c, this.height((i + a / 10) * CELL, (j + b / 10) * CELL));
        if (Math.abs(i) < 512 && Math.abs(j) < 512) this.peak.set(k, c);
      }
      m = Math.max(m, c);
    }
    return m;
  }

  /** The edges and crests of the stations inside a rectangle, as points; a cell is worked out when first asked for. */
  ridges(x0: number, y0: number, x1: number, y1: number, out: Ridge[] = []): Ridge[] {
    out.length = 0;
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) for (let j = Math.floor(y0 / CELL); j <= Math.floor(y1 / CELL); j++) {
      const k = (i + 512) * 4096 + (j + 512);
      let c = this.edge.get(k);
      if (!c) this.edge.set(k, (c = this.ridgesIn(i * CELL, j * CELL)));
      for (const q of c) if (q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1) out.push(q);
    }
    return out;
  }

  private ridgesIn(x0: number, y0: number): Ridge[] {
    const out: Ridge[] = [];
    for (const s of this.stations) {
      const a = Terrain.local(s, x0, y0), b = Terrain.local(s, x0 + CELL, y0 + CELL);
      const u0 = Math.min(a[0], b[0]), u1 = Math.max(a[0], b[0]), v0 = Math.min(a[1], b[1]), v1 = Math.max(a[1], b[1]);
      if (u1 < 0 || u0 > s.len || v1 < -s.wid / 2 || v0 > s.wid / 2) continue;
      const H = (u: number, v: number) => {
        const [x, y] = Terrain.world(s, u, v);
        return this.height(x, y);
      };
      // `back`, `on`: how far it falls off behind and ahead of the point, over `d`
      const keep = (u: number, v: number, z: number, du: number, dv: number, d: number, back: number, on: number) => {
        const [x, y] = Terrain.world(s, u, v);
        const a = Math.hypot(back, d), b = Math.hypot(on, d);
        const flat = on / b - back / a, up = d / a + d / b, l = Math.hypot(flat, up);
        const [nu, nv] = [(du * flat) / l, (dv * flat) / l];
        out.push({ x, y, z, n: [nu * s.dir[0] - nv * s.dir[1], nu * s.dir[1] + nv * s.dir[0], up / l], s });
      };
      const inside = (c: number, lo: number, hi: number) => c >= lo && c < hi;
      const U = [0, ...s.cutsU, s.len].filter((c) => inside(c, u0, u1)), V = [-s.wid / 2, ...s.cutsV, s.wid / 2].filter((c) => inside(c, v0, v1));
      // along every line where the height breaks, from its higher side
      const e = 0.03, d = 3;
      const along = (at: number[], lo: number, hi: number, cross: number[], h: (p: number, q: number) => number, put: (p: number, q: number, z: number, back: number, on: number) => void) => {
        const Q = cross.flatMap((c) => [c - e, c + e]);
        for (let q = Math.ceil(lo / EDGE_STEP) * EDGE_STEP; q < hi; q += EDGE_STEP) Q.push(q);
        for (const p of new Set(at)) for (const q of Q) {
          const l = h(p - e, q), r = h(p + e, q), z = Math.max(l, r);
          const back = z - h(p - d, q), on = z - h(p + d, q);
          if (back + on > 0.3) put(p + (r > l ? e : -e), q, z, back, on);
        }
      };
      along(U, v0, v1, V, H, (p, q, z, back, on) => keep(p, q, z, 1, 0, d, back, on));
      along(V, u0, u1, U, (p, q) => H(q, p), (p, q, z, back, on) => keep(q, p, z, 0, 1, d, back, on));
      // crests of logs, stones and ribs: wherever the ground bends down sharply on both sides
      for (let u = Math.ceil(u0 / EDGE_STEP) * EDGE_STEP; u < u1; u += EDGE_STEP) for (let v = Math.ceil(v0 / EDGE_STEP) * EDGE_STEP; v < v1; v += EDGE_STEP) {
        if (u <= 0 || u >= s.len || Math.abs(v) >= s.wid / 2) continue;
        const z = s.h(u, v);
        for (const [du, dv] of [[4, 0], [0, 4]]) {
          const l = H(u - du, v - dv), r = H(u + du, v + dv);
          if (Math.abs(z - l) > 5 || Math.abs(z - r) > 5 || z - (l + r) / 2 < 0.25) continue;
          keep(u, v, z, du / 4, dv / 4, 4, z - l, z - r);
          break;
        }
      }
    }
    return out;
  }
}
