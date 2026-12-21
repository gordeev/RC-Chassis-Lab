/**
 * What dragging a block of the 3D view changes in the config. The battery and the electronics take the place
 * they are dragged to (`Config.place`; the build puts them as near to it as they stand). The steering servo has
 * no place of its own, it stands where the tie rod needs it: along the car the knuckle arm's length moves both,
 * off the beam it goes to the plate, and a servo on its side turns its body to the side it is dragged to.
 */
import { normalizeConfig, wishboned, type Config } from '../model/config';
import type { Block } from './types';

/** The middle line holds a block that comes this close to it. */
const SNAP = 3;
/** Knuckle arms the servo may be dragged with, mm (longer and shorter ones can still be typed in). */
export const ARM_DRAG = { min: 12, max: 36 };
/** So far past the end of its travel on the plate (or back off the beam) the servo changes its mount. */
const REMOUNT = 14;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The config with block `b` (as it stands in the last build of `c`) dragged to `to`. */
export function dragBlock(c: Config, b: Block, to: readonly [number, number]): Config {
  if (b.id !== 'servo') {
    const x = Math.round(clamp(to[0], b.range.x0, b.range.x1));
    const y = clamp(to[1], b.range.y0, b.range.y1);
    return normalizeConfig({ ...c, place: { ...c.place, [b.id]: { on: true, x, y: Math.abs(y) < SNAP ? 0 : Math.round(y) } } }, c);
  }
  const s = { ...c.steering };
  if (b.arm) {
    if (to[0] > b.range.x1 + REMOUNT && !wishboned(c)) s.servoMount = 'bridge';
    else {
      const arm = b.arm.len + (to[0] - b.at[0]) / b.arm.perMm;
      if (Math.abs(to[0] - b.at[0]) > 0.5) s.armLen = Math.round(clamp(arm, ARM_DRAG.min, ARM_DRAG.max) * 2) / 2;
      const lies = s.servoOrient !== 'up';
      if (lies && Math.abs(to[1]) > 6) s.servoOrient = to[1] > 0 ? 'side-left' : 'side-right';
    }
  } else if (to[0] < b.at[0] - REMOUNT) s.servoMount = 'plate';
  return normalizeConfig({ ...c, steering: s }, c);
}

/** The config with block `id` back where the layout puts it by itself. */
export function autoBlock(c: Config, id: Block['id']): Config {
  if (id === 'servo') return normalizeConfig({ ...c, steering: { ...c.steering, armLen: 0 } }, c);
  return normalizeConfig({ ...c, place: { ...c.place, [id]: { ...c.place[id], on: false } } }, c);
}
