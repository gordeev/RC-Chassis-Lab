import { describe, expect, it } from 'vitest';
import { MOTORS } from '../src/model/catalog';
import { normalizeConfig } from '../src/model/config';
import { variantConfig } from '../src/model/presets';
import { describe as report, runChecks } from './helpers/checkRun';

// the screw-propelled vehicle (screw.test.ts) with every motor of the catalogue
describe('screw-propelled vehicle: motors', () => {
  it('takes any motor of the catalogue, or says why not', async () => {
    for (const m of MOTORS) {
      const c = normalizeConfig({ motor: m, augers: { d: 64 }, body: { track: 200, width: 90 } }, variantConfig('screw', ''));
      const r = await runChecks(c);
      expect(r.res.clashes, `${m.id}: ${report(r.asm, r.res)}`).toHaveLength(0);
      expect(r.res.warnings.filter((w) => w.key?.startsWith('fix:')).map((w) => w.msg), m.id).toEqual([]);
      const why = r.asm.warnings.filter((w) => w.level === 'error').map((w) => w.msg);
      if (m.gearbox || m.holeSpacing > 0) expect(why, m.id).toEqual([]);
      else expect(why.join('\n'), m.id).toMatch(/нет отверстий в торце/);
    }
  });
});
