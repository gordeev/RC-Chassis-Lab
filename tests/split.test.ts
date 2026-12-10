import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { ManifoldEvaluator, loadManifold } from '../src/cad/evalManifold';
import { box, move } from '../src/cad/csg';
import { normalizeConfig, type Config } from '../src/model/config';
import { PRESETS, presetConfig } from '../src/model/presets';
import { cutPlan, dovetailSplit, maxPieceLen } from '../src/parts/split';
import { describe as report, runChecks } from './helpers/checkRun';

const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** Same test as the bed check in the worker: footprint turned in whole degrees. */
function fits(sx: number, sy: number, sz: number, c: Config): boolean {
  if (sz > c.print.bedZ) return false;
  for (let d = 0; d <= 90; d++) {
    const a = (d * Math.PI) / 180;
    if (sx * Math.cos(a) + sy * Math.sin(a) <= c.print.bedX && sx * Math.sin(a) + sy * Math.cos(a) <= c.print.bedY) return true;
  }
  return false;
}

describe('cut plan', () => {
  it('longest piece: straight, or turned when narrow', () => {
    expect(maxPieceLen(96, 220, 220)).toBeCloseTo(216, 0);
    expect(maxPieceLen(20, 220, 220)).toBeGreaterThan(260); // diagonal
  });
  it('as few pieces as fit, cuts outside the avoided intervals', () => {
    expect(cutPlan(200, 210, [])).toEqual([]);
    const cuts = cutPlan(250, 210, [[-10, 10]]);
    expect(cuts.length).toBe(1);
    expect(Math.abs(cuts[0])).toBeGreaterThan(10);
    const three = cutPlan(500, 200, []);
    expect(three.length).toBe(2);
    const edges = [-250, ...three, 250];
    for (let i = 1; i < edges.length; i++) expect(edges[i] - edges[i - 1]).toBeLessThanOrEqual(200);
  });
  it('dovetail pieces interlock without overlap and keep the volume', async () => {
    const ev = new ManifoldEvaluator(await loadManifold());
    const plate = move(box(250, 96, 4, 'xy'), 0, 0, 0);
    const [a, b] = dovetailSplit(plate, [0], { w: 96, zLo: 0, zHi: 4, fit: 0.15 });
    expect(ev.intersection(a, I, b, I, false).volume).toBe(0);
    const va = ev.toMesh(a).volume;
    const vb = ev.toMesh(b).volume;
    expect(va + vb).toBeGreaterThan(250 * 96 * 4 - 60); // only the key clearance is lost
    expect(va).toBeGreaterThan(125 * 96 * 4); // the keys belong to the first piece
  });
});

// The user's printer has a 220 × 220 bed (the default): every printed part must fit it.
describe('every printed part fits the bed', () => {
  const cases: [string, Config][] = [
    ...PRESETS.map((p): [string, Config] => [p.id, presetConfig(p.id)]),
    ['buggy 320', normalizeConfig({ body: { length: 320 } }, presetConfig('buggy'))],
    ['truck 450', normalizeConfig({ body: { length: 450 } }, presetConfig('truck'))],
    ['tank 280', normalizeConfig({ body: { length: 280, wheelbase: 240 } }, presetConfig('tank'))],
    ['skid 260', normalizeConfig({ body: { length: 260 } }, presetConfig('skid'))],
  ];
  for (const [name, c] of cases) {
    it(name, async () => {
      const { asm, res, meshes } = await runChecks(c);
      const notes = report(asm, res);
      for (const p of asm.parts) {
        if (p.role !== 'print') continue;
        const m = meshes.get(p.id)!;
        expect(fits(m.max[0] - m.min[0], m.max[1] - m.min[1], m.max[2] - m.min[2], c), `${name} ${p.id} ${(m.max[0] - m.min[0]).toFixed(0)}×${(m.max[1] - m.min[1]).toFixed(0)}`).toBe(true);
      }
      expect(res.clashes, notes).toEqual([]);
    }, 60000);
  }
});

it('a split part is built from pieces', () => {
  const ids = buildAssembly(presetConfig('crawler')).parts.map((p) => p.id);
  expect(ids).toContain('frame-rail-1');
  expect(ids).toContain('frame-rail-2');
  expect(ids).toContain('rail-splice');
  expect(ids).not.toContain('frame-rail');
});
