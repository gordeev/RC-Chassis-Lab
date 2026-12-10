import { buildAssembly } from '../../src/assembly/build';
import { checkAssembly, type CheckResult } from '../../src/assembly/check';
import type { Assembly } from '../../src/assembly/types';
import { makeCheckOps } from '../../src/cad/checkOps';
import { ManifoldEvaluator, loadManifold, type MeshData } from '../../src/cad/evalManifold';
import type { Config } from '../../src/model/config';

let ev: ManifoldEvaluator | null = null;

export async function runChecks(cfg: Config): Promise<{ asm: Assembly; res: CheckResult; meshes: Map<string, MeshData> }> {
  ev ??= new ManifoldEvaluator(await loadManifold());
  const asm = buildAssembly(cfg);
  const meshes = new Map<string, MeshData>();
  for (const p of asm.parts) meshes.set(p.id, ev.toMesh(p.node));
  const res = checkAssembly(asm, makeCheckOps(ev, asm, meshes), { clearance: cfg.body.clearance, maxAngle: cfg.steering.kind !== 'skid' ? cfg.steering.maxAngle : null, withMeshes: false });
  return { asm, res, meshes };
}

/** Preview meshes of every part, with the shared test evaluator. */
export async function evalForTests(asm: Assembly): Promise<{ ev: ManifoldEvaluator; meshes: Map<string, MeshData> }> {
  ev ??= new ManifoldEvaluator(await loadManifold());
  const meshes = new Map<string, MeshData>();
  for (const p of asm.parts) meshes.set(p.id, ev.toMesh(p.node));
  return { ev, meshes };
}

export function describe(asm: Assembly, res: CheckResult): string {
  const name = new Map(asm.parts.map((p) => [p.id, p.id]));
  const pairs = new Map<string, number>();
  for (const c of res.clashes) {
    const k = [name.get(c.a), name.get(c.b)].sort().join(' x ');
    pairs.set(k, Math.max(pairs.get(k) ?? 0, c.volume));
  }
  const lines = [...pairs].map(([k, v]) => `  clash ${k}: ${v.toFixed(1)}`);
  if (res.steer) lines.push(`  steer L ${res.steer.left} (${res.steer.blockLeft ?? '-'}) R ${res.steer.right} (${res.steer.blockRight ?? '-'}) of ${res.steer.wanted}`);
  if (res.ground) lines.push(`  ground ${res.ground.z.toFixed(1)} under ${res.ground.part}`);
  for (const w of [...asm.warnings, ...res.warnings]) if (w.level !== 'info') lines.push(`  ${w.level}: ${w.msg}`);
  return lines.join('\n');
}
