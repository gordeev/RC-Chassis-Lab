import { describe, expect, it } from 'vitest';
import { BEARINGS, SCREWS, bearing, bearingBore, bearingForShaft, bearingLabel, screwSpec, wheelBearingFor } from '../src/model/catalog/hardware';

describe('metric screws', () => {
  it('lists m1.6..m4 in order', () => {
    expect(SCREWS.map((s) => s.m)).toEqual([1.6, 2, 2.5, 3, 4]);
  });

  it('resolves exact, next larger and beyond-range sizes', () => {
    expect(screwSpec(3).clearance).toBe(3.4);
    expect(screwSpec(2.2).m).toBe(2.5);
    expect(screwSpec(10).m).toBe(4);
    expect(screwSpec(1.6)).toBe(SCREWS[0]);
    expect(screwSpec(2 + 1e-12).m).toBe(2);
  });

  it('every screw is dimensionally consistent', () => {
    for (const s of SCREWS) {
      expect(s.clearance).toBeGreaterThan(s.m);
      expect(s.m).toBeGreaterThan(s.tap);
      expect(s.headD).toBeGreaterThan(s.clearance);
      expect(s.nutAF).toBeGreaterThan(s.m);
      expect(s.headH).toBeGreaterThan(0);
      expect(s.nutH).toBeGreaterThan(0);
      expect(s.insertD).toBeGreaterThan(s.tap);
      expect(s.insertL).toBeGreaterThan(0);
    }
  });
});

describe('ball bearings', () => {
  it('lists the catalogue in order', () => {
    expect(BEARINGS.map((b) => b.id)).toEqual([
      '681', '681X', '691X', 'MR52', '692', 'MR62', 'MR63',
      '683', '693', '623', 'MR74', 'MR84', 'MR104', '624', 'MR85', 'MR105', '685', '625', 'MR106', '686', '626',
      '687', '697', '627',
    ]);
  });

  it('every bearing is a valid size with a unique id', () => {
    for (const b of BEARINGS) {
      expect(b.D).toBeGreaterThan(b.d);
      expect(b.B).toBeGreaterThan(0);
      expect(b.id.length).toBeGreaterThan(0);
    }
    expect(new Set(BEARINGS.map((b) => b.id)).size).toBe(BEARINGS.length);
  });

  it('finds a bearing by id', () => {
    expect(bearing('MR105')).toEqual({ id: 'MR105', d: 5, D: 10, B: 4 });
    expect(bearing('693')).toBe(BEARINGS[8]);
    expect(bearing('MR1234')).toBeUndefined();
  });

  it('picks the default bearing for standard shafts', () => {
    expect(bearingForShaft(3).id).toBe('693');
    expect(bearingForShaft(4).id).toBe('MR104');
    expect(bearingForShaft(5).id).toBe('MR105');
    expect(bearingForShaft(6).id).toBe('686');
    expect(bearingForShaft(7).id).toBe('687');
  });

  it('picks the smallest fitting bearing for other shafts, else the largest bore', () => {
    expect(bearingForShaft(3.5).d).toBeGreaterThanOrEqual(3.5);
    expect(bearingForShaft(5.5).id).toBe('MR106');
    expect(bearingForShaft(20).id).toBe('627');
    for (let d = 1; d <= 6; d += 0.5) expect(bearingForShaft(d).d).toBeGreaterThanOrEqual(d);
  });

  it('solves small axles: a bicycle spoke runs in the next catalogue bore', () => {
    expect(bearingForShaft(1.5).id).toBe('681X');
    expect(bearingForShaft(1.7).d).toBe(2);
    expect(bearingForShaft(1.7).id).toBe('MR52');
    expect(bearingForShaft(2).id).toBe('MR52');
    expect(bearingForShaft(2.5).id).toBe('MR63');
    // standard shafts keep their first choice
    expect(bearingForShaft(3).id).toBe('693');
    expect(bearingForShaft(5).id).toBe('MR105');
  });

  it('reports the bore an axle runs in', () => {
    expect(bearingBore(1.5)).toBe(1.5);
    expect(bearingBore(1.7)).toBe(2);
    expect(bearingBore(2)).toBe(2);
    expect(bearingBore(4)).toBe(4);
    expect(bearingBore(5)).toBe(5);
    // beyond the catalogue the largest bore is the best there is
    expect(bearingBore(8)).toBe(7);
    for (const d of [1.5, 1.7, 2, 2.5, 3, 4, 5, 6]) expect(bearingBore(d)).toBeGreaterThanOrEqual(d - 0.3);
  });

  it('accepts a hub bearing of the bore, not of the axle', () => {
    expect(wheelBearingFor('692', 1.7).id).toBe('692');
    expect(wheelBearingFor('MR52', 1.7).id).toBe('MR52');
    // a bore that does not match the axle's bore falls back to the automatic choice
    expect(wheelBearingFor('693', 1.7).id).toBe('MR52');
    expect(wheelBearingFor('692', 5).id).toBe('MR105');
  });

  it('labels bearings with bore x outer x width', () => {
    expect(bearingLabel(bearing('MR105')!)).toBe('MR105 5×10×4');
    expect(bearingLabel(bearing('MR74')!)).toBe('MR74 4×7×2.5');
    expect(bearingLabel(bearing('626')!)).toBe('626 6×19×6');
    // separator must be U+00D7, not a latin 'x'
    expect(bearingLabel(bearing('MR105')!).split('\u00d7').length).toBe(3);
  });
});
