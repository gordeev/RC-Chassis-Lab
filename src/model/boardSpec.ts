import type { BoardRole, BoardSpec } from './catalog/types';

const ROLES: BoardRole[] = ['esc', 'rx', 'mcu', 'driver', 'bec', 'other'];
const num = (v: unknown, def: number, lo: number, hi: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);
const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * A board as the deck can carry it (catalogue or hand-made, from a share link too): sizes within reason,
 * holes inside the board and only with a hole size; orientation flags only when turned (`rot: 90`, `up`
 * 'w' / 'l'), so a config saved before boards could be turned keeps serializing exactly as before.
 * A catalogue board passes unchanged.
 */
export function normalizeBoard(raw: BoardSpec): BoardSpec {
  const b = (raw ?? {}) as Partial<BoardSpec> & Record<string, unknown>;
  const { rot, up, under, over, mass, ...rest } = b;
  const l = r2(num(b.l, 50, 5, 300));
  const w = r2(num(b.w, 30, 5, 300));
  const holeD = r2(num(b.holeD, 0, 0, 6));
  const holes = holeD > 0 && Array.isArray(b.holes)
    ? b.holes.filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y)).map((p) => ({ x: r2(Math.min(l, Math.max(0, p.x))), y: r2(Math.min(w, Math.max(0, p.y))) }))
    : [];
  return {
    ...rest,
    id: typeof b.id === 'string' && b.id ? b.id : 'custom-1',
    name: typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 80) : 'Плата',
    role: ROLES.includes(b.role as BoardRole) ? (b.role as BoardRole) : 'other',
    l,
    w,
    h: r2(num(b.h, 12, 1, 100)),
    holes,
    holeD,
    ...(num(under, 0, 0, 30) > 0 ? { under: r2(num(under, 0, 0, 30)) } : {}),
    ...(num(over, 0, 0, l / 2) > 0 ? { over: r2(num(over, 0, 0, l / 2)) } : {}),
    ...(num(mass, 0, 0, 2000) > 0 ? { mass: Math.round(num(mass, 0, 0, 2000) * 10) / 10 } : {}),
    ...(rot === 90 ? { rot: 90 as const } : {}),
    ...(up === 'w' || up === 'l' ? { up } : {}),
  };
}

/** Four holes, one in each corner `inset` from both edges (board coordinates from its lower-left corner). */
export function cornerHoles(l: number, w: number, inset: number): { x: number; y: number }[] {
  const i = Math.min(inset, l / 2, w / 2);
  return [{ x: i, y: i }, { x: l - i, y: i }, { x: l - i, y: w - i }, { x: i, y: w - i }].map((p) => ({ x: r2(p.x), y: r2(p.y) }));
}

/** Next free id for a hand-made board. */
export function customBoardId(boards: BoardSpec[]): string {
  let n = 1;
  while (boards.some((b) => b.id === `custom-${n}`)) n++;
  return `custom-${n}`;
}
