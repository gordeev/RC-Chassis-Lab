import { describe, expect, it } from 'vitest';
import type { BoardSpec } from '../src/model/catalog/types';
import { cornerHoles, customBoardId, normalizeBoard } from '../src/model/boardSpec';
import { normalizeConfig } from '../src/model/config';
import { turnBoard } from '../src/model/orient';
import { presetConfig } from '../src/model/presets';
import { decodeConfig, encodeConfig } from '../src/model/share';
import { BOARDS } from '../src/model/catalog';
import { apply } from '../src/cad/transform';
import { boardHoles, packBoards } from '../src/parts/components';
import { runChecks } from './helpers/checkRun';

const mine = (o: Partial<BoardSpec> = {}): BoardSpec => ({ id: 'custom-1', name: 'Моя плата', role: 'mcu', l: 50, w: 30, h: 12, holes: cornerHoles(50, 30, 3.5), holeD: 3.2, ...o });

describe('a hand-made board (size, hole size, holes placed by hand)', () => {
  it('corner holes sit the inset from both edges; ids do not repeat', () => {
    expect(cornerHoles(50, 30, 3.5)).toEqual([{ x: 3.5, y: 3.5 }, { x: 46.5, y: 3.5 }, { x: 46.5, y: 26.5 }, { x: 3.5, y: 26.5 }]);
    expect(customBoardId([mine(), mine({ id: 'custom-2' })])).toBe('custom-3');
    expect(customBoardId([mine({ id: 'custom-2' })])).toBe('custom-1');
  });

  it('normalizeBoard keeps catalogue boards as they are, clamps a hand-made one and its holes', () => {
    for (const b of BOARDS) expect(normalizeBoard(structuredClone(b)), b.id).toEqual(b);
    const n = normalizeBoard({ ...mine(), l: 900, w: 2, h: -1, holes: [{ x: 70, y: 5 }, { x: NaN, y: 1 }], holeD: 9, role: 'nope' as BoardSpec['role'], name: '  ' });
    expect([n.l, n.w, n.h, n.holeD, n.role, n.name]).toEqual([300, 5, 1, 6, 'other', 'Плата']);
    expect(n.holes).toEqual([{ x: 70, y: 5 }]);
    // without a hole size there are no holes
    expect(normalizeBoard(mine({ holeD: 0 })).holes).toEqual([]);
  });

  it('survives a share link', () => {
    const base = presetConfig('tank');
    const cfg = normalizeConfig({ boards: [...base.boards, mine()] }, base);
    expect(decodeConfig(encodeConfig(cfg), base)!.boards.at(-1)).toEqual(mine());
  });

  it('the deck puts a standoff under every hole, lying or standing', () => {
    const odd = mine({ holes: [{ x: 4, y: 4 }, { x: 40, y: 22 }, { x: 25, y: 10 }] });
    for (const b of [odd, turnBoard(odd, 'z'), turnBoard(odd, 'x')]) {
      const [s] = packBoards([b], 200).slots;
      const holes = boardHoles(s);
      expect(holes.length).toBe(3);
      // the holes keep their spacing (a rotation), e.g. 1 -> 2
      expect(Math.hypot(holes[0][0] - holes[1][0], holes[0][1] - holes[1][1], holes[0][2] - holes[1][2])).toBeCloseTo(Math.hypot(36, 18), 6);
      if (s.stand) {
        // on the bracket: the holes in the upright's plane, the board's back 7 mm off the upright's rear face
        const back = apply(s.stand.tf, [0, 7, 0]);
        const n = apply(s.stand.tf, [0, 1, 0]).map((v, i) => v - apply(s.stand!.tf, [0, 0, 0])[i]);
        for (const p of holes) expect((p[0] - back[0]) * n[0] + (p[1] - back[1]) * n[1]).toBeCloseTo(0, 6);
      }
    }
  });

  it('builds in the tank with its screws in the BOM, lying and standing', async () => {
    const base = presetConfig('tank');
    for (const b of [mine(), turnBoard(mine(), 'x')]) {
      const r = await runChecks(normalizeConfig({ boards: [...base.boards, b] }, base));
      const notes = r.asm.warnings.map((w) => w.msg).join('\n');
      expect(r.res.clashes, notes).toEqual([]);
      expect([...r.asm.warnings, ...r.res.warnings].filter((w) => w.level === 'error').map((w) => w.msg)).toEqual([]);
      expect(r.asm.instances.some((i) => i.part === 'board-custom-1')).toBe(true);
      expect(r.asm.bom.find((l) => /M3×6/.test(l.spec) && /плата к стойк/.test(l.spec + (l.note ?? '')))?.qty).toBe(4);
    }
  }, 120000);
});

