/// <reference lib="webworker" />
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { buildAssembly } from '../assembly/build';
import { checkAssembly, poseClashes, steerPose } from '../assembly/check';
import { findRemedies, problemKey } from '../assembly/remedies';
import { makeCheckOps } from '../cad/checkOps';
import type { Assembly, Warning } from '../assembly/types';
import { partGrams, weigh } from '../assembly/weight';
import { hashNode } from '../cad/csg';
import { ManifoldEvaluator, QUALITY_EXPORT, QUALITY_PREVIEW, loadManifold, type MeshData } from '../cad/evalManifold';
import { exportFile } from '../export/files';
import type { Config } from '../model/config';
import type { ClashPayload, FromWorker, MeshPayload, PartMeta, ToWorker } from './protocol';

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: FromWorker, transfer: Transferable[] = []) => ctx.postMessage(m, transfer);

const caches = { preview: new Map<string, MeshData>(), export: new Map<string, MeshData>() };
const MAX_CACHE = 400;

async function evaluator(kind: 'preview' | 'export') {
  const w = await loadManifold(() => wasmUrl);
  return new ManifoldEvaluator(w, kind === 'preview' ? QUALITY_PREVIEW : QUALITY_EXPORT);
}

function trim(cache: Map<string, MeshData>) {
  while (cache.size > MAX_CACHE) {
    const k = cache.keys().next().value as string;
    cache.delete(k);
  }
}

export async function evalAll(asm: Assembly, kind: 'preview' | 'export', onProgress?: (d: number, t: number) => void, hashes?: Map<string, string>): Promise<Map<string, MeshData>> {
  const ev = await evaluator(kind);
  const cache = caches[kind];
  const out = new Map<string, MeshData>();
  let i = 0;
  for (const p of asm.parts) {
    const h = hashNode(p.node);
    hashes?.set(p.id, h);
    let m = cache.get(h);
    if (!m) {
      try {
        m = ev.toMesh(p.node);
      } catch (e) {
        m = { positions: new Float32Array(), indices: new Uint32Array(), volume: 0, area: 0, min: [0, 0, 0], max: [0, 0, 0], tris: 0 };
        asm.warnings.push({ level: 'error', msg: `Деталь «${p.name}» не построилась: ${(e as Error).message}` });
      }
      cache.set(h, m);
    } else {
      cache.delete(h);
      cache.set(h, m);
    }
    out.set(p.id, m);
    onProgress?.(++i, asm.parts.length);
  }
  trim(cache);
  return out;
}

function fitsBed(m: MeshData, c: Config): boolean {
  const sx = m.max[0] - m.min[0];
  const sy = m.max[1] - m.min[1];
  const sz = m.max[2] - m.min[2];
  const { bedX, bedY, bedZ } = c.print;
  if (sz > bedZ) return false;
  // footprint may be turned on the bed: try every degree of rotation
  for (let deg = 0; deg <= 90; deg++) {
    const a = (deg * Math.PI) / 180;
    const c = Math.cos(a);
    const s = Math.sin(a);
    if (sx * c + sy * s <= bedX && sx * s + sy * c <= bedY) return true;
  }
  return false;
}

/** Overall size of the placed assembly from each instance's transformed mesh box. */
/** Grams of one of each part; the vehicle's sum goes into the stats. */
function weighAll(asm: Assembly, cfg: Config, meshes: Map<string, MeshData>): Map<string, number> {
  const grams = new Map(asm.parts.map((p) => [p.id, partGrams(cfg, { ...p, volume: meshes.get(p.id)!.volume, area: meshes.get(p.id)!.area })]));
  asm.stats.weight = weigh(asm, asm.parts, (id) => grams.get(id) ?? 0);
  return grams;
}

function measure(asm: Assembly, meshes: Map<string, MeshData>): void {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const inst of asm.instances) {
    const m = meshes.get(inst.part);
    if (!m || !m.tris) continue;
    const e = inst.m;
    for (let k = 0; k < 8; k++) {
      const x = k & 1 ? m.max[0] : m.min[0];
      const y = k & 2 ? m.max[1] : m.min[1];
      const z = k & 4 ? m.max[2] : m.min[2];
      const p = [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]];
      for (let i = 0; i < 3; i++) {
        lo[i] = Math.min(lo[i], p[i]);
        hi[i] = Math.max(hi[i], p[i]);
      }
    }
  }
  if (Number.isFinite(lo[0])) asm.stats.overall = [Math.round(hi[0] - lo[0]), Math.round(hi[1] - lo[1]), Math.round(hi[2] - Math.max(0, lo[2]))];
}

let latestBuild = 0;
let checkEv: ManifoldEvaluator | null = null;
/** the last build on screen: the steering preview poses it */
let shown: { seq: number; cfg: Config; asm: Assembly; meshes: Map<string, MeshData> } | null = null;

async function handleSteer(seq: number, build: number, deg: number) {
  if (!shown || shown.seq !== build) return;
  const { cfg, asm, meshes } = shown;
  checkEv ??= await evaluator('preview');
  const pose = steerPose(asm, deg, { wheelbase: cfg.body.wheelbase, ackermann: cfg.steering.ackermann });
  const found = Math.abs(deg) < 0.01 ? [] : poseClashes(asm, makeCheckOps(checkEv, asm, meshes), pose);
  const clashes: ClashPayload[] = [];
  const transfer: Transferable[] = [];
  for (const c of found) {
    if (!c.mesh) continue;
    clashes.push({ a: c.a, b: c.b, volume: c.volume, positions: c.mesh.positions, indices: c.mesh.indices });
    transfer.push(c.mesh.positions.buffer, c.mesh.indices.buffer);
  }
  post({ type: 'steer', seq, build, deg, pose: [...pose].map(([k, m]) => ({ k, m: [...m] })), clashes }, transfer);
}

/** Clashes, steering sweep and belly clearance; runs after the preview is on screen. */
async function runChecks(seq: number, cfg: Config, asm: Assembly, meshes: Map<string, MeshData>) {
  await new Promise((r) => setTimeout(r, 0));
  if (seq !== latestBuild) return;
  const t0 = performance.now();
  checkEv ??= await evaluator('preview');
  const res = checkAssembly(asm, makeCheckOps(checkEv, asm, meshes), { clearance: cfg.body.clearance, maxAngle: cfg.steering.kind !== 'skid' ? cfg.steering.maxAngle : null });
  const clashes: ClashPayload[] = [];
  const transfer: Transferable[] = [];
  for (const c of res.clashes) {
    if (!c.mesh) continue;
    clashes.push({ a: c.a, b: c.b, volume: c.volume, positions: c.mesh.positions, indices: c.mesh.indices });
    transfer.push(c.mesh.positions.buffer, c.mesh.indices.buffer);
  }
  post({ type: 'checks', seq, clashes, steer: res.steer, ground: res.ground, warnings: res.warnings, passed: res.passed, screws: res.screws ?? [], ms: Math.round(performance.now() - t0) }, transfer);
}

async function handleBuild(seq: number, cfg: Config) {
  latestBuild = seq;
  const t0 = performance.now();
  const asm = buildAssembly(cfg);
  const hashes = new Map<string, string>();
  const meshes = await evalAll(asm, 'preview', (d, t) => {
    if (d % 6 === 0) post({ type: 'progress', seq, done: d, total: t });
  }, hashes);
  if (seq !== latestBuild) return; // superseded
  measure(asm, meshes);
  const grams = weighAll(asm, cfg, meshes);
  shown = { seq, cfg, asm, meshes };
  const parts: PartMeta[] = [];
  const payload: MeshPayload[] = [];
  const transfer: Transferable[] = [];
  for (const p of asm.parts) {
    const m = meshes.get(p.id)!;
    const fits = p.role !== 'print' || fitsBed(m, cfg);
    if (!fits) asm.warnings.push({ level: 'warn', msg: `«${p.name}» не помещается на стол ${cfg.print.bedX}×${cfg.print.bedY}×${cfg.print.bedZ} — разрежьте деталь в слайсере или уменьшите размер` });
    const { node: _node, ...meta } = p;
    void _node;
    parts.push({ ...meta, volume: m.volume, grams: grams.get(p.id)!, min: m.min, max: m.max, tris: m.tris, fitsBed: fits });
    const positions = m.positions.slice();
    const indices = m.indices.slice();
    payload.push({ id: p.id, key: hashes.get(p.id) ?? '', positions, indices });
    transfer.push(positions.buffer, indices.buffer);
  }
  const { parts: _p, ...rest } = asm;
  void _p;
  post({ type: 'result', seq, parts, meshes: payload, asm: rest, ms: Math.round(performance.now() - t0) }, transfer);
  await runChecks(seq, cfg, asm, meshes);
}

async function handleExport(seq: number, cfg: Config, what: ToWorker & { type: 'export' }) {
  const asm = buildAssembly(cfg);
  const meshes = what.what === 'freecad' || what.what === 'scad' || what.what === 'csv' ? new Map<string, MeshData>() : await evalAll(asm, 'export', (d, t) => post({ type: 'progress', seq, done: d, total: t }));
  if (meshes.size) {
    measure(asm, meshes);
    weighAll(asm, cfg, meshes);
  }
  const file = exportFile(what.what, cfg, asm, meshes, what.partId);
  post({ type: 'file', seq, ...file }, [file.data.buffer]);
}

/** Single-setting fixes for one problem, streamed as they are found. Meshes come from the preview cache. */
async function handleRemedies(seq: number, cfg: Config, warning: Warning, baseline: Warning[]) {
  const key = problemKey(warning);
  checkEv ??= await evaluator('preview');
  const ev = checkEv;
  const probe = async (c: Config): Promise<Warning[]> => {
    const asm = buildAssembly(c);
    // a problem the build itself reports needs no meshes
    if (asm.warnings.some((w) => problemKey(w) === key)) return asm.warnings;
    const meshes = await evalAll(asm, 'preview');
    const res = checkAssembly(asm, makeCheckOps(ev, asm, meshes), { clearance: c.body.clearance, maxAngle: c.steering.kind !== 'skid' ? c.steering.maxAngle : null, withMeshes: false, access: key.startsWith('fix:') });
    return [...asm.warnings, ...res.warnings];
  };
  const r = await findRemedies(cfg, warning, baseline, probe, {
    onFound: (remedy) => post({ type: 'remedy', seq, key, remedy }),
    onProbe: (probes) => post({ type: 'remedy-progress', seq, key, probes }),
  });
  post({ type: 'remedies-done', seq, key, probes: r.probes });
}

ctx.onmessage = async (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  try {
    if (msg.type === 'build') await handleBuild(msg.seq, msg.cfg);
    else if (msg.type === 'export') await handleExport(msg.seq, msg.cfg, msg);
    else if (msg.type === 'remedies') await handleRemedies(msg.seq, msg.cfg, msg.warning, msg.baseline);
    else if (msg.type === 'steer') await handleSteer(msg.seq, msg.build, msg.deg);
  } catch (err) {
    post({ type: 'error', seq: msg.seq, message: (err as Error).message ?? String(err) });
  }
};

loadManifold(() => wasmUrl).then(() => post({ type: 'ready' }));
