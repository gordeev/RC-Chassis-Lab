import { describe as group, expect, it } from 'vitest';
import { PRESETS, presetConfig } from '../src/model/presets';
import { describe, runChecks } from './helpers/checkRun';

// Every preset is a working car: no parts inside each other, the steered
// wheels reach the configured angle, nothing below the ground.
group('presets pass the functional checks', () => {
  for (const p of PRESETS) {
    it(p.id, async () => {
      const cfg = presetConfig(p.id);
      const { asm, res } = await runChecks(cfg);
      const report = describe(asm, res);
      expect(res.clashes, report).toEqual([]);
      if (res.steer) expect(Math.min(res.steer.left, res.steer.right), report).toBeGreaterThanOrEqual(res.steer.wanted);
      if (res.ground) expect(res.ground.z, report).toBeGreaterThan(0.5);
      expect([...asm.warnings, ...res.warnings].filter((w) => w.level === 'error'), report).toEqual([]);
    }, 60000);
  }
});
