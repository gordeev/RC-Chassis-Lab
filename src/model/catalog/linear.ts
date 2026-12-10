import type { LinearSpec } from './types';

/**
 * Micro linear steppers: 2-phase 4-wire, planetary gearhead, lead screw with a slider on a U-frame.
 * Dimensions are estimates from seller photos (12 mm stroke, ~34 mm long): measure and edit.
 */
export const LINEARS: LinearSpec[] = [
  {
    id: 'ls5-12',
    name: 'Линейный шаговый Ø5 мм, ход 12 мм',
    len: 34,
    frameW: 6.5,
    h: 6,
    motorD: 5,
    motorL: 13,
    stroke: 12,
    sliderL: 5,
    pinD: 1.4,
    holeSpacing: 17,
    holeD: 1.4,
    voltage: 5,
    ohm: 10,
    mass: 3,
    approx: true,
  },
  {
    id: 'ls44-12',
    name: 'Линейный шаговый Ø4.4 мм, ход 12 мм',
    len: 34,
    frameW: 6,
    h: 5.5,
    motorD: 4.4,
    motorL: 12,
    stroke: 12,
    sliderL: 5,
    pinD: 1.2,
    holeSpacing: 17,
    holeD: 1.2,
    voltage: 5,
    ohm: 10,
    mass: 2.5,
    approx: true,
  },
];
