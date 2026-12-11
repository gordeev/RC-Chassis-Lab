import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import type { Assembly } from '../src/assembly/types';
import { hashNode } from '../src/cad/csg';
import { ManifoldEvaluator, loadManifold } from '../src/cad/evalManifold';
import { BEARINGS, bearing, bearingBore, bearingForShaft, bearingLabel, wheelBearingFor } from '../src/model/catalog/hardware';
import type { Config } from '../src/model/config';
import { normalizeConfig } from '../src/model/config';
import { presetConfig } from '../src/model/presets';
import { SECTIONS, type Field } from '../src/model/schema';
import { collarMock, collarSize } from '../src/parts/components';
import { rim, wheelBearing, wheelGeom } from '../src/parts/wheels';
import { decodeConfig, encodeConfig } from '../src/model/share';

/** buggy with another wheel hub / hub bearing (catalogue id or a typed size) */
function wheelCfg(over: {
  hub?: Config['wheels']['hub'];
  bearing?: string;
  axleD?: number;
  bearingCustom?: Config['wheels']['bearingCustom'];
}): Config {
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

describe('custom hub bearing size', () => {
  const size = { d: 2, D: 6, B: 3 };

  it('resolves the typed size untouched', () => {
    expect(wheelBearingFor('custom', 5, size)).toEqual({ id: 'custom', d: 2, D: 6, B: 3 });
    expect(bearingLabel(wheelBearingFor('custom', 5, size))).toBe('custom 2×6×3');
    // without a size (old configs) the resolver still falls back to the automatic bearing
    expect(wheelBearingFor('custom', 5).id).toBe('MR105');
    expect(wheelBearingFor('MR105', 5, size).id).toBe('MR105');
  });

  it('drives the hub of the wheel', () => {
    const c = wheelCfg({ hub: 'bearing', bearing: 'custom', bearingCustom: size });
    expect(wheelBearing(c)).toEqual({ id: 'custom', d: 2, D: 6, B: 3 });
    const { Rr, hubR } = wheelGeom(c);
    expect(hubR).toBe(Math.min(6 / 2 + 2.5, Rr - 4));
    // the rim really changes with the typed bearing
    expect(hashNode(rim(c))).not.toBe(hashNode(rim(wheelCfg({ hub: 'bearing' }))));
  });

  it('is bought by that size', () => {
    const asm = buildAssembly(wheelCfg({ hub: 'bearing', bearing: 'custom', bearingCustom: size }));
    expect(asm.warnings.filter((w) => w.level === 'error')).toEqual([]);
    // the two free (front) wheels: the driven rear ones are locked to their axle
    expect(bomQty(asm, 'Подшипник', 'custom 2×6×3')).toBe(4);
  });

  it('survives a share round trip', () => {
    const c = wheelCfg({ hub: 'bearing', bearing: 'custom', bearingCustom: size });
    const back = decodeConfig(encodeConfig(c), presetConfig('buggy'))!;
    expect(back.wheels.bearing).toBe('custom');
    expect(back.wheels.bearingCustom).toEqual(size);
    expect(wheelBearing(back)).toEqual({ id: 'custom', d: 2, D: 6, B: 3 });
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

  it('keeps the custom choice for any axle', () => {
    const axle5 = presetConfig('buggy');
    expect(normalizeConfig({ wheels: { bearing: 'custom' } }, axle5).wheels.bearing).toBe('custom');
    const axle3 = normalizeConfig({ drive: { axleD: 3 }, wheels: { bearing: 'custom' } }, axle5);
    expect(axle3.wheels.bearing).toBe('custom');
  });

  it('defaults and clamps the typed bearing size', () => {
    const base = presetConfig('buggy');
    expect(base.wheels.bearingCustom).toEqual({ d: 5, D: 10, B: 4 });
    // a config from before the field (or with junk in it) gets the default
    expect(normalizeConfig({}, base).wheels.bearingCustom).toEqual({ d: 5, D: 10, B: 4 });
    expect(normalizeConfig({ wheels: { bearingCustom: 'nope' } }, base).wheels.bearingCustom).toEqual({ d: 5, D: 10, B: 4 });
    expect(normalizeConfig({ wheels: { bearingCustom: { D: 'x' } } }, base).wheels.bearingCustom).toEqual({ d: 5, D: 10, B: 4 });
    // the outer race must clear the bore, the width stays printable
    expect(normalizeConfig({ wheels: { bearingCustom: { d: 5, D: 4, B: 0 } } }, base).wheels.bearingCustom).toEqual({ d: 5, D: 6.5, B: 1 });
    expect(normalizeConfig({ wheels: { bearingCustom: { d: 0, D: 900, B: 50 } } }, base).wheels.bearingCustom).toEqual({ d: 1, D: 60, B: 20 });
    expect(normalizeConfig({ wheels: { bearingCustom: { d: 30 } } }, base).wheels.bearingCustom).toEqual({ d: 20, D: 21.5, B: 4 });
  });
});

describe('any axle diameter', () => {
  const axleOf = (axleD: unknown): number => normalizeConfig({ drive: { axleD } }, presetConfig('buggy')).drive.axleD;

  it('takes a typed axle diameter and rounds it to a tenth', () => {
    expect(axleOf(1.73)).toBe(1.7);
    expect(axleOf(2)).toBe(2);
    expect(axleOf(0.5)).toBe(1.5);
    expect(axleOf(12)).toBe(8);
    expect(axleOf(NaN)).toBe(4);
    expect(axleOf('x')).toBe(4);
    // an axle the patch does not mention stays as it is (the buggy preset ships 5)
    expect(axleOf(undefined)).toBe(5);
    // junk already inside the config (an old hand-edited file) is repaired too
    const broken = presetConfig('buggy');
    broken.drive.axleD = 'x' as unknown as number;
    expect(normalizeConfig({}, broken).drive.axleD).toBe(4);
  });

  it('keeps a hub bearing whose bore is the bore the axle runs in', () => {
    const spoke = { drive: { axleD: 1.7 }, wheels: { hub: 'bearing' as const } };
    expect(wheelBearing(normalizeConfig(spoke, presetConfig('buggy'))).id).toBe('MR52');
    expect(normalizeConfig({ ...spoke, wheels: { ...spoke.wheels, bearing: '692' } }, presetConfig('buggy')).wheels.bearing).toBe('692');
    // 3 mm bores need a thicker axle, 'custom' is a typed size and always stays
    expect(normalizeConfig({ ...spoke, wheels: { ...spoke.wheels, bearing: '693' } }, presetConfig('buggy')).wheels.bearing).toBe('');
    expect(normalizeConfig({ ...spoke, wheels: { ...spoke.wheels, bearing: 'custom' } }, presetConfig('buggy')).wheels.bearing).toBe('custom');
  });

  it('sizes the shaft collar for a spoke axle', () => {
    expect(collarSize(1.7)).toEqual({ od: 5, w: 4, screwM: 2 });
    expect(collarSize(2)).toEqual({ od: 6, w: 4, screwM: 2 });
    expect(collarSize(2.5)).toEqual({ od: 7, w: 4, screwM: 2 });
    expect(collarSize(7)).toEqual({ od: 16, w: 6, screwM: 3 });
  });

  it('builds a buggy on 1.7 mm spokes with 2 mm hub bearings', () => {
    const c = wheelCfg({ hub: 'bearing', axleD: 1.7 });
    const asm = buildAssembly(c);
    expect(asm.warnings.filter((w) => w.level === 'error')).toEqual([]);
    // 4 in the free (front) wheel hubs + 3 on the rear axle (mount face plate and a block next to each wheel)
    expect(bomQty(asm, 'Подшипник', bearingLabel(bearing('MR52')!))).toBe(7);
    expect(bomQty(asm, 'Стопорное кольцо с винтом', 'Ø1.7, наружн. Ø5×4')).toBe(4);
    expect(asm.instances.filter((i) => i.part === 'collar-1.7')).toHaveLength(4);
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
    for (const d of [1.7, 2, 3, 4, 5, 6, 8]) {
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
  it('buys the chosen bearing for every free wheel and changes the rim', () => {
    const auto = wheelCfg({ hub: 'bearing' });
    const picked = wheelCfg({ hub: 'bearing', bearing: '685' });
    const asm = buildAssembly(picked);
    expect(asm.warnings.filter((w) => w.level === 'error')).toEqual([]);
    const spec = bearingLabel(bearing('685')!);
    const wheelLines = (a: Assembly) => a.bom.filter((b) => b.note === 'в ступицы колёс');
    expect(wheelLines(asm).map((b) => `${b.name} ${b.spec}`)).toEqual([`Подшипник ${spec}`]);
    expect(bomQty(asm, 'Подшипник', spec)).toBe(4); // free front wheels only
    expect(bomQty(asm, 'Шайба', `M${picked.drive.axleD}`)).toBe(2);
    expect(hashNode(rim(picked))).not.toBe(hashNode(rim(auto)));
    // automatic choice: the same 4 wheel bearings, merged into the buggy's MR105 line (3 more on the rear axle)
    expect(bomQty(buildAssembly(auto), 'Подшипник', bearingLabel(bearingForShaft(5)))).toBe(7);
  });
});

describe('wheels.bearing schema', () => {
  const section = SECTIONS.find((s) => s.id === 'wheels')!;
  const isBearingSelect = (f: Field): f is Extract<Field, { kind: 'select' }> => 'path' in f && f.path === 'wheels.bearing' && f.kind === 'select';
  const selects = section.fields.filter(isBearingSelect);

  // an axle whose bearing bore is `bore` (the 1 mm bore would need an axle thinner than the 1.5 clamp)
  const axleOnBore = (bore: number): number | undefined => {
    for (let d = 1.5; d <= 8; d = Math.round((d + 0.1) * 10) / 10) if (bearingBore(d) === bore) return d;
    return undefined;
  };

  it('has one selector per catalogue bore with the catalogue options', () => {
    const bores = [...new Set(BEARINGS.map((b) => b.d))].sort((a, b) => a - b);
    expect(bores).toEqual([1, 1.5, 2, 3, 4, 5, 6, 7]);
    expect(selects).toHaveLength(bores.length);
    for (const bore of bores) {
      const f = selects[bores.indexOf(bore)];
      expect(f.label).toBe('Подшипник ступицы');
      expect(f.options.map((o) => o.value), `bore ${bore}`).toEqual(['', ...BEARINGS.filter((b) => b.d === bore).map((b) => b.id), 'custom']);
      expect(f.options.map((o) => o.label), `bore ${bore}`).toEqual([
        `Авто (${bearingLabel(bearingForShaft(bore))})`,
        ...BEARINGS.filter((b) => b.d === bore).map((b) => bearingLabel(b)),
        'Свой размер…',
      ]);

      const axle = axleOnBore(bore);
      if (axle === undefined) {
        // no axle the config allows (1.5 … 8) runs in this bore, so it never shows
        for (let a = 1.5; a <= 8.1; a = Math.round((a + 0.5) * 10) / 10) expect(f.show!(wheelCfg({ hub: 'bearing', axleD: a })), `bore ${bore}`).toBe(false);
        continue;
      }
      // the shown selector is the one whose bore the axle runs in
      expect(bearingBore(axle), `bore ${bore}`).toBe(bore);
      expect(selects.filter((x) => x.show?.(wheelCfg({ hub: 'bearing', axleD: axle }))), `bore ${bore}`).toEqual([f]);
      // hidden for a hex hub and for tanks
      expect(f.show?.(wheelCfg({ axleD: axle }))).toBe(false);
      const tank = normalizeConfig({ drive: { axleD: axle } }, presetConfig('tank'));
      tank.wheels.hub = 'bearing';
      expect(f.show?.(tank)).toBe(false);
    }
    // a 1.7 mm bicycle spoke axle shows the 2 mm bore selector, not the 1.5 one
    const spoke = selects.find((x) => x.show?.(wheelCfg({ hub: 'bearing', axleD: 1.7 })))!;
    expect(spoke.options.map((o) => o.value)).toEqual(['', 'MR52', '692', 'MR62', 'custom']);
    expect(wheelBearingFor('', 1.7).id).toBe('MR52');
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

  it('asks for the three sizes only when "Свой размер…" is picked', () => {
    const isSize = (f: Field): f is Extract<Field, { kind: 'number' }> => f.kind === 'number' && f.path.startsWith('wheels.bearingCustom.');
    const fields = section.fields.filter(isSize);
    expect(fields.map((f) => [f.path, f.label, f.unit, f.min, f.max, f.step])).toEqual([
      ['wheels.bearingCustom.d', 'Внутр. Ø', 'мм', 1, 20, 0.1],
      ['wheels.bearingCustom.D', 'Наружн. Ø', 'мм', 3, 60, 0.1],
      ['wheels.bearingCustom.B', 'Ширина', 'мм', 1, 20, 0.1],
    ]);
    const picked = wheelCfg({ hub: 'bearing', bearing: 'custom' });
    for (const f of fields) {
      expect(f.show?.(picked), f.path).toBe(true);
      // hidden for a catalogue/auto bearing, for a hex hub and while the hub selector is off
      expect(f.show?.(wheelCfg({ hub: 'bearing' })), f.path).toBe(false);
      expect(f.show?.(wheelCfg({ hub: 'hex12', bearing: 'custom' })), f.path).toBe(false);
    }
    // the selectors list it last, whatever the axle
    for (const d of [3, 4, 5, 6]) {
      const f = selects.find((x) => x.show?.(wheelCfg({ hub: 'bearing', bearing: 'custom', axleD: d })))!;
      expect(f.options[f.options.length - 1]).toEqual({ value: 'custom', label: 'Свой размер…' });
    }
  });

  it('info line prints the typed size and flags a bore under the axle', () => {
    const info = section.fields.find((f) => f.kind === 'info' && f.show?.(wheelCfg({ hub: 'bearing' })))!;
    const text = info.kind === 'info' ? info.text(wheelCfg({ hub: 'bearing', bearing: 'custom', bearingCustom: { d: 2, D: 6, B: 3 } })) : '';
    expect(text).toContain('свой 2×6×3');
    expect(text).toContain('внутр. Ø2');
    expect(text).toContain('наружн. Ø6');
    expect(text).toContain('ширина 3 мм');
    expect(text.endsWith(' — внутренний Ø меньше оси!'), text).toBe(true);
    // a typed bore that fits the axle gets no warning
    const fit = info.kind === 'info' ? info.text(wheelCfg({ hub: 'bearing', bearing: 'custom', bearingCustom: { d: 5, D: 10, B: 4 } })) : '';
    expect(fit).toContain('свой 5×10×4');
    expect(fit).not.toContain('меньше оси');
    // catalogue bearings keep their label
    const cat = info.kind === 'info' ? info.text(wheelCfg({ hub: 'bearing', bearing: '685' })) : '';
    expect(cat).toContain('685 5×11×5');
    expect(cat).not.toContain('меньше оси');
  });
});
