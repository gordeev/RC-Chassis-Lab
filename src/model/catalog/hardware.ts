import type { BearingSpec, CustomBearingSize, ScrewSpec } from './types';

/**
 * Bought hardware catalog: metric fasteners and miniature ball bearings.
 *
 * Screws are DIN 912 socket cap heads (`cskD`/`cskH`: the DIN 7991 countersunk head). Hole diameters are for printed plastic:
 * `clearance` is a slide hole, `tap` is drilled to self-tap, `insertD` is the
 * hole for a heat-set insert. Bearings are open radial miniature ball bearings
 * (bore d x outer D x width B), the sizes RC chassis actually fit.
 */

/** M1.6 … M4, ascending by nominal diameter. */
export const SCREWS: ScrewSpec[] = [
  { m: 1.6, clearance: 1.9, tap: 1.3, headD: 3.0, headH: 1.6, cskD: 3.0, cskH: 0.96, nutAF: 3.2, nutH: 1.3, insertD: 2.5, insertL: 3 },
  { m: 2, clearance: 2.4, tap: 1.7, headD: 3.8, headH: 2.0, cskD: 4.0, cskH: 1.2, nutAF: 4.0, nutH: 1.6, insertD: 3.2, insertL: 3 },
  { m: 2.5, clearance: 2.9, tap: 2.1, headD: 4.5, headH: 2.5, cskD: 5.0, cskH: 1.5, nutAF: 5.0, nutH: 2.0, insertD: 3.6, insertL: 4 },
  { m: 3, clearance: 3.4, tap: 2.6, headD: 5.5, headH: 3.0, cskD: 6.0, cskH: 1.7, nutAF: 5.5, nutH: 2.4, insertD: 4.0, insertL: 5 },
  { m: 4, clearance: 4.5, tap: 3.5, headD: 7.0, headH: 4.0, cskD: 8.0, cskH: 2.3, nutAF: 7.0, nutH: 3.2, insertD: 5.6, insertL: 6 },
];

/** Grouped by bore (1 … 7), light series first within a bore. Bores 1…2 take bicycle spokes as axles. */
export const BEARINGS: BearingSpec[] = [
  { id: '681', d: 1, D: 3, B: 1 },
  { id: '681X', d: 1.5, D: 4, B: 2 },
  { id: '691X', d: 1.5, D: 5, B: 2.6 },
  { id: 'MR52', d: 2, D: 5, B: 2.5 },
  { id: '692', d: 2, D: 6, B: 3 },
  { id: 'MR62', d: 2, D: 6, B: 2.5 },
  { id: 'MR63', d: 3, D: 6, B: 2.5 },
  { id: '683', d: 3, D: 7, B: 3 },
  { id: '693', d: 3, D: 8, B: 4 },
  { id: '623', d: 3, D: 10, B: 4 },
  { id: 'MR74', d: 4, D: 7, B: 2.5 },
  { id: 'MR84', d: 4, D: 8, B: 3 },
  { id: 'MR104', d: 4, D: 10, B: 4 },
  { id: '624', d: 4, D: 13, B: 5 },
  { id: 'MR85', d: 5, D: 8, B: 2.5 },
  { id: 'MR105', d: 5, D: 10, B: 4 },
  { id: '685', d: 5, D: 11, B: 5 },
  { id: '625', d: 5, D: 16, B: 5 },
  { id: 'MR106', d: 6, D: 10, B: 3 },
  { id: '686', d: 6, D: 13, B: 5 },
  { id: '626', d: 6, D: 19, B: 6 },
  { id: '687', d: 7, D: 14, B: 5 },
  { id: '697', d: 7, D: 17, B: 5 },
  { id: '627', d: 7, D: 22, B: 7 },
];

/**
 * A bought bearing kit the user owns: the subset of catalogue ids on its shelves.
 * Automatic bearing selection can be limited to it (`Config.print.bearingKit`).
 */
export const BEARING_KITS: { id: string; name: string; ids: string[] }[] = [
  { id: 'kit42', name: 'Набор 42 шт.: 623, 627, 693, 685, 624, 687', ids: ['623', '627', '693', '685', '624', '687'] },
];

/** First choice per axle/shaft diameter (matches `Config.drive.axleD`). */
const SHAFT_DEFAULTS: Record<number, string> = { 1.5: '681X', 2: 'MR52', 3: '693', 4: 'MR104', 5: 'MR105', 6: '686', 7: '687' };

/** Guard against float noise in requested diameters coming from UI arithmetic. */
const EPS = 1e-9;

const SCREWS_BY_M = [...SCREWS].sort((a, b) => a.m - b.m);
const BEARINGS_BY_SIZE = [...BEARINGS].sort((a, b) => a.d - b.d || a.D - b.D || a.B - b.B);
const BEARINGS_BY_ID = new Map<string, BearingSpec>(BEARINGS.map((b) => [b.id, b]));
const KIT_IDS = new Map<string, Set<string>>(BEARING_KITS.map((k) => [k.id, new Set(k.ids)]));

/** Screw for a nominal size: exact match, else the nearest larger, else the largest. */
export function screwSpec(m: number): ScrewSpec {
  for (const s of SCREWS_BY_M) if (s.m >= m - EPS) return s;
  return SCREWS_BY_M[SCREWS_BY_M.length - 1];
}

/** Bearing by catalogue id, e.g. "MR105"; undefined for unknown ids. */
export function bearing(id: string): BearingSpec | undefined {
  return BEARINGS_BY_ID.get(id);
}

/**
 * Bearing to use on a shaft of diameter `d`: the catalog default for standard
 * shafts, else the smallest bearing that still fits the shaft, else the largest bore.
 */
export function bearingForShaft(d: number): BearingSpec {
  const def = SHAFT_DEFAULTS[d];
  if (def !== undefined) {
    const b = BEARINGS_BY_ID.get(def);
    if (b) return b;
  }
  for (const b of BEARINGS_BY_SIZE) if (b.d >= d - EPS) return b;
  return BEARINGS_BY_SIZE[BEARINGS_BY_SIZE.length - 1];
}

/**
 * Bore the axle of diameter `axleD` runs in: a spoke axle (1.7 mm) sits in the
 * 2 mm bore `bearingForShaft` picks for it, so bore-based rules use this, not `axleD`.
 */
export function bearingBore(axleD: number): number {
  return bearingForShaft(axleD).d;
}

/**
 * Bearing for a shaft of diameter `d` when the automatic choice must come from kit `kit`:
 * among the kit's bearings of the bore `bearingBore(d)` runs in (i.e. same bore as the
 * automatic choice), the lightest one (smallest outer, then width). `kit` "" or an unknown
 * kit ignores the kit and {@link bearingForShaft} answers; so does a bore the kit has no shelf for.
 */
export function bearingForShaftKit(d: number, kit: string): BearingSpec {
  const ids = KIT_IDS.get(kit);
  if (!ids) return bearingForShaft(d);
  const bore = bearingBore(d);
  // BEARINGS_BY_SIZE is sorted by bore, then outer, then width: the first hit is the lightest
  for (const b of BEARINGS_BY_SIZE) if (ids.has(b.id) && Math.abs(b.d - bore) < EPS) return b;
  return bearingForShaft(d);
}

/**
 * Wheel-hub bearing: the user's catalogue choice `id` when its bore is the bore
 * an axle of `axleD` runs in, else the automatic choice for that shaft.
 * `id` "" is "Авто" (from the bearing kit `kit` when set), `id` "custom" is the hand-typed size `custom` (id "custom", its own d/D/B).
 */
export function wheelBearingFor(id: string, axleD: number, custom?: CustomBearingSize, kit = ''): BearingSpec {
  if (id === 'custom' && custom) return { id: 'custom', d: custom.d, D: custom.D, B: custom.B };
  const b = id === '' ? undefined : BEARINGS_BY_ID.get(id);
  if (b && Math.abs(b.d - bearingBore(axleD)) < EPS) return b;
  return bearingForShaftKit(axleD, kit);
}

/** Shop label, e.g. "MR105 5×10×4" (× = U+00D7). */
export function bearingLabel(b: BearingSpec): string {
  return `${b.id} ${b.d}×${b.D}×${b.B}`;
}
