import type { V3 } from '../cad/csg';
import { Tf } from '../cad/transform';
import type { Config } from '../model/config';
import { screwSpec } from '../model/catalog/hardware';
import type { MountHole } from '../parts/chassis';
import type { SteerKin } from './linkage';
import type { Assembly, Block, BomItem, Dimension, Explain, Fixing, Instance, PartDef, SteerGroup, Warning } from './types';

/** A DIN 985 lock nut is this much taller than a plain one (DIN 934). */
export const LOCK_NUT_EXTRA = 1.6;

/** Key of the warning that a tank's hull stands out of its tracks: the checks do not say it again. */
export const HULL_PROUD = 'proud:hull';

/** The stock length of a socket cap screw (DIN 912) at least `len` long. */
export function stockScrew(len: number): number {
  return [4, 5, 6, 8, 10, 12, 14, 16, 18, 20, 25, 30, 35, 40, 45, 50, 60].find((s) => s >= len - 0.5) ?? Math.ceil(len / 5) * 5;
}

/** Mutable collector used while building one assembly. */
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
  kin?: SteerKin;
  readonly poses: NonNullable<Assembly['poses']> = [];
  readonly blocks: Block[] = [];
  /** run once every part, the wheels included, stands in place */
  readonly after: (() => void)[] = [];

  constructor(readonly cfg: Config) {}

  /** Register a part (first registration of an id wins) and return its id. */
  part(def: PartDef): string {
    if (!this.parts.has(def.id)) {
      const material = def.role === 'print' ? def.material ?? this.cfg.print.material : def.material;
      this.parts.set(def.id, { ...def, material });
    }
    return def.id;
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

  /** Record a screw: tip `a`, head seat `b` (see `Fixing`). */
  fix(a: V3, b: V3, m: number, what: string, o: { nut?: boolean; trap?: boolean; csk?: boolean; drawn?: string[] } = {}): void {
    this.fixings.push({ a: [a[0], a[1], a[2]], b: [b[0], b[1], b[2]], m, what, ...(o.nut ? { nut: true } : {}), ...(o.trap ? { trap: true } : {}), ...(o.csk ? { csk: true } : {}), ...(o.drawn ? { drawn: o.drawn } : {}) });
  }

  /**
   * The screws through a plate (bottom at `z0`, `t` thick) into what stands on it (see `MountHole`):
   * recorded, and bought here with their nuts, each as long as its stack.
   */
  fixPlate(holes: MountHole[], z0: number, t: number, what: string): void {
    const nuts = new Map<number, number>();
    const screws = new Map<string, { m: number; len: number; csk: boolean; note?: string; n: number }>();
    for (const h of holes) {
      const sp = screwSpec(h.m);
      const below = h.below ?? 0;
      const bot = z0 - below;
      let len: number;
      if (h.up) {
        this.fix([h.x, h.y, z0 + t + 2], [h.x, h.y, bot], h.m, what);
        len = below + t + Math.min(h.seat ?? 6, Math.max(4, 1.5 * h.m));
      } else {
        const seat = h.seat ?? 3;
        const top: V3 = [h.x, h.y, z0 + t + seat];
        const under: V3 = [h.x, h.y, bot];
        if (h.flip) this.fix(top, under, h.m, what, { nut: true, csk: !!h.csk });
        else this.fix(under, top, h.m, what, { nut: true, csk: !!h.csk });
        nuts.set(h.m, (nuts.get(h.m) ?? 0) + 1);
        len = below + t + seat + sp.nutH + LOCK_NUT_EXTRA + 0.5;
      }
      const key = `${h.m}|${!!h.csk}|${Math.ceil(len)}|${h.note ?? ''}`;
      const cur = screws.get(key);
      if (cur) cur.n++;
      else screws.set(key, { m: h.m, len, csk: !!h.csk, ...(h.note ? { note: h.note } : {}), n: 1 });
    }
    for (const sc of screws.values()) (sc.csk ? this.screwCsk : this.screw).call(this, sc.m, sc.len, sc.n, sc.note);
    for (const [m, n] of nuts) this.nut(m, n);
  }

  /** Countersunk socket screw (DIN 7991), length rounded up to a stock length. */
  screwCsk(m: number, len: number, qty: number, note?: string): void {
    const stock = [6, 8, 10, 12, 14, 16, 20, 25, 30];
    const l = stock.find((s) => s >= len - 0.5) ?? Math.ceil(len / 5) * 5;
    this.buy('hardware', 'Винт DIN 7991 (потайной, шестигранник)', `M${m}×${l}`, qty, undefined, note);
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

  /** Socket cap screw, length rounded up to a stock length. */
  screw(m: number, len: number, qty: number, note?: string): void {
    this.buy('hardware', 'Винт DIN 912 (шестигранник)', `M${m}×${stockScrew(len)}`, qty, undefined, note);
  }

  nut(m: number, qty: number, lock = true): void {
    this.buy('hardware', lock ? 'Гайка самоконтрящаяся DIN 985' : 'Гайка DIN 934', `M${m}`, qty);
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
