import { describe, expect, it } from 'vitest';
import { depths } from './helpers/driveDepth';

// the test drive's contacts against the parts' own meshes: nothing may sink into an obstacle
describe('test drive: the shapes that touch the ground are the real ones', () => {
  for (const [type, variant, zones] of [
    ['tank', '', ['порог 40 мм', 'горка 45°', 'бревно 30 мм']],
    ['skid', '', ['порог 40 мм', 'горка 25°', 'гребёнка']],
    ['screw', 'quad', ['косогор 30°', 'горка 35°', 'камни']],
    ['crawler', '', ['порог 40 мм', 'камни', 'косогор 30°']],
    ['buggy', '', ['камни', 'канава 120 мм', 'горка 25°']],
  ] as const) it(`${type} ${variant} goes into no obstacle`.replace('  ', ' '), async () => {
    for (const d of await depths(type, variant, [...zones])) expect(d.deep, `${d.zone}: ${d.part}`).toBeLessThan(3.6);
  }, 60000);
});
