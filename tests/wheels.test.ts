import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import type { Assembly } from '../src/assembly/types';
import { hashNode } from '../src/cad/csg';
import { ManifoldEvaluator, loadManifold } from '../src/cad/evalManifold';
import { BEARINGS, bearing, bearingForShaft, bearingLabel, wheelBearingFor } from '../src/model/catalog/hardware';
import type { Config } from '../src/model/config';
import { normalizeConfig } from '../src/model/config';
import { presetConfig } from '../src/model/presets';
import { SECTIONS, type Field } from '../src/model/schema';
import { collarMock, collarSize } from '../src/parts/components';
import { rim, wheelBearing } from '../src/parts/wheels';

/** buggy with another wheel hub / hub bearing */
function wheelCfg(over: { hub?: Config['wheels']['hub']; bearing?: string; axleD?: number }): Config {
  const { axleD, ...wheels } = over;
  return normalizeConfig({ wheels, ...(axleD === undefined ? {} : { drive: { axleD } }) }, presetConfig('buggy'));
}

const bomQty = (asm: Assembly, name: string, spec: string): number =>
  asm.bom.filter((b) => b.name === name && b.spec === spec).reduce((s, b) => s + b.qty, 0);

describe('hub bearing choice', () => {
  it('falls back to the automatic bearing per axle diameter', () => {
    expect(wheelBearingFor('', 5).id).toBe('MR105');
    for (const d of [3, 4, 5, 6]) {
      const b = wheelBearingFor('', d);
      expect(b.id).toBe(bearingForShaft(d).id);
      expect(b.d).toBe(d);
    }
  });

  it('keeps a catalogue bearing only when its bore is the axle', () => {
    expect(wheelBearingFor('685', 5).id).toBe('685');
    expect(wheelBearingFor('685', 4).id).toBe('MR104');
    expect(wheelBearingFor('626', 6).id).toBe('626');
    expect(wheelBearingFor('MR105ZZ', 5).id).toBe('MR105');
    expect(wheelBearingFor('685', 5)).toBe(bearing('685'));
  });

  it('config field mirrors the resolver', () => {
    expect(wheelBearing(wheelCfg({ hub: 'bearing', bearing: '685' })).id).toBe('685');
    expect(wheelBearing(wheelCfg({ hub: 'bearing' })).id).toBe('MR105');
    // the field is dropped by normalisation when it does not fit the axle
    expect(wheelBearing(wheelCfg({ hub: 'bearing', bearing: '685', axleD: 4 })).id).toBe('MR104');
  });
});

describe('wheels.bearing normalisation', () => {
  it('keeps a bearing that matches the axle, drops the rest', () => {
    const axle5 = presetConfig('buggy');
    const axle4 = normalizeConfig({ drive: { axleD: 4 } }, axle5);
    expect(axle4.drive.axleD).toBe(4);
    expect(axle5.wheels.bearing).toBe('');
    expect(normalizeConfig({ wheels: { bearing: '685' } }, axle5).wheels.bearing).toBe('685');
    expect(normalizeConfig({ wheels: { bearing: 'MR104' } }, axle4).wheels.bearing).toBe('MR104');
    // wrong bore, unknown id and a non-string all fall back to automatic
    expect(normalizeConfig({ wheels: { bearing: '685' } }, axle4).wheels.bearing).toBe('');
    expect(normalizeConfig({ wheels: { bearing: 'nope' } }, axle5).wheels.bearing).toBe('');
    expect(normalizeConfig({ wheels: { bearing: 685 } }, axle5).wheels.bearing).toBe('');
  });
});

describe('wheel retention', () => {
  it('every wheel is clamped on the axle with a shaft collar, not a nut', () => {
    const cfg = presetConfig('buggy');
    const asm = buildAssembly(cfg);
    const collarId = `collar-${cfg.drive.axleD}`;
    expect(asm.instances.filter((i) => i.part === collarId)).toHaveLength(4);
    expect(asm.parts.find((p) => p.id === collarId)?.name).toBe(`Стопорное кольцо Ø${cfg.drive.axleD}`);
    expect(bomQty(asm, 'Стопорное кольцо с винтом', `Ø${cfg.drive.axleD}, наружн. Ø${collarSize(cfg.drive.axleD).od}×${collarSize(cfg.drive.axleD).w}`)).toBe(4);
    // the axle is a plain rod: no wheel nut on it
    expect(asm.bom.filter((b) => b.name.startsWith('Гайка') && ['M4', 'M5'].includes(b.spec))).toEqual([]);
  });

  it('wheels straight on a gear-motor shaft use a self-tapping screw instead', () => {
    const asm = buildAssembly(presetConfig('skid'));
    expect(asm.instances.filter((i) => i.part.startsWith('collar-'))).toHaveLength(0);
    expect(asm.bom.some((b) => b.note === 'саморез в торец вала мотора')).toBe(true);
  });

  it('collar is a ring with a through bore and a radial set-screw hole', async () => {
    const ev = new ManifoldEvaluator(await loadManifold());
    for (const d of [3, 4, 5, 6, 8]) {
      const { od, w, screwM } = collarSize(d);
      const mesh = ev.toMesh(collarMock(d));
      const disc = Math.PI * (od / 2) ** 2 * w;
      const bore = Math.PI * ((d + 0.1) / 2) ** 2 * w;
      const setScrew = Math.PI * (screwM / 2) ** 2 * od * 2;
      expect(mesh.volume, `Ø${d}`).toBeGreaterThan(0);
      // the bore goes through the whole ring; the set-screw hole is the only other cut
      expect(mesh.volume, `Ø${d}`).toBeLessThan(disc - bore * 0.9);
      expect(mesh.volume, `Ø${d}`).toBeGreaterThan(disc - bore - setScrew);
      const mn = [Infinity, Infinity, Infinity];
      const mx = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < mesh.positions.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          mn[k] = Math.min(mn[k], mesh.positions[i + k]);
          mx[k] = Math.max(mx[k], mesh.positions[i + k]);
        }
      }
      expect(mn[2], `Ø${d}`).toBeCloseTo(0, 2);
      expect(mx[2], `Ø${d}`).toBeCloseTo(w, 2);
      expect(mx[0] - mn[0], `Ø${d}`).toBeGreaterThanOrEqual(od * 0.95);
    }
  });

  it('collar sizes cover the axle diameters', () => {
    expect(collarSize(3)).toEqual({ od: 7, w: 5, screwM: 2.5 });
    expect(collarSize(4)).toEqual({ od: 9, w: 6, screwM: 3 });
    expect(collarSize(5)).toEqual({ od: 10, w: 6, screwM: 3 });
    expect(collarSize(6)).toEqual({ od: 12, w: 6, screwM: 3 });
    expect(collarSize(8)).toEqual({ od: 18, w: 6, screwM: 3 });
  });
});

describe('bearing hub build', () => {
  it('buys the chosen bearing for every wheel and changes the rim', () => {
    const auto = wheelCfg({ hub: 'bearing' });
    const picked = wheelCfg({ hub: 'bearing', bearing: '685' });
    const asm = buildAssembly(picked);
    expect(asm.warnings.filter((w) => w.level === 'error')).toEqual([]);
    const spec = bearingLabel(bearing('685')!);
    const wheelLines = (a: Assembly) => a.bom.filter((b) => b.note === 'в ступицы колёс');
    expect(wheelLines(asm).map((b) => `${b.name} ${b.spec}`)).toEqual([`Подшипник ${spec}`]);
    expect(bomQty(asm, 'Подшипник', spec)).toBe(8);
    expect(bomQty(asm, 'Шайба', `M${picked.drive.axleD}`)).toBe(4);
    expect(hashNode(rim(picked))).not.toBe(hashNode(rim(auto)));
    // automatic choice: the same 8 wheel bearings, merged into the buggy's MR105 line (2 more for the gearbox)
    expect(bomQty(buildAssembly(auto), 'Подшипник', bearingLabel(bearingForShaft(5)))).toBe(10);
  });
});

describe('wheels.bearing schema', () => {
  const section = SECTIONS.find((s) => s.id === 'wheels')!;
  const isBearingSelect = (f: Field): f is Extract<Field, { kind: 'select' }> => 'path' in f && f.path === 'wheels.bearing' && f.kind === 'select';
  const selects = section.fields.filter(isBearingSelect);

  it('has one selector per axle diameter with the catalogue options', () => {
    expect(selects).toHaveLength(4);
    for (const d of [3, 4, 5, 6]) {
      const f = selects.find((x) => x.show?.(wheelCfg({ hub: 'bearing', axleD: d })))!;
      expect(f, `axleD ${d}`).toBeDefined();
      expect(f.label).toBe('Подшипник ступицы');
      expect(f.options.map((o) => o.value)).toEqual(['', ...BEARINGS.filter((b) => b.d === d).map((b) => b.id)]);
      expect(f.options[0].label).toBe(`Авто (${bearingLabel(bearingForShaft(d))})`);
      // hidden for other axles, for hex hubs and for tanks
      expect(f.show?.(wheelCfg({ hub: 'bearing', axleD: d === 3 ? 4 : 3 }))).toBe(false);
      expect(f.show?.(wheelCfg({ axleD: d }))).toBe(false);
      const tank = normalizeConfig({ drive: { axleD: d } }, presetConfig('tank'));
      tank.wheels.hub = 'bearing';
      expect(f.show?.(tank)).toBe(false);
    }
  });

  it('info line states the size of the bearing in the hub', () => {
    const info = section.fields.find((f) => f.kind === 'info' && f.show?.(wheelCfg({ hub: 'bearing' })))!;
    expect(info.kind).toBe('info');
    const text = info.kind === 'info' ? info.text(wheelCfg({ hub: 'bearing', bearing: '685' })) : '';
    expect(text).toContain('685 5×11×5');
    expect(text).toContain('внутр. Ø5');
    expect(text).toContain('наружн. Ø11');
    expect(text).toContain('стопорное кольцо');
    expect(section.fields.some((f) => f.kind === 'info' && f.show?.(wheelCfg({ hub: 'hex12' })))).toBe(false);
  });
});
