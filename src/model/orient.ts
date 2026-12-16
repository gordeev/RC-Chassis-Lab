import type { BoardSpec } from './catalog/types';

/**
 * Board orientation on the electronics deck: which of the board's own sizes (l, w, h = with its parts) lies
 * along the vehicle's X, Y and Z. Shared by the panel's turn buttons and the deck layout, so a turn the
 * user asks for is the turn that gets built.
 */
export type Dim = 'l' | 'w' | 'h';
export type Axes = [Dim, Dim, Dim];

type Oriented = Pick<BoardSpec, 'l' | 'w' | 'up' | 'rot'>;

/**
 * Flat (`up` 'h', the default): the long side along X, or across with `rot` 90. Standing on an edge (`up`
 * 'w': on its long edge, 'l': on its short edge): the board's face along X (its thickness along Y), or
 * along Y with `rot` 90.
 */
export function boardAxes(b: Oriented): Axes {
  const up = b.up ?? 'h';
  if (up === 'h') {
    const long: Dim = b.l >= b.w ? 'l' : 'w';
    const short: Dim = long === 'l' ? 'w' : 'l';
    return b.rot === 90 ? [short, long, 'h'] : [long, short, 'h'];
  }
  const face: Dim = up === 'w' ? 'l' : 'w';
  return b.rot === 90 ? ['h', face, up] : [face, 'h', up];
}

/** `up` and `rot` that put the board's sizes along X, Y, Z as `ax` says. */
export function fromAxes(b: Pick<BoardSpec, 'l' | 'w'>, ax: Axes): { up: Dim; rot: 0 | 90 } {
  const up = ax[2];
  if (up === 'h') return { up, rot: ax[0] === (b.l >= b.w ? 'l' : 'w') ? 0 : 90 };
  return { up, rot: ax[0] === 'h' ? 90 : 0 };
}

/** The board turned a quarter about the vehicle's X, Y or Z axis. */
export function turnBoard<T extends Oriented>(b: T, axis: 'x' | 'y' | 'z'): T {
  const [x, y, z] = boardAxes(b);
  const ax: Axes = axis === 'z' ? [y, x, z] : axis === 'x' ? [x, z, y] : [z, y, x];
  const { up, rot } = fromAxes(b, ax);
  const { up: _u, rot: _r, ...rest } = b;
  return { ...rest, ...(up !== 'h' ? { up } : {}), ...(rot === 90 ? { rot: 90 } : {}) } as T;
}

export const dimOf = (b: Pick<BoardSpec, 'l' | 'w' | 'h'>, d: Dim): number => (d === 'l' ? b.l : d === 'w' ? b.w : b.h);

/**
 * Battery pack orientation: `up` names the pack size that stands up ('h' flat, the default; 'w' on its side
 * — for a cell pack: the cells stacked instead of side by side; 'l' on its end, flat packs only), `rot` 90
 * turns it the other way round (along / across the car) from the automatic choice.
 */
export interface PackTurn { kind: 'cyl' | 'flat'; up?: 'w' | 'l'; rot?: 0 | 90 }

/** The pack turned a quarter: 'z' along/across, 'x' about its length (onto its side), 'y' about its width (onto its end). */
export function turnPack<T extends PackTurn>(b: T, axis: 'x' | 'y' | 'z'): T {
  const up = b.up ?? 'h';
  let rot = b.rot === 90;
  let next: 'h' | 'w' | 'l' = up;
  if (axis === 'z') rot = !rot;
  else if (axis === 'x') {
    // (l, w, h) <-> (l, h, w); on its end (h, w, l) rolls to (h, l, w): on its side, turned
    if (up === 'l') { next = 'w'; rot = !rot; } else next = up === 'h' ? 'w' : 'h';
  } else {
    if (b.kind === 'cyl') return b; // cells do not stand on end in the holder
    if (up === 'w') { next = 'l'; rot = !rot; } else next = up === 'h' ? 'l' : 'h';
  }
  // explicit 'h' / 0 so a merge over the old spec clears them (normalizeConfig drops both)
  return { ...b, up: next, rot: rot ? 90 : 0 } as T;
}

/** Whether the pack can turn about `axis` (a cell pack does not stand on end). */
export const packTurns = (b: PackTurn, axis: 'x' | 'y' | 'z'): boolean => !(axis === 'y' && b.kind === 'cyl');

/** Words for the pack's orientation, for the panel. */
export function packPose(b: PackTurn): string {
  const up = b.up ?? 'h';
  const pose = b.kind === 'cyl' ? (up === 'w' ? 'ячейки стопкой' : 'ячейки в ряд') : up === 'w' ? 'на боку' : up === 'l' ? 'на торце' : 'лёжа';
  return b.rot === 90 ? `${pose}, повёрнут на 90°` : pose;
}
