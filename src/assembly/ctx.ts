import type { V3 } from '../cad/csg';
import { Tf } from '../cad/transform';
import type { Config } from '../model/config';
import type { SteerKin } from './linkage';
import type { Assembly, BomItem, Dimension, Explain, Instance, PartDef, SteerGroup, Warning } from './types';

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
  kin?: SteerKin;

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
    const stock = [4, 5, 6, 8, 10, 12, 14, 16, 18, 20, 25, 30, 35, 40, 45, 50, 60];
    const l = stock.find((s) => s >= len - 0.5) ?? Math.ceil(len / 5) * 5;
    this.buy('hardware', 'Винт DIN 912 (шестигранник)', `M${m}×${l}`, qty, undefined, note);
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
