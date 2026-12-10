import type { BoardSpec } from './types';

/**
 * Bought electronic boards. Body l x w x h in mm, holes are mounting hole centres
 * from the board's lower-left corner (x along l, y along w); holeD 0 = no mounting holes.
 */
export const BOARDS: BoardSpec[] = [
  { id: 'esc-brushed-30a', name: 'Коллекторный регулятор 30 А', role: 'esc', l: 46, w: 35, h: 16, holes: [], holeD: 0 },
  { id: 'esc-brushed-micro', name: 'Микро-регулятор 10 А', role: 'esc', l: 26, w: 16, h: 6, holes: [], holeD: 0 },
  { id: 'esc-bl-60a', name: 'Бесколлекторный регулятор 60 А', role: 'esc', l: 48, w: 37, h: 30, holes: [], holeD: 0 },
  { id: 'rx-4ch', name: 'Приёмник 4 канала', role: 'rx', l: 35, w: 22, h: 12, holes: [], holeD: 0 },
  { id: 'rx-micro', name: 'Приёмник микро', role: 'rx', l: 22, w: 12, h: 5, holes: [], holeD: 0 },
  {
    id: 'nano',
    name: 'Arduino Nano',
    role: 'mcu',
    l: 43.2,
    w: 18,
    h: 8,
    holes: [
      { x: 1.27, y: 1.27 },
      { x: 41.9, y: 1.27 },
      { x: 1.27, y: 16.73 },
      { x: 41.9, y: 16.73 },
    ],
    holeD: 1.8,
  },
  {
    id: 'uno',
    name: 'Arduino Uno',
    role: 'mcu',
    l: 68.6,
    w: 53.3,
    h: 15,
    holes: [
      { x: 14, y: 2.5 },
      { x: 15.3, y: 50.7 },
      { x: 66.1, y: 7.6 },
      { x: 66.1, y: 35.5 },
    ],
    holeD: 3.2,
  },
  { id: 'esp32-devkit', name: 'ESP32 DevKit', role: 'mcu', l: 54.4, w: 27.9, h: 10, holes: [], holeD: 0 },
  {
    id: 'l298n',
    name: 'Драйвер L298N',
    role: 'driver',
    l: 43,
    w: 43,
    h: 27,
    holes: [
      { x: 3, y: 3 },
      { x: 40, y: 3 },
      { x: 3, y: 40 },
      { x: 40, y: 40 },
    ],
    holeD: 3.0,
  },
  { id: 'tb6612', name: 'Драйвер TB6612', role: 'driver', l: 20.3, w: 20.3, h: 4, holes: [], holeD: 0 },
  {
    id: 'buck-lm2596',
    name: 'Понижающий DC-DC',
    role: 'bec',
    l: 43,
    w: 21,
    h: 14,
    holes: [
      { x: 6.5, y: 15.5 },
      { x: 36.5, y: 5.5 },
    ],
    holeD: 3.0,
  },
];
