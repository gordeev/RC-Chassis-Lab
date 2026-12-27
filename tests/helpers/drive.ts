import { buildAssembly } from '../../src/assembly/build';
import type { Assembly } from '../../src/assembly/types';
import { partGrams } from '../../src/assembly/weight';
import { buildDriveModel, type DriveModel } from '../../src/drive/model';
import type { DrivePart } from '../../src/drive/rig';
import { DriveSim, IDLE, type DriveInput } from '../../src/drive/sim';
import { Terrain, type Station, type Zone } from '../../src/drive/terrain';
import type { MeshData } from '../../src/cad/evalManifold';
import type { ChassisType, Config } from '../../src/model/config';
import { PRESETS, VARIANTS, variantConfig } from '../../src/model/presets';
import { evalForTests } from './checkRun';

/** Every preset and variant: [type, variant id ('' = the preset), what the car's name is in a report]. */
export type Car = [ChassisType, string, string];
export const EVERY: Car[] = [
  ...PRESETS.map((p): Car => [p.id, '', p.id]),
  ...VARIANTS.map((v): Car => [v.type, v.id, `${v.type}/${v.id}`]),
];

export interface Ride { cfg: Config; asm: Assembly; model: DriveModel }
const made = new Map<string, Promise<Ride>>();

/** The parts as the test drive takes them. */
export const driveParts = (cfg: Config, asm: Assembly, meshes: Map<string, MeshData>): Map<string, DrivePart> => new Map(asm.parts.map((p) => {
  const m = meshes.get(p.id)!;
  return [p.id, { ...p, volume: m.volume, grams: partGrams(cfg, { ...p, volume: m.volume, area: m.area }), min: m.min, max: m.max, positions: m.positions, indices: m.indices }];
}));

export function ride(type: ChassisType, variant = '', change?: (c: Config) => void): Promise<Ride> {
  const make = async (): Promise<Ride> => {
    const cfg = variantConfig(type, variant);
    change?.(cfg);
    const asm = buildAssembly(cfg);
    const { meshes } = await evalForTests(asm);
    const parts = driveParts(cfg, asm, meshes);
    return { cfg, asm, model: buildDriveModel(cfg, asm, parts) };
  };
  if (change) return make();
  const key = `${type}/${variant}`;
  if (!made.has(key)) made.set(key, make());
  return made.get(key)!;
}

export const kmh = (v: number) => v * 0.0036;

export function run(sim: DriveSim, seconds: number, input: Partial<DriveInput> = {}, each?: (t: number) => void | false) {
  for (let t = 0; t < seconds; t += 0.02) {
    sim.advance(0.02, { ...IDLE, ...input });
    if (each?.(t) === false) return;
  }
}

/** Nothing in the state is NaN or gone to the moon. */
export function sane(sim: DriveSim): boolean {
  const o = sim.origin();
  return [...o, ...sim.matrix(), sim.vx, sim.vy, sim.vz, sim.ox, sim.oy, sim.oz, ...sim.gv, ...sim.travel].every(Number.isFinite) && Math.abs(o[2]) < 1500;
}

/** How a driver turns the wheel to stay on the middle line of the zone. */
export function holdLine(sim: DriveSim, st: Station, z: Zone): number {
  const o = sim.origin();
  const [, v] = Terrain.local(st, o[0], o[1]);
  const off = Math.sin(Math.atan2(st.dir[1], st.dir[0]) - sim.heading) - (v - (z.v0 + z.v1) / 2) / 300;
  return Math.max(-1, Math.min(1, 3 * off));
}

/** Drive at `speed` km/h at most straight over zone `label`; what came of it. */
export function attempt(model: DriveModel, ground: Terrain, label: string, speed: number, seconds: number): { ok: boolean; sim: DriveSim; stuck: string; time: number } {
  const st = ground.stations.find((s) => s.zones.some((z) => z.label === label))!;
  const z = st.zones.find((q) => q.label === label)!;
  const sim = new DriveSim(model, ground);
  const [x, y] = Terrain.world(st, z.u0 > 0 ? z.u0 - 60 : z.u0 - 180, (z.v0 + z.v1) / 2);
  sim.place(x, y, Math.atan2(st.dir[1], st.dir[0]));
  run(sim, 0.4);
  let stuck = '', time = seconds;
  run(sim, seconds, { throttle: 1, limit: Math.min(1, speed / kmh(model.topSpeed)) }, (t) => {
    const i = sim.info();
    if (i.passed.includes(label)) {
      time = t;
      return false;
    }
    if (i.stuck) {
      stuck = i.stuck.text;
      return t > 3 ? false : undefined;
    }
  });
  return { ok: sim.info().passed.includes(label), sim, stuck, time };
}
