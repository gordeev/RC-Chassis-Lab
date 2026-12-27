import type { BearingSpec, CustomBearingSize, ScrewSpec } from './types';

/**
 * Bought hardware catalog: metric fasteners and miniature ball bearings.
 *
 * Screws are DIN 912 socket cap heads (`cskD`/`cskH`: the DIN 7991 countersunk head). Hole diameters are for printed plastic:
 * `clearance` is a slide hole, `tap` is drilled to self-tap, `insertD` is the
 * hole for a heat-set insert. Bearings are radial miniature ball bearings with shields (ZZ / 2RS: bore d x
 * outer D x width B; an open one is often narrower), the sizes RC chassis actually fit.
 */

/** M1.6 … M4, ascending by nominal diameter. */
export const SCREWS: ScrewSpec[] = [
  { m: 1.6, clearance: 1.9, tap: 1.3, headD: 3.0, headH: 1.6, cskD: 3.0, cskH: 0.96, nutAF: 3.2, nutH: 1.3, insertD: 2.5, insertL: 3 },
  { m: 2, clearance: 2.4, tap: 1.7, headD: 3.8, headH: 2.0, cskD: 4.0, cskH: 1.2, nutAF: 4.0, nutH: 1.6, insertD: 3.2, insertL: 3 },
  { m: 2.5, clearance: 2.9, tap: 2.1, headD: 4.5, headH: 2.5, cskD: 5.0, cskH: 1.5, nutAF: 5.0, nutH: 2.0, insertD: 3.6, insertL: 4 },
  { m: 3, clearance: 3.4, tap: 2.6, headD: 5.5, headH: 3.0, cskD: 6.0, cskH: 1.7, nutAF: 5.5, nutH: 2.4, insertD: 4.0, insertL: 5 },
  { m: 4, clearance: 4.5, tap: 3.5, headD: 7.0, headH: 4.0, cskD: 8.0, cskH: 2.3, nutAF: 7.0, nutH: 3.2, insertD: 5.6, insertL: 6 },
];

/** Lengths screws are sold in, mm: with a head (DIN 912 and the like), countersunk (from under the head's face). */
export const SCREW_STOCK = [4, 5, 6, 8, 10, 12, 14, 16, 18, 20, 25, 30, 35, 40, 45, 50, 60];
export const CSK_STOCK = [4, 5, 6, 8, 10, 12, 14, 16, 20, 25, 30, 35, 40, 45, 50];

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

/** Heads a screw can be bought with (`Config.print.screwHead`). */
export const SCREW_HEADS = ['cap', 'button', 'pan', 'hex'] as const;
export type ScrewHead = (typeof SCREW_HEADS)[number];

/** A screw's head as bought and what turns it. */
export interface HeadSpec {
  /** outer diameter (a hex head: across its corners) and height; a countersunk or headless one stands no higher than its seat */
  d: number;
  h: number;
  name: string;
  /** hex key, cross-head driver, or a spanner / nut driver */
  tool: 'key' | 'driver' | 'spanner';
  size: string;
  /** radius of the tool where it goes in along the screw */
  toolR: number;
  /** a hex key's short arm from the head, and its long one */
  short: number;
  long: number;
}

// by nominal diameter: [head Ø, height] and the tool. A hex head's Ø is its size across the flats
const HEADS: Record<ScrewHead, Record<number, [number, number]>> = {
  cap: { 1.6: [3, 1.6], 2: [3.8, 2], 2.5: [4.5, 2.5], 3: [5.5, 3], 4: [7, 4] },
  button: { 1.6: [2.9, 0.9], 2: [3.5, 1.3], 2.5: [4.7, 1.5], 3: [5.7, 1.65], 4: [7.6, 2.2] },
  pan: { 1.6: [3.2, 1.3], 2: [4, 1.6], 2.5: [5, 2], 3: [6, 2.4], 4: [8, 3.1] },
  hex: { 1.6: [3.2, 1.1], 2: [4, 1.4], 2.5: [5, 1.7], 3: [5.5, 2], 4: [7, 2.8] },
};
const KEYS: Record<'cap' | 'button' | 'csk' | 'grub', Record<number, number>> = {
  cap: { 1.6: 1.5, 2: 1.5, 2.5: 2, 3: 2.5, 4: 3 },
  button: { 1.6: 0.9, 2: 1.3, 2.5: 1.5, 3: 2, 4: 2.5 },
  csk: { 1.6: 0.9, 2: 1.3, 2.5: 1.5, 3: 2, 4: 2.5 },
  grub: { 1.6: 0.7, 2: 0.9, 2.5: 1.3, 3: 1.5, 4: 2 },
};
const CROSS: Record<number, 0 | 1 | 2> = { 1.6: 0, 2: 1, 2.5: 1, 3: 1, 4: 2 };
/** hex key arms by size (ISO 2936, the longest) */
const KEY_ARMS: Record<number, [number, number]> = { 0.7: [7, 33], 0.9: [11, 33], 1.3: [13, 41], 1.5: [15.5, 46.5], 2: [18, 52], 2.5: [20.5, 58.5], 3: [23, 66] };

/** How much taller a self-locking nut (DIN 985) is than a plain one. */
export const lockNutExtra = (m: number): number => (m >= 4 ? 1.8 : 1.6);

/** The head of a screw M`m`: as chosen, or countersunk / headless where the joint needs it so. */
export function screwHead(m: number, kind: ScrewHead, form: 'head' | 'csk' | 'grub' = 'head'): HeadSpec {
  const sp = screwSpec(m);
  const n = (v: number) => String(v).replace('.', ',');
  const key = (k: number) => ({ tool: 'key' as const, size: n(k), toolR: 0.6 * k, short: KEY_ARMS[k][0], long: KEY_ARMS[k][1] });
  const cross = { tool: 'driver' as const, size: `PH${CROSS[sp.m]}`, toolR: [1.6, 2, 3.1][CROSS[sp.m]], short: 0, long: 0 };
  if (form === 'grub') return { d: 0, h: 0, name: 'Установочный винт (без головки)', ...key(KEYS.grub[sp.m]) };
  if (form === 'csk') {
    return kind === 'pan' || sp.m < 2
      ? { d: sp.cskD, h: 0, name: 'Винт DIN 965 (потайной, крестовой)', ...cross }
      : { d: sp.cskD, h: 0, name: 'Винт DIN 7991 (потайной, шестигранник)', ...key(KEYS.csk[sp.m]) };
  }
  const [d, h] = HEADS[kind][sp.m];
  if (kind === 'cap') return { d, h, name: 'Винт DIN 912 (шестигранник)', ...key(KEYS.cap[sp.m]) };
  if (kind === 'button') return { d, h, name: 'Винт ISO 7380 (полукруглая, шестигранник)', ...key(KEYS.button[sp.m]) };
  if (kind === 'pan') return { d, h, name: 'Винт DIN 7985 (крестовой)', ...cross };
  return { d: Math.round((d / Math.cos(Math.PI / 6)) * 100) / 100, h, name: 'Болт DIN 933 (под ключ)', tool: 'spanner', size: n(d), toolR: spannerR(d), short: 0, long: 0 };
}

/** Radius of a nut driver for a hex `af` across the flats. */
export const spannerR = (af: number): number => af / Math.sqrt(3) + 1;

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
