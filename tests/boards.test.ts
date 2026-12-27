import { describe, expect, it } from 'vitest';
import { BOARDS, getBoard } from '../src/model/catalog';
import type { BoardSpec } from '../src/model/catalog/types';
import { normalizeConfig } from '../src/model/config';
import { defaultConfig } from '../src/model/presets';
import { decodeConfig, encodeConfig } from '../src/model/share';
import { boardHoles, packBoards } from '../src/parts/components';

/** Boards added for "more boards in the catalog": ESP32 / XIAO / Pico / Raspberry Pi. */
const NEW_BOARD_IDS = [
  'esp32-devkitc',
  'esp32-devkit-v1',
  'esp32-c3-supermini',
  'xiao',
  'pico',
  'pi-zero',
  'pi-4',
  'pi-5',
];

describe('board catalog', () => {
  it('ids are unique', () => {
    const ids = BOARDS.map((b) => b.id);
    expect(new Set(ids).size, `duplicate ids in ${ids.join(', ')}`).toBe(ids.length);
    for (const b of BOARDS) expect(b.id.trim().length, 'id is not blank').toBeGreaterThan(0);
  });

  it('every mounting hole lies strictly inside the board outline', () => {
    for (const b of BOARDS) {
      expect(b.l > 0 && b.w > 0 && b.h > 0, `${b.id} outline ${b.l}×${b.w}×${b.h}`).toBe(true);
      for (const hole of b.holes) {
        expect(hole.x > 0 && hole.x < b.l, `${b.id} hole x ${hole.x} in (0, ${b.l})`).toBe(true);
        expect(hole.y > 0 && hole.y < b.w, `${b.id} hole y ${hole.y} in (0, ${b.w})`).toBe(true);
      }
    }
  });

  it('holeD is positive exactly when the board has mounting holes', () => {
    for (const b of BOARDS) {
      expect(b.holeD > 0, `${b.id} holeD ${b.holeD} vs ${b.holes.length} holes`).toBe(b.holes.length > 0);
    }
  });

  it('offers the ESP32, XIAO, Pico and Raspberry Pi boards', () => {
    for (const id of NEW_BOARD_IDS) expect(getBoard(id), `${id} is in the catalog`).toBeDefined();
  });

  it('the new boards carry the catalogue geometry', () => {
    const dims = Object.fromEntries(BOARDS.map((b) => [b.id, [b.l, b.w, b.h, b.holeD]]));
    expect(dims['esp32-devkitc']).toEqual([54.4, 27.9, 10, 0]);
    expect(dims['esp32-devkit-v1']).toEqual([51.5, 28.3, 10, 3]);
    expect(dims['esp32-c3-supermini']).toEqual([22.5, 18, 4, 0]);
    expect(dims['xiao']).toEqual([21, 17.8, 5, 0]);
    expect(dims['pico']).toEqual([51, 21, 4, 2.1]);
    expect(dims['pi-zero']).toEqual([65, 30, 5, 2.75]);
    expect(dims['pi-4']).toEqual([85, 56, 17.6, 2.75]);
    expect(dims['pi-5']).toEqual([85, 56, 19, 2.75]);

    expect(getBoard('pico')!.holes).toEqual([
      { x: 2, y: 4.8 },
      { x: 49, y: 4.8 },
      { x: 2, y: 16.2 },
      { x: 49, y: 16.2 },
    ]);
    const piHoles = [
      { x: 3.5, y: 3.5 },
      { x: 61.5, y: 3.5 },
      { x: 3.5, y: 52.5 },
      { x: 61.5, y: 52.5 },
    ];
    expect(getBoard('pi-4')!.holes).toEqual(piHoles);
    expect(getBoard('pi-5')!.holes).toEqual(piHoles);
    expect(getBoard('pi-zero')!.holes).toEqual([
      { x: 3.5, y: 3.5 },
      { x: 61.5, y: 3.5 },
      { x: 3.5, y: 26.5 },
      { x: 61.5, y: 26.5 },
    ]);
    for (const id of NEW_BOARD_IDS) expect(getBoard(id)!.role, `${id} role`).toBe('mcu');
  });

  it('keeps the boards that were already in the catalog', () => {
    for (const id of ['esc-brushed-30a', 'esc-brushed-micro', 'esc-bl-60a', 'rx-4ch', 'rx-micro', 'nano', 'uno', 'esp32-devkit', 'l298n', 'tb6612', 'buck-lm2596']) {
      expect(getBoard(id), `${id} is still in the catalog`).toBeDefined();
    }
  });
});

describe('board rotation on the electronics deck', () => {
  const nano = getBoard('nano')!; // 43.2 × 18 mm, non-square

  const slot = (boards: BoardSpec[]) => packBoards(boards, 100).slots[0];
  const sorted = (ps: number[][]) => ps.map((p) => p.map((v) => Math.round(v * 1000) / 1000)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  it('packs the automatic orientation long side along X', () => {
    const s = slot([nano]);
    expect([s.fx, s.fy]).toEqual([43.2, 18]);
  });

  it('a rot: 90 board keeps the turned outline and its holes turn with it (a rotation, not a mirror)', () => {
    const flat = slot([nano]);
    const s = slot([{ ...nano, rot: 90 }]);
    expect([s.fx, s.fy]).toEqual([18, 43.2]);
    // the same board turned a quarter about Z: (x, y) -> (-y, x) round its centre
    expect(sorted(boardHoles(s).map((p) => [p[0], p[1]]))).toEqual(sorted(boardHoles(flat).map((p) => [-p[1], p[0]])));
  });

  it('rot: 90 asks for the turned shape even when the spec is stored wide-side-long', () => {
    const wide: BoardSpec = { ...nano, l: 18, w: 43.2, holes: nano.holes.map((h) => ({ x: h.y, y: h.x })) };
    expect(slot([wide]).fx, 'without rot the wide spec lies long side along X').toBe(43.2);
    expect(slot([{ ...wide, rot: 90 }]).fx, 'with rot: 90 it stays turned').toBe(18);
  });

  it('normalizeConfig keeps rot: 90 and drops rot: 0 and junk values', () => {
    const base = defaultConfig();
    expect(base.boards.length, 'the default model carries boards').toBeGreaterThan(0);

    expect(normalizeConfig({ boards: [{ ...nano, rot: 90 }] }, base).boards[0].rot).toBe(90);
    for (const rot of [0, 45, '90', null, undefined]) {
      const b = normalizeConfig({ boards: [{ ...nano, rot }] }, base).boards[0];
      expect('rot' in b, `rot: ${String(rot)} leaves no key behind`).toBe(false);
      expect([b.l, b.w], `${nano.id} geometry survives`).toEqual([nano.l, nano.w]);
    }
  });

  it('survives a share link and leaves a board without rot encoded as before', () => {
    const base = defaultConfig();
    const turned = normalizeConfig({ boards: [{ ...nano, rot: 90 }] }, base);
    expect(decodeConfig(encodeConfig(turned), base)!.boards[0].rot).toBe(90);
    expect(encodeConfig(normalizeConfig({}, base)), 'an untouched config encodes unchanged').toBe(encodeConfig(base));
  });

  it('normalizeConfig turns a non-array boards value into an empty list', () => {
    const base = { ...defaultConfig(), boards: undefined as unknown as BoardSpec[] };
    expect(normalizeConfig({}, base).boards).toEqual([]);
    expect(normalizeConfig({ boards: 'nano' }, base).boards).toEqual([]);
  });
});
