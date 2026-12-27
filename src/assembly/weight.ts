import type { BearingSpec, BoardSpec } from '../model/catalog/types';
import { lockNutExtra, screwHead, screwSpec, type ScrewHead } from '../model/catalog/hardware';
import type { Config } from '../model/config';
import type { Assembly, Fixing, PartDef, VehicleWeight } from './types';

/**
 * What everything weighs, g: printed parts from their shape, bought ones from the catalogue, screws and nuts where
 * they sit. The panels and the test drive both read it. Wires, straps and grease are not in it.
 */

const DENSITY: Record<string, number> = { PLA: 1.24, PETG: 1.27, ABS: 1.04, ASA: 1.07, TPU: 1.21 };
/** Solid skin of a print, mm: 2–3 perimeters, 4–5 layers of bottom and top; and the infill inside it. */
const SKIN = 1;
const INFILL = 0.2;
const STEEL = 7.85;
/** g/cm³ of the mock-ups of bought parts without a mass of their own */
const BOUGHT: Record<string, number> = { steel: STEEL, alu: 2.7, brass: 8.5, pcb: 1.6, motor: 4, battery: 2.2, servo: 1.6, dark: 1.3, rubber: 1.2, tpu: 1.2 };

const disc = (d: number): number => (Math.PI / 4) * d * d;

/** A part as the scales need it: its definition and the volume (mm³) and surface (mm²) of its mesh. */
export type WeighedPart = Pick<PartDef, 'id' | 'role' | 'finish' | 'material'> & { volume: number; area: number };

export function printGrams(p: { volume: number; area: number; material?: string }): number {
  const skin = Math.min(p.volume, p.area * SKIN);
  return ((skin + INFILL * (p.volume - skin)) * (DENSITY[p.material ?? 'PLA'] ?? 1.2)) / 1000;
}

/** A board: weighed, or by its size (a speed controller is a heavier brick than a bare board). */
export const boardGrams = (b: BoardSpec): number => b.mass ?? (b.l * b.w * b.h * (b.role === 'esc' ? 1.5 : 0.7)) / 1000;

export const batteryGrams = (b: Config['battery']): number => b.mass * (b.kind === 'cyl' ? b.series * b.parallel : 1);

/** A shielded ball bearing: two thirds of the ring is steel. */
export const bearingGrams = (b: BearingSpec): number => ((disc(b.D) - disc(b.d)) * b.B * 0.68 * STEEL) / 1000;

/** One instance of a part. */
export function partGrams(cfg: Config, p: WeighedPart): number {
  if (p.role === 'print') return printGrams(p);
  if (p.id === 'motor') return cfg.motor.mass;
  if (p.id === 'servo') return cfg.servo.mass;
  if (p.id === 'linear-actuator') return cfg.linear.mass;
  if (p.id === 'battery') return batteryGrams(cfg.battery);
  const board = cfg.boards.find((b) => p.id === `board-${b.id}`);
  if (board) return boardGrams(board);
  return (p.volume * (BOUGHT[p.finish] ?? 1.3)) / 1000;
}

/** A screw with its nuts. */
export function screwGrams(f: Fixing, kind: ScrewHead): number {
  const sp = screwSpec(f.m);
  const head = screwHead(f.m, kind, f.grub ? 'grub' : f.csk ? 'csk' : 'head');
  // (a thread leaves about 0.85 of the full shank, a recess as much of the head)
  let v = 0.85 * disc(f.m) * f.len;
  if (f.csk) v += (sp.cskH * (disc(sp.cskD) + disc(Math.sqrt(sp.cskD * f.m)) + disc(f.m))) / 3 - sp.cskH * disc(f.m);
  else if (!f.grub) v += 0.85 * disc(head.d) * head.h;
  if (f.nut) v += (f.twin ? 2 : 1) * (0.866 * sp.nutAF ** 2 - disc(f.m)) * (sp.nutH + (f.nut === 'lock' ? 0.5 * lockNutExtra(f.m) : 0));
  return (v * STEEL) / 1000;
}

/** Every screw that is not among the drawn parts: its weight and where it is. */
export function screwWeights(asm: Pick<Assembly, 'fixings' | 'screwHead'>): { g: number; at: [number, number, number] }[] {
  return (asm.fixings ?? []).filter((f) => !f.drawn?.length).map((f) => ({
    g: screwGrams(f, asm.screwHead ?? 'cap'),
    at: [(f.a[0] + f.b[0]) / 2, (f.a[1] + f.b[1]) / 2, (f.a[2] + f.b[2]) / 2],
  }));
}

/** The whole vehicle, ready to drive; `grams`: one instance of each part. */
export function weigh(asm: Pick<Assembly, 'instances' | 'fixings' | 'screwHead' | 'loose'>, parts: Iterable<Pick<PartDef, 'id' | 'role'>>, grams: (id: string) => number): VehicleWeight {
  const role = new Map([...parts].map((p) => [p.id, p.role]));
  const w: VehicleWeight = { total: 0, print: 0, battery: 0, motors: 0, servo: 0, boards: 0, metal: 0 };
  for (const { part } of asm.instances) {
    const kind = role.get(part) === 'print' ? 'print'
      : part === 'battery' ? 'battery'
        : part === 'motor' ? 'motors'
          : part.startsWith('servo') || part.startsWith('linear-') ? 'servo'
            : part.startsWith('board-') ? 'boards' : 'metal';
    w[kind] += grams(part);
  }
  w.metal += screwWeights(asm).reduce((s, q) => s + q.g, 0) + (asm.loose ?? 0);
  w.total = w.print + w.battery + w.motors + w.servo + w.boards + w.metal;
  return w;
}

/** «пластик 244, аккумулятор 92, …»: what the sum is made of, the heavy first. */
export function weightText(w: VehicleWeight): string {
  const names: [keyof VehicleWeight, string][] = [['print', 'пластик'], ['battery', 'аккумулятор'], ['motors', 'моторы'], ['boards', 'платы'], ['servo', 'рулевой привод'], ['metal', 'винты, оси и подшипники']];
  return names.filter(([k]) => w[k] >= 0.5).sort((a, b) => w[b[0]] - w[a[0]]).map(([k, n]) => `${n} ${Math.round(w[k])}`).join(', ') + '; без проводов';
}
