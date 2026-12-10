import { describe as group, expect, it } from 'vitest';
import { candidates, findRemedies, problemKey } from '../src/assembly/remedies';
import type { Warning } from '../src/assembly/types';
import { mergeDeep, normalizeConfig, type Config } from '../src/model/config';
import { presetConfig } from '../src/model/presets';
import { editPath } from '../src/model/schema';
import { describe, runChecks } from './helpers/checkRun';

const problem: Warning = { level: 'error', msg: 'X мешает Y', key: 'clash:x|y', paths: ['body.width', 'body.track'], scope: ['wheels'] };

group('fix search', () => {
  it('tries the explicit fix paths first, then the wider scope; never looks or print settings', () => {
    const cfg = presetConfig('crawler');
    const paths = candidates(cfg, problem).map((f) => f.path);
    expect(paths.slice(0, 2).sort()).toEqual(['body.track', 'body.width']);
    expect(paths).toContain('wheels.d');
    expect(paths.some((p) => p.startsWith('print.') || p === 'name')).toBe(false);
    // coil-only fields stay out on a leaf-sprung chassis
    expect(candidates(cfg, { ...problem, scope: ['suspension'] }).some((f) => f.path === 'suspension.spring.od')).toBe(false);
  });

  it('finds the smallest single change, both ways, and skips changes that bring a new error', async () => {
    const cfg = presetConfig('crawler'); // track 180, width 76
    const probe = async (c: Config): Promise<Warning[]> => {
      const out: Warning[] = [];
      if (c.body.track < 193 && c.body.width > 70) out.push(problem);
      if (c.body.width < 72) out.push({ level: 'error', msg: 'рама уже редуктора', key: 'narrow' });
      return out;
    };
    const { remedies } = await findRemedies(cfg, problem, [problem], probe, { budget: 80 });
    const byPath = new Map(remedies.map((r) => [r.path, r]));
    expect(byPath.get('body.track')?.value).toBe(193);
    expect(byPath.get('body.track')?.label).toBe('Колея: 193 мм (сейчас 180)');
    // narrowing the frame to 70 would clear it, but 70 < 72 is a new error
    expect(byPath.has('body.width')).toBe(false);
  });

  it('a fix that brings a new warning comes with "but"', async () => {
    const cfg = presetConfig('crawler'); // clearance 71
    const w: Warning = { level: 'warn', msg: 'Реальный клиренс 36 мм вместо 71', key: 'ground:axle', paths: ['body.clearance'] };
    const probe = async (c: Config): Promise<Warning[]> => (c.body.clearance > 59 ? [w] : [{ level: 'warn', msg: 'Кардан передний короткий (47 мм): мало хода' }]);
    const { remedies } = await findRemedies(cfg, w, [w], probe);
    expect(remedies[0]).toMatchObject({ path: 'body.clearance', value: 59, but: 'Кардан передний короткий (47 мм): мало хода' });
  });

  it('problem keys ignore sizes in the message', () => {
    expect(problemKey({ level: 'warn', msg: 'Клиренс рамы поднят на 16 мм' })).toBe(problemKey({ level: 'warn', msg: 'Клиренс рамы поднят на 24 мм' }));
  });

  it('real geometry: a found fix for the coil crawler shock/C-hub clash really clears it', async () => {
    const base = presetConfig('crawler');
    const cfg = normalizeConfig(mergeDeep(base, { suspension: { kind: 'coil' } }), base);
    const { asm, res } = await runChecks(cfg);
    const all = [...asm.warnings, ...res.warnings];
    const w = all.find((x) => x.key === 'clash:c-hub-plate|shock')!;
    const probe = async (c: Config) => {
      const r = await runChecks(c);
      return [...r.asm.warnings, ...r.res.warnings];
    };
    const { remedies } = await findRemedies(cfg, w, all, probe, { max: 1, budget: 20 });
    expect(remedies.length).toBe(1);
    const r = remedies[0];
    const fixed = normalizeConfig(editPath(cfg, r.path, r.value), cfg);
    const after = await runChecks(fixed);
    expect(after.res.warnings.some((x) => x.key === 'clash:c-hub-plate|shock'), describe(after.asm, after.res)).toBe(false);
  }, 120000);
});
