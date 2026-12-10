import { describe, expect, it } from 'vitest';
import { BOARDS, getBoard } from '../src/model/catalog';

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
    expect(dims['esp32-devkit-v1']).toEqual([51, 28, 10, 0]);
    expect(dims['esp32-c3-supermini']).toEqual([22.5, 18, 4, 0]);
    expect(dims['xiao']).toEqual([21, 17.8, 5, 0]);
    expect(dims['pico']).toEqual([51, 21, 4, 2.1]);
    expect(dims['pi-zero']).toEqual([65, 30, 5, 2.75]);
    expect(dims['pi-4']).toEqual([85, 56, 17, 2.75]);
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
