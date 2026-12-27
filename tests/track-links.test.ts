import { describe as group, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { makeCheckOps } from '../src/cad/checkOps';
import { apply, mul } from '../src/cad/transform';
import { poseRig } from '../src/drive/rig';
import { normalizeConfig, type Config } from '../src/model/config';
import { presetConfig, variantConfig } from '../src/model/presets';
import { linkSpec, sprocketPitchR } from '../src/parts/tracks';
import { evalForTests } from './helpers/checkRun';
import { ride } from './helpers/drive';

// The links used to have a solid pad where the sprocket's teeth come, and knuckles standing proud under the wheels:
// printed, the track did not go on its sprocket. The clash check was told to let the pair be.

const TANKS: [string, Config][] = [
  ['preset', presetConfig('tank')],
  ['m130', variantConfig('tank', 'm130')],
  ['mini-n20', variantConfig('tank', 'mini-n20')],
  ['thin links', normalizeConfig({ tracks: { linkThickness: 2.5 } }, presetConfig('tank'))],
  ['thick links, a big sprocket', normalizeConfig({ tracks: { linkThickness: 6, sprocketTeeth: 14, pitch: 14, width: 44 }, body: { wheelbase: 220, track: 190 } }, presetConfig('tank'))],
].map(([n, c]) => [n as string, normalizeConfig({ tracks: { kind: 'links' } }, c as Config)]);

group('a track of links on its sprocket and wheels', () => {
  it.each(TANKS)('%s: touches nothing it should not, standing and at every moment of a tooth', async (_n, cfg) => {
    const asm = buildAssembly(cfg);
    // (nothing is let be but the hinges between the links)
    expect(asm.allow.filter((p) => p.includes('track-link'))).toEqual([['track-link', 'track-link']]);
    const { ev, meshes } = await evalForTests(asm);
    const ops = makeCheckOps(ev, asm, meshes);
    const { model } = await ride('tank', '', (c) => Object.assign(c, structuredClone(cfg)));
    const run = model.rig.loops[0];
    const node = asm.parts.find((p) => p.id === 'track-link')!.node;
    const wheels = asm.instances.flatMap((q, k) => (/^(sprocket|idler|road-wheel)/.test(q.part) && q.m[13] * run.side > 0 ? [k] : []));
    for (const at of [0, 0.2, 0.4, 0.6, 0.8]) {
      const n = model.rollers.length;
      const pose = poseRig(model.rig, model.rollers, { steer: 0, q: Array(n).fill(0), path: Array(n).fill(at * run.pitch) }, { deg: 0, pose: new Map() });
      const placed = (k: number) => (pose.has(k) ? mul(pose.get(k)!, asm.instances[k].m) : asm.instances[k].m);
      let worst = 0;
      for (const l of run.links) for (const k of wheels) {
        const a = placed(l.k), b = placed(k);
        if (Math.hypot(a[12] - b[12], a[14] - b[14]) > 60) continue;
        worst = Math.max(worst, ops.probe!(node, a, asm.instances[k].part, b));
      }
      expect(worst, `at ${at} of a link`).toBeLessThan(0.5);
    }
  }, 60000);

  it.each(TANKS)('%s: hinges stand in the valleys, links are a pitch long, wheels run on them', (_n, cfg) => {
    const asm = buildAssembly(cfg);
    const s = linkSpec(cfg.tracks);
    const { pitch, sprocketTeeth: z } = cfg.tracks;
    const spr = asm.instances.find((q) => q.part.startsWith('sprocket') && q.m[13] > 0)!;
    const links = asm.instances.filter((q) => q.part === 'track-link' && q.m[13] > 0);
    const hinges = links.map((q) => apply(q.m, [pitch / 2, 0, s.r]));
    const ends = links.map((q) => apply(q.m, [-pitch / 2, 0, s.r]));
    // each link's front hinge is the next one's rear hinge
    hinges.forEach((h, i) => { const e = ends[(i + 1) % ends.length]; expect(Math.hypot(h[0] - e[0], h[2] - e[2]), `joint ${i}`).toBeLessThan(0.03 * pitch); });
    const Rs = sprocketPitchR(z, pitch);
    const on = hinges.filter((h) => Math.abs(Math.hypot(h[0] - spr.m[12], h[2] - spr.m[14]) - Rs) < 0.1);
    expect(on.length).toBeGreaterThan(z / 4);
    for (const h of on) {
      // where the sprocket's nearest valley is
      const d = [h[0] - spr.m[12], h[2] - spr.m[14]];
      const x = d[0] * spr.m[0] + d[1] * spr.m[2], y = d[0] * spr.m[4] + d[1] * spr.m[6];
      const turn = (Math.atan2(y, x) * z) / (2 * Math.PI);
      expect(Math.abs(turn - Math.round(turn))).toBeLessThan(0.03);
    }
    // teeth reach the hinges' height, and leave the ground side of the link whole
    expect(s.tip).toBeGreaterThan(Rs - s.r / 2);
    expect(s.floor).toBeGreaterThanOrEqual(0.8);
  });
});
