import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { normalizeConfig } from '../src/model/config';
import { presetConfig, variantConfig } from '../src/model/presets';
import { SECTIONS, type Field } from '../src/model/schema';
import { decodeConfig, encodeConfig } from '../src/model/share';
import { maxPieceLen } from '../src/parts/split';
import { evalForTests, runChecks } from './helpers/checkRun';

const belt = (patch: object = {}, base = presetConfig('tank')) => normalizeConfig({ ...patch, tracks: { kind: 'belt', ...((patch as { tracks?: object }).tracks ?? {}) } }, base);

/** The part's footprint (x × y, turned as best it can) fits the bed and its height the bed's Z. */
function fits(size: number[], bed: { bedX: number; bedY: number; bedZ: number }): boolean {
  const [a, b] = size[0] >= size[1] ? [size[0], size[1]] : [size[1], size[0]];
  return size[2] <= bed.bedZ && a <= maxPieceLen(b, bed.bedX, bed.bedY, 0) + 1e-6;
}

describe('TPU belt tracks', () => {
  it('config: links by default, the belt and its thickness persist, junk falls back', () => {
    const base = presetConfig('tank');
    expect(base.tracks.kind).toBe('links');
    expect(base.tracks.beltT).toBe(2);
    const c = belt({ tracks: { beltT: 9 } });
    expect(c.tracks.kind).toBe('belt');
    expect(c.tracks.beltT).toBe(4);
    expect(decodeConfig(encodeConfig(c), base)!.tracks).toEqual(c.tracks);
    expect(normalizeConfig({ tracks: { kind: 'chain', beltT: 'x' } }, base)!.tracks).toMatchObject({ kind: 'links', beltT: 2 });
    // old links without the new fields
    const old = structuredClone(base) as unknown as { tracks: Record<string, unknown> };
    delete old.tracks.kind;
    delete old.tracks.beltT;
    expect(normalizeConfig(old, base).tracks).toMatchObject({ kind: 'links', beltT: 2 });
  });

  it('the panel offers the belt and its thickness instead of the link thickness', () => {
    const fields: Field[] = SECTIONS.flatMap((s) => s.fields);
    const kind = fields.find((f) => 'path' in f && f.path === 'tracks.kind')!;
    expect(kind.kind).toBe('segmented');
    const shown = (path: string, c = belt()) => fields.filter((f) => 'path' in f && f.path === path).some((f) => !('show' in f) || !f.show || f.show(c));
    expect(shown('tracks.beltT')).toBe(true);
    expect(shown('tracks.linkThickness')).toBe(false);
    expect(shown('tracks.beltT', presetConfig('tank'))).toBe(false);
  });

  it('preset tank: one printed TPU belt per side, standing on its edge, no clashes, teeth in the sprocket valleys', async () => {
    const c = belt();
    const r = await runChecks(c);
    const ids = r.asm.parts.map((p) => p.id);
    expect(ids).toContain('track-belt');
    expect(ids).not.toContain('track-link');
    const b = r.asm.parts.find((p) => p.id === 'track-belt')!;
    expect(b.material).toBe('TPU');
    expect(r.asm.instances.filter((i) => i.part === 'track-belt')).toHaveLength(2);
    expect(r.asm.stats.beltTeeth).toBeGreaterThan(20);
    expect(r.asm.stats.trackLinks).toBeUndefined();
    expect(r.asm.bom.some((x) => /пальцы траков/.test(x.name))).toBe(false);
    // printed as it runs, its width up: fits the bed
    const m = r.meshes.get('track-belt')!;
    const size = m.max.map((v, i) => v - m.min[i]);
    expect(size[2]).toBeCloseTo(c.tracks.width, 1);
    expect(fits(size, c.print)).toBe(true);
    // the belt is checked against sprocket, idler and road wheels like any part: none touches it
    expect(r.res.clashes).toEqual([]);
    expect([...r.asm.warnings, ...r.res.warnings].filter((w) => w.level === 'error')).toEqual([]);
    // the road wheels run on the teeth and stand on the belt over the ground
    const { ev, meshes } = await evalForTests(r.asm);
    const inst = (p: string) => r.asm.instances.filter((i) => i.part.startsWith(p) && i.m[13] > 0);
    const [bl] = inst('track-belt');
    for (const p of ['sprocket', 'idler', 'road-wheel']) {
      for (const o of inst(p)) {
        const node = r.asm.parts.find((x) => x.id === o.part)!.node;
        expect(ev.intersection(b.node, bl.m, node, o.m, false).volume, p).toBeLessThan(0.5);
      }
    }
    expect(meshes.size).toBeGreaterThan(0);
  }, 120000);

  it('every tank variant builds with the belt without clashes', async () => {
    for (const v of ['mini-n20', 'm130', 'tt']) {
      const r = await runChecks(belt({}, variantConfig('tank', v)));
      expect(r.res.clashes, v).toEqual([]);
      expect(r.asm.parts.some((p) => p.id.startsWith('track-belt')), v).toBe(true);
    }
  }, 120000);

  it('longer than the bed: pieces on pinned hinges, each fits, cut clear of each other', async () => {
    const c = belt({ body: { wheelbase: 300, length: 330 } });
    const asm = buildAssembly(c);
    const pieces = asm.parts.filter((p) => p.id.startsWith('track-belt-'));
    expect(pieces.length).toBeGreaterThanOrEqual(2);
    expect(asm.warnings.some((w) => w.level === 'info' && /Ремень гусеницы длиннее стола/.test(w.msg))).toBe(true);
    const pins = asm.bom.find((x) => x.name === 'Филамент как оси шарниров ремня')!;
    expect(pins.qty).toBe(2 * 2 * (pieces.length - 1));
    const { ev, meshes } = await evalForTests(asm);
    for (const p of pieces) {
      const m = meshes.get(p.id)!;
      expect(fits(m.max.map((v, i) => v - m.min[i]), c.print), p.id).toBe(true);
    }
    // neighbouring pieces meet only through the hinge clearances
    const left = (id: string) => asm.instances.find((i) => i.part === id && i.m[13] > 0)!;
    for (let j = 0; j + 1 < pieces.length; j++) {
      const a = pieces[j];
      const b = pieces[j + 1];
      expect(ev.intersection(a.node, left(a.id).m, b.node, left(b.id).m, false).volume).toBeLessThan(0.5);
    }
  }, 120000);

  it('too wide for the printer standing on its edge: an error', () => {
    const asm = buildAssembly(belt({ tracks: { width: 60 }, print: { bedZ: 50 } }));
    expect(asm.warnings.some((w) => w.level === 'error' && /печатается стоя на ребре/.test(w.msg))).toBe(true);
  });
});
