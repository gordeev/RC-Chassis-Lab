import { mul } from '../../src/cad/transform';
import { buildAssembly } from '../../src/assembly/build';
import { buildDriveModel } from '../../src/drive/model';
import { poseRig, type DrivePart } from '../../src/drive/rig';
import { DriveSim, IDLE } from '../../src/drive/sim';
import { Terrain } from '../../src/drive/terrain';
import type { ChassisType } from '../../src/model/config';
import { variantConfig } from '../../src/model/presets';
import { evalForTests } from './checkRun';

/** Points of a part's surface, one per 5 mm. */
function skin(p: DrivePart): number[][] {
  const seen = new Map<string, number[]>();
  const P = p.positions, I = p.indices;
  const at = (i: number) => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
  for (let t = 0; t < I.length; t += 3) {
    const [a, b, c] = [at(I[t]), at(I[t + 1]), at(I[t + 2])];
    const d = (p1: number[], p2: number[]) => Math.hypot(p1[0] - p2[0], p1[1] - p2[1], p1[2] - p2[2]);
    const n = Math.max(1, Math.min(60, Math.ceil(Math.max(d(a, b), d(b, c), d(a, c)) / 5)));
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
      const q = [0, 1, 2].map((k) => (a[k] * i + b[k] * j + c[k] * (n - i - j)) / n);
      const key = q.map((v) => Math.round(v / 5)).join();
      if (!seen.has(key)) seen.set(key, q);
    }
  }
  return [...seen.values()];
}

/**
 * Drives a vehicle at each of the stretches `zones`, askew by `yaw`, and measures with the parts' own meshes how
 * deep the deepest one goes into the ground (the short way out of it). Belts are left out: the picture draws them.
 */
export async function depths(type: ChassisType, variant: string, zones: string[], yaw = 0.5): Promise<{ zone: string; part: string; deep: number }[]> {
  const cfg = variantConfig(type, variant);
  const asm = buildAssembly(cfg);
  const { meshes } = await evalForTests(asm);
  const parts = new Map(asm.parts.map((p) => {
    const m = meshes.get(p.id)!;
    return [p.id, { ...p, volume: m.volume, min: m.min, max: m.max, positions: m.positions, indices: m.indices } as DrivePart];
  }));
  const m = buildDriveModel(cfg, asm, parts);
  const skins = new Map([...parts].map(([id, p]) => [id, skin(p)]));
  const belts = new Set(m.rig.loops.flatMap((l) => l.belts));
  const g = new Terrain();
  const rose = Array.from({ length: 12 }, (_, i) => [Math.cos((i * Math.PI) / 6), Math.sin((i * Math.PI) / 6)]);
  return zones.map((label) => {
    const st = g.stations.find((q) => q.zones.some((z) => z.label === label))!, z = st.zones.find((q) => q.label === label)!;
    const sim = new DriveSim(m, g);
    sim.place(...Terrain.world(st, z.u0 - 60, (z.v0 + z.v1) / 2), Math.atan2(st.dir[1], st.dir[0]) + yaw);
    const cache = { deg: 0, pose: new Map<number, number[]>() };
    const worst = { zone: label, part: '', deep: 0 };
    for (let i = 1; i <= 240; i++) {
      sim.advance(0.02, { ...IDLE, throttle: i > 15 ? 1 : 0, limit: 0.4 });
      if (i % 20) continue;
      const moves = poseRig(m.rig, m.rollers, { steer: sim.steer, q: sim.travel, path: sim.path }, cache);
      const M = sim.matrix();
      asm.instances.forEach((q, k) => {
        if (belts.has(k)) return;
        const mv = moves.get(k);
        const W = mul(M, mv ? mul(mv, q.m) : q.m);
        for (const [x, y, h] of skins.get(q.part)!) {
          const Z = W[2] * x + W[6] * y + W[10] * h + W[14];
          if (Z > 160) continue;
          const X = W[0] * x + W[4] * y + W[8] * h + W[12], Y = W[1] * x + W[5] * y + W[9] * h + W[13];
          let d = g.height(X, Y) - Z;
          if (d <= worst.deep) continue;
          for (let r = 1; r < d; r++) if (rose.some(([dx, dy]) => g.height(X + dx * r, Y + dy * r) < Z)) d = r;
          if (d > worst.deep) Object.assign(worst, { deep: d, part: parts.get(q.part)!.name });
        }
      });
    }
    return worst;
  });
}
