import { describe, expect, it } from 'vitest';
import { getBoard } from '../src/model/catalog';
import type { BoardSpec } from '../src/model/catalog/types';
import { normalizeConfig } from '../src/model/config';
import { boardAxes, turnBoard, turnPack } from '../src/model/orient';
import { presetConfig, variantConfig } from '../src/model/presets';
import { decodeConfig, encodeConfig } from '../src/model/share';
import { boardHoles, packBoards, packLayout } from '../src/parts/components';
import { runChecks } from './helpers/checkRun';

const errors = (r: Awaited<ReturnType<typeof runChecks>>) => [...r.asm.warnings, ...r.res.warnings].filter((w) => w.level === 'error').map((w) => w.msg);
const det3 = (m: number[]) => m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);

describe('turning a board about any axis', () => {
  const esp = getBoard('l298n')!; // with holes

  it('four quarter turns about one axis bring it back; X stands it on its long edge, Y on its short one', () => {
    for (const ax of ['x', 'y', 'z'] as const) {
      let b: BoardSpec = esp;
      for (let i = 0; i < 4; i++) b = turnBoard(b, ax);
      expect(boardAxes(b), `about ${ax}`).toEqual(boardAxes(esp));
    }
    expect(boardAxes(turnBoard(esp, 'x'))).toEqual(['l', 'h', 'w']);
    expect(turnBoard(esp, 'x').up).toBe('w');
    expect(boardAxes(turnBoard(esp, 'y'))[2]).toBe('l');
    expect(boardAxes(turnBoard(turnBoard(esp, 'x'), 'z'))).toEqual(['h', 'l', 'w']);
  });

  it('a standing board: its bracket in the footprint, its holes on the upright (a proper rotation), screws in the deck', () => {
    const up = turnBoard(esp, 'x');
    const [s] = packBoards([up], 200).slots;
    expect(s.stand).toBeDefined();
    expect(s.fx).toBeGreaterThanOrEqual(esp.l);
    expect(s.fy).toBeGreaterThan(esp.h + 7); // the board's depth, its standoffs, the upright and the flange behind
    expect(s.fz).toBeCloseTo(4 + 2 + esp.w, 6);
    expect(det3(s.tf)).toBeCloseTo(1, 9);
    const holes = boardHoles(s);
    // in one vertical plane (the board's back), spread over its height
    expect(new Set(holes.map((p) => Math.round(p[1] * 1000))).size).toBe(1);
    expect(Math.max(...holes.map((p) => p[2])) - Math.min(...holes.map((p) => p[2]))).toBeGreaterThan(10);
    expect(s.stand!.screws.length).toBe(2);
    // turned across (about Z) the slot's sizes swap
    const [t] = packBoards([turnBoard(up, 'z')], 200).slots;
    expect([t.fx, t.fy]).toEqual([s.fy, s.fx]);
  });

  it('normalizeConfig keeps up w / l, drops h and junk; a share link carries it', () => {
    const base = presetConfig('buggy');
    for (const [up, keep] of [['w', true], ['l', true], ['h', false], ['x', false], [3, false]] as const) {
      const b = normalizeConfig({ boards: [{ ...esp, up }] }, base).boards[0];
      expect('up' in b, String(up)).toBe(keep);
    }
    const turned = normalizeConfig({ boards: [turnBoard(esp, 'y')] }, base);
    expect(decodeConfig(encodeConfig(turned), base)!.boards[0]).toEqual(turned.boards[0]);
  });
});

describe('turning the battery pack', () => {
  it('a flat pack: on its side (about its length), on its end (about its width), across (about the vertical)', () => {
    const base = presetConfig('buggy');
    const flat = { ...base.battery, kind: 'flat' as const, l: 70, w: 34, h: 15 };
    expect(packLayout(turnPack(flat, 'x'))).toMatchObject({ l: 70, w: 15, h: 34 });
    expect(packLayout(turnPack(flat, 'y'))).toMatchObject({ l: 15, w: 34, h: 70 });
    expect(turnPack(flat, 'z').rot).toBe(90);
    // a quarter about the length from its end: on its side, turned across
    const t = turnPack(turnPack(flat, 'y'), 'x');
    expect([t.up, t.rot]).toEqual(['w', 90]);
  });

  it('a cell pack turned about its length stacks its cells; it does not stand on end', () => {
    const b = { ...presetConfig('buggy').battery, id: 'custom', kind: 'cyl' as const, d: 18.4, len: 65, series: 2, parallel: 1 };
    expect(packLayout(b)).toMatchObject({ cols: 2, layers: 1 });
    expect(packLayout(turnPack(b, 'x'))).toMatchObject({ cols: 1, layers: 2 });
    expect(turnPack(b, 'y')).toBe(b);
    expect('up' in normalizeConfig({ battery: { ...b, up: 'l' } }, presetConfig('buggy')).battery).toBe(false);
  });
});

describe('turned boards and packs in the vehicles', () => {
  it('standing boards (with and without holes) on their brackets: no clashes, screws in, brackets printed', async () => {
    for (const base of [presetConfig('buggy'), presetConfig('tank'), variantConfig('buggy', 'mini-n20')]) {
      const cfg = normalizeConfig({ boards: base.boards.map((b) => turnBoard(b, 'x')) }, base);
      const r = await runChecks(cfg);
      const notes = r.asm.warnings.map((w) => w.msg).join('\n');
      expect(r.res.clashes, notes).toEqual([]);
      expect(errors(r), notes).toEqual([]);
      for (const b of cfg.boards) {
        expect(r.asm.parts.find((p) => p.id === `board-stand-${b.id}`)?.role).toBe('print');
        const inst = r.asm.instances.find((i) => i.part === `board-${b.id}`)!;
        expect(Math.abs(inst.m[10]), 'the board stands: its normal is level').toBeLessThan(1e-9);
      }
      expect((r.asm.fixings ?? []).filter((f) => f.what === 'стойка платы к площадке').length).toBe(2 * cfg.boards.length);
    }
  }, 120000);

  it('a pack on its side or turned across still builds; a turn that does not fit says so', async () => {
    const base = presetConfig('buggy');
    for (const ax of ['x', 'z'] as const) {
      const r = await runChecks(normalizeConfig({ battery: turnPack(base.battery, ax) }, base));
      expect(r.res.clashes).toEqual([]);
      expect(errors(r)).toEqual([]);
    }
    const truck = presetConfig('truck');
    const r = await runChecks(normalizeConfig({ battery: turnPack(truck.battery, 'z') }, truck));
    expect(errors(r).some((m) => /верните его положение/.test(m))).toBe(true);
  }, 120000);
});
