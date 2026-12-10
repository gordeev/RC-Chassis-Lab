import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { partParams, pathIn } from '../src/assembly/params';
import type { Config } from '../src/model/config';
import { PRESETS, presetConfig } from '../src/model/presets';
import { SECTIONS, type Field } from '../src/model/schema';

/** Settings rows the panel would show for `c` under the given prefixes. */
function visibleRows(c: Config, prefixes: string[]): string[] {
  const out: string[] = [];
  for (const s of SECTIONS) {
    if (s.show && !s.show(c)) continue;
    for (const f of [...s.fields, ...(s.advanced ?? [])] as Field[]) {
      if (!('path' in f) || ('show' in f && f.show && !f.show(c))) continue;
      if (pathIn(f.path, prefixes)) out.push(f.path);
    }
  }
  return out;
}

// Selecting a part narrows the settings panel to what shapes it: every part must lead somewhere.
describe('selected part -> its settings', () => {
  it('every part of every preset (printed and bought) has visible settings', () => {
    for (const p of PRESETS) {
      for (const mk of ['print', 'buy']) {
        const c = presetConfig(p.id);
        for (const k of Object.keys(c.make)) (c.make as Record<string, string>)[k] = mk;
        for (const part of buildAssembly(c).parts) {
          const paths = partParams(part.id);
          expect(paths, `${p.id} ${part.id}`).not.toBeNull();
          expect(visibleRows(c, paths!).length, `${p.id} ${part.id}`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('prefix match is by whole path segments', () => {
    expect(pathIn('servo.bodyL', ['servo'])).toBe(true);
    expect(pathIn('body.trackRear', ['body.track'])).toBe(false);
    expect(pathIn('body.track', ['body'])).toBe(true);
  });

  it('motor mount shows motor and drive settings only', () => {
    const c = presetConfig('buggy');
    const id = buildAssembly(c).parts.find((x) => x.id.startsWith('motor-mount'))!.id;
    const rows = visibleRows(c, partParams(id)!);
    expect(rows.some((r) => r.startsWith('motor'))).toBe(true);
    expect(rows.every((r) => r.startsWith('motor') || r.startsWith('drive.') || r === 'body.clearance')).toBe(true);
  });
});
