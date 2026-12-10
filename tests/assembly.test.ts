import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { PRESETS, presetConfig } from '../src/model/presets';
import { ManifoldEvaluator, loadManifold } from '../src/cad/evalManifold';

describe('assembly per preset', () => {
  for (const p of PRESETS) {
    it(`${p.id}: builds, every part evaluates to a solid`, async () => {
      const cfg = presetConfig(p.id);
      const t0 = performance.now();
      const asm = buildAssembly(cfg);
      const errors = asm.warnings.filter((w) => w.level === 'error');
      expect(errors, JSON.stringify(errors)).toEqual([]);
      expect(asm.parts.length).toBeGreaterThan(5);
      expect(asm.instances.length).toBeGreaterThan(asm.parts.length - 1);
      const ev = new ManifoldEvaluator(await loadManifold());
      const bad: string[] = [];
      for (const part of asm.parts) {
        const m = ev.toMesh(part.node);
        if (!(m.volume > 0)) bad.push(`${part.id} vol=${m.volume}`);
      }
      const used = new Set(asm.instances.map((i) => i.part));
      const unused = asm.parts.filter((x) => !used.has(x.id)).map((x) => x.id);
      console.log(p.id, 'parts', asm.parts.length, 'inst', asm.instances.length, 'ms', Math.round(performance.now() - t0), 'warn', asm.warnings.map((w) => w.msg).join(' | '));
      expect(bad).toEqual([]);
      expect(unused).toEqual([]);
    });
  }
});
