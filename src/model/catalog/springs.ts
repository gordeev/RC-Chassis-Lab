import type { SpringSpec } from './types';

/** Bought suspension springs. Wire / outer diameter and free length mm, rate N/mm. */
export const SPRINGS: SpringSpec[] = [
  { id: 'mini-24', name: 'Мини 1/24', wireD: 0.5, od: 6, freeLen: 15, rate: 0.2 },
  { id: 'buggy-16', name: 'Багги 1/16', wireD: 0.8, od: 10, freeLen: 25, rate: 0.5 },
  { id: 'crawler-45', name: 'Краулер 45 мм', wireD: 0.9, od: 12, freeLen: 45, rate: 0.3 },
  { id: 'std-35-soft', name: '1/10 35 мм мягкая', wireD: 1.0, od: 14, freeLen: 35, rate: 0.6 },
  { id: 'std-35-med', name: '1/10 35 мм средняя', wireD: 1.1, od: 14, freeLen: 35, rate: 0.9 },
  { id: 'long-50', name: '1/10 50 мм', wireD: 1.1, od: 14, freeLen: 50, rate: 0.5 },
];
