import type { BatterySpec } from './types';

/**
 * Bought cells and packs. Dimensions mm, capacity mAh, mass g.
 * `cyl`: d / len are defined (voltage, capacity and mass are per cell).
 * `flat`: l / w / h are defined (voltage, capacity and mass are for the pack).
 */
export const BATTERIES: BatterySpec[] = [
  { id: '18650', name: '18650', kind: 'cyl', d: 18.4, len: 65.2, voltage: 3.6, capacity: 3000, mass: 46, chemistry: 'Li-ion' },
  { id: '21700', name: '21700', kind: 'cyl', d: 21.2, len: 70.2, voltage: 3.6, capacity: 4500, mass: 68, chemistry: 'Li-ion' },
  { id: '14500', name: '14500', kind: 'cyl', d: 14.2, len: 50.5, voltage: 3.7, capacity: 800, mass: 20, chemistry: 'Li-ion' },
  { id: '18350', name: '18350', kind: 'cyl', d: 18.4, len: 35.5, voltage: 3.6, capacity: 1000, mass: 25, chemistry: 'Li-ion' },
  { id: 'aa', name: 'AA NiMH', kind: 'cyl', d: 14.5, len: 50.5, voltage: 1.2, capacity: 2000, mass: 27, chemistry: 'NiMH' },
  { id: 'lipo-1s-600', name: 'LiPo 1S 600 мА·ч', kind: 'flat', l: 50, w: 25, h: 8, voltage: 3.7, capacity: 600, mass: 16, chemistry: 'LiPo' },
  { id: 'lipo-2s-1000', name: 'LiPo 2S 1000 мА·ч', kind: 'flat', l: 70, w: 34, h: 14, voltage: 7.4, capacity: 1000, mass: 60, chemistry: 'LiPo' },
  { id: 'lipo-2s-2200', name: 'LiPo 2S 2200 мА·ч', kind: 'flat', l: 108, w: 35, h: 17, voltage: 7.4, capacity: 2200, mass: 120, chemistry: 'LiPo' },
  { id: 'lipo-3s-2200', name: 'LiPo 3S 2200 мА·ч', kind: 'flat', l: 106, w: 34, h: 26, voltage: 11.1, capacity: 2200, mass: 180, chemistry: 'LiPo' },
  { id: 'lipo-2s-5000', name: 'LiPo 2S 5000 мА·ч shorty', kind: 'flat', l: 96, w: 47, h: 25, voltage: 7.4, capacity: 5000, mass: 250, chemistry: 'LiPo' },
];
