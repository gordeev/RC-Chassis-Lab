/**
 * Component catalog: bought-part data plus id lookup and a copy helper.
 * Types live in `types.ts`, one data file per component family.
 */
export type * from './types';

export { MOTORS } from './motors';
export { SERVOS } from './servos';
export { BATTERIES } from './batteries';
export { BOARDS } from './boards';
export { SPRINGS } from './springs';
export { LINEARS } from './linear';

import type { BatterySpec, BoardSpec, LinearSpec, MotorSpec, ServoSpec, SpringSpec } from './types';
import { LINEARS } from './linear';
import { MOTORS } from './motors';
import { SERVOS } from './servos';
import { BATTERIES } from './batteries';
import { BOARDS } from './boards';
import { SPRINGS } from './springs';

export function getMotor(id: string): MotorSpec | undefined {
  return MOTORS.find((m) => m.id === id);
}

export function getServo(id: string): ServoSpec | undefined {
  return SERVOS.find((s) => s.id === id);
}

export function getLinear(id: string): LinearSpec | undefined {
  return LINEARS.find((l) => l.id === id);
}

export function getBattery(id: string): BatterySpec | undefined {
  return BATTERIES.find((b) => b.id === id);
}

export function getBoard(id: string): BoardSpec | undefined {
  return BOARDS.find((b) => b.id === id);
}

export function getSpring(id: string): SpringSpec | undefined {
  return SPRINGS.find((s) => s.id === id);
}

/** Detached copy of a catalog record, so callers can tweak it without editing the catalog. */
export function cloneSpec<T>(spec: T): T {
  return structuredClone(spec);
}
