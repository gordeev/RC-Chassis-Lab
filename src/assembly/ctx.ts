import type { S3, V3 } from '../cad/csg';
import { Tf } from '../cad/transform';
import type { Config } from '../model/config';
import type { BearingSpec } from '../model/catalog/types';
import { CSK_STOCK, SCREW_STOCK as STOCK, bearingLabel, lockNutExtra, screwHead, screwSpec } from '../model/catalog/hardware';
import type { MountHole } from '../parts/chassis';
import type { SteerKin } from './linkage';
import { bearingGrams } from './weight';
import type { Assembly, Block, BomItem, Dimension, Explain, Fixing, Instance, PartDef, SteerGroup, Warning } from './types';

/** Key of the warning that a tank's hull stands out of its tracks: the checks do not say it again. */
export const HULL_PROUD = 'proud:hull';

/** The stock length of a screw at least `len` long. */
export function stockScrew(len: number): number {
  return STOCK.find((s) => s >= len - 0.5) ?? Math.ceil(len / 5) * 5;
}

/** The longest stock screw not longer than `len`. */
export const stockWithin = (len: number): number => [...STOCK].reverse().find((s) => s <= len + 0.2) ?? STOCK[0];

export interface BoltOpts {
  nut?: 'lock' | 'plain';
  trap?: boolean;
  /** the nut lies against a wall and cannot turn */
  rest?: boolean;
  csk?: boolean;
  grub?: boolean;
  /** a pin: it sits in one part and slides in another */
  pin?: boolean;
  washer?: number;
  nutAt?: number;
  /** two nuts, one in each face of the part */
  twin?: boolean;
  drawn?: string[];
  into?: string[];
  /** the turning part it sits in: any side of it comes up to the tool */
  spins?: string;
  /** its stock length, when the joint does not decide it */
  len?: number;
  /** the parts list's note (`what` by default) */
  note?: string;
}

/** Mutable collector used while building one assembly. */
/** Shapes equal to 0.01 mm. */
function sameShape(a: S3, b: S3): boolean {
  const flat = (n: S3) => JSON.stringify(n, (_, v: unknown) => (typeof v === 'number' ? Math.round(v * 100) / 100 || 0 : v));
  return a === b || flat(a) === flat(b);
}

export class Ctx {
  readonly parts = new Map<string, PartDef>();
  readonly instances: Instance[] = [];
  private readonly bomMap = new Map<string, BomItem>();
  readonly warnings: Warning[] = [];
  readonly dims: Dimension[] = [];
  stats: Assembly['stats'] = { overall: [0, 0, 0], gearRatio: 1 };
  readonly allowed: [string, string][] = [];
  readonly explained: Explain[] = [];
  readonly steer: SteerGroup[] = [];
  readonly linkage: string[] = [];
  readonly rolling: string[] = [];
  readonly fixings: Fixing[] = [];
  /** g of bought parts that are not drawn */
  loose = 0;
  kin?: SteerKin;
  readonly poses: NonNullable<Assembly['poses']> = [];
  readonly blocks: Block[] = [];
  /** run once every part, the wheels included, stands in place */
  readonly after: (() => void)[] = [];

  constructor(readonly cfg: Config) {}

  /**
   * Register a part and return its id: the one it has already if the same shape was registered under it, a numbered
   * one for another shape (front and rear hangers of one rounded height are two parts, not one).
   */
  part(def: PartDef): string {
    let [id, name] = [def.id, def.name];
    for (let k = 2; ; k++) {
      const old = this.parts.get(id);
      if (!old) break;
      if (sameShape(old.node, def.node)) return id;
      id = `${def.id}-${k}`;
      name = `${def.name} (вид ${k})`;
    }
    const material = def.role === 'print' ? def.material ?? this.cfg.print.material : def.material;
    this.parts.set(id, { ...def, id, name, material });
    return id;
  }

  /** Place an instance; returns its index. */
  place(id: string, tf: Tf, explode?: V3): number {
    if (!this.parts.has(id)) throw new Error(`place: unknown part ${id}`);
    this.instances.push({ part: id, m: tf.m, ...(explode ? { explode: [explode[0], explode[1], explode[2]] } : {}) });
    return this.instances.length - 1;
  }

  /** Let the 3D view drag these instances as one block (no `range`: nowhere to go). */
  block(id: Block['id'], inst: number[], at: [number, number], range: Block['range'] | null, pinned = false, arm?: Block['arm']): void {
    if (range) this.blocks.push({ id, inst, at: [at[0], at[1]], range: { ...range }, pinned, ...(arm ? { arm } : {}) });
  }

  /**
   * A screw where it sits, recorded (see `Fixing`) and bought: the head's seat `b`; `a` is where the parts it holds
   * end and its nut begins, or how deep the hole it cuts its thread in lets it go. Its length is the stock one that
   * reaches through the nut, or the longest that fits the hole.
   */
  bolt(a: V3, b: V3, m: number, what: string, o: BoltOpts = {}): void {
    const sp = screwSpec(m);
    const grip = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const stock = o.csk ? CSK_STOCK : STOCK;
    const up = (need: number) => stock.find((l) => l >= need - 0.5) ?? Math.ceil(need / 5) * 5;
    const len = o.len
      ?? (o.nut ? up(grip + (o.trap ? 0 : sp.nutH + (o.nut === 'lock' ? lockNutExtra(m) : 0) + 0.5))
        : [...stock].reverse().find((l) => l <= grip + 0.2) ?? stock[0]);
    const tip = o.nut ? a : ([0, 1, 2].map((i) => b[i] + ((a[i] - b[i]) * len) / grip) as unknown as V3);
    this.fixings.push({
      a: [tip[0], tip[1], tip[2]], b: [b[0], b[1], b[2]], m, what, len,
      ...(o.nut ? { nut: o.nut } : {}), ...(o.trap ? { trap: true } : {}), ...(o.rest ? { rest: true } : {}), ...(o.csk ? { csk: true } : {}), ...(o.grub ? { grub: true } : {}),
      ...(o.drawn ? { drawn: o.drawn } : {}), ...(o.into ? { into: o.into } : {}), ...(o.spins ? { spins: o.spins } : {}), ...(o.pin ? { pin: true } : {}), ...(o.washer ? { washer: o.washer } : {}), ...(o.nutAt ? { nutAt: o.nutAt } : {}), ...(o.twin ? { twin: true } : {}),
    });
    const head = screwHead(m, this.cfg.print.screwHead, o.grub ? 'grub' : o.csk ? 'csk' : 'head');
    this.buy('hardware', head.name, `M${m}×${len}`, 1, undefined, o.note ?? what);
    if (o.nut) this.buy('hardware', o.nut === 'lock' ? 'Гайка самоконтрящаяся DIN 985' : 'Гайка DIN 934', `M${m}`, o.twin ? 2 : 1);
  }

  /** The screws through a plate (bottom at `z0`, `t` thick) into what stands on it (see `MountHole`). */
  boltPlate(holes: MountHole[], z0: number, t: number, what: string): void {
    for (const h of holes) {
      if (h.elsewhere) continue;
      const bot = z0 - (h.below ?? 0);
      const o: BoltOpts = { ...(h.csk ? { csk: true } : {}), ...(h.rest ? { rest: true } : {}), ...(h.note ? { note: h.note } : {}) };
      if (h.up) this.bolt([h.x, h.y, z0 + t + (h.seat ?? 6)], [h.x, h.y, bot], h.m, what, o);
      else {
        const top: V3 = [h.x, h.y, z0 + t + (h.seat ?? 3)];
        const under: V3 = [h.x, h.y, bot];
        this.bolt(h.flip ? top : under, h.flip ? under : top, h.m, what, { ...o, nut: 'lock' });
      }
    }
  }

  /** Declare that parts `a` and each of `others` touch by design (no clash report). */
  allow(a: string, ...others: string[]): void {
    for (const b of others) this.allowed.push([a, b]);
  }

  /** Purchased item; same category+name+spec lines are merged. */
  buy(category: BomItem['category'], name: string, spec: string, qty: number, unit?: string, note?: string): void {
    if (!(qty > 0)) return;
    const key = `${category}|${name}|${spec}|${unit ?? ''}`;
    const cur = this.bomMap.get(key);
    if (cur) cur.qty += qty;
    else this.bomMap.set(key, { category, name, spec, qty, ...(unit ? { unit } : {}), ...(note ? { note } : {}) });
  }

  /** Ball bearings: in the parts list and on the scales, not in the picture. */
  bearings(b: BearingSpec, qty: number, note: string): void {
    this.buy('hardware', 'Подшипник', bearingLabel(b), qty, undefined, note);
    this.loose += Math.max(0, qty) * bearingGrams(b);
  }

  /** `paths`: config parameters that fix the problem (the panel marks them) */
  /** If parts `a` and `b` (id prefixes) clash, this is why and these settings fix it. */
  explain(a: string[], b: string[], why: string, ...paths: string[]): void {
    this.explained.push({ a, b, why, paths });
  }

  warn(level: Warning['level'], msg: string, ...paths: string[]): void {
    if (!this.warnings.some((w) => w.msg === msg)) this.warnings.push(paths.length ? { level, msg, paths } : { level, msg });
  }

  /** `warn` with a stable `key`: the same problem across config changes even when its wording changes */
  warnKeyed(key: string, level: Warning['level'], msg: string, ...paths: string[]): void {
    this.warn(level, msg, ...paths);
    const w = this.warnings.find((x) => x.msg === msg);
    if (w) w.key = key;
  }

  dim(label: string, a: V3, b: V3): void {
    this.dims.push({ label, a: [a[0], a[1], a[2]], b: [b[0], b[1], b[2]], value: Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) });
  }

  get bom(): BomItem[] {
    const order: BomItem['category'][] = ['electronics', 'drivetrain', 'hardware', 'material', 'printed'];
    return [...this.bomMap.values()].sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category) || a.name.localeCompare(b.name));
  }
}

export const T = () => Tf.of();
