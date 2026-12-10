/**
 * Ways out of a problem the checks found: single-setting changes that make it
 * go away without bringing a new one, smallest change first. "Keep everything,
 * change this one setting to …" — the caller lists several as alternatives.
 *
 * Pure: the caller supplies `probe` (build + checks of a config) so this runs
 * in a worker and in Node tests alike.
 */
import { normalizeConfig, type Config } from '../model/config';
import { paramLimits } from '../model/limits';
import { SECTIONS, editPath, getPath, type Field } from '../model/schema';
import { pathIn } from './params';
import type { Warning } from './types';

export interface Remedy {
  path: string;
  value: number | string | boolean;
  /** "Колея: 196 мм (сейчас 180)" */
  label: string;
  /** the fix brings this new warning (no new error): a trade-off, listed after the clean fixes */
  but?: string;
}

/** Identity of a problem across config changes: the producer's key, else the message without its numbers. */
export function problemKey(w: Warning): string {
  return w.key ?? w.msg.replace(/[\d.,]+/g, '#');
}

/** Settings that never fix geometry (looks, names, print/export options). */
const SKIP = [/^name$/, /^print\./, /^boards/, /^battery\.(series|parallel)$/];

interface Candidate {
  field: Extract<Field, { kind: 'number' } | { kind: 'segmented' } | { kind: 'select' } | { kind: 'toggle' }>;
}

/** Schema fields worth trying for `w`, shown for `cfg`: its explicit fix paths first, then its wider scope. */
export function candidates(cfg: Config, w: Warning): Candidate['field'][] {
  const fields: Candidate['field'][] = [];
  for (const s of SECTIONS) {
    if (s.show && !s.show(cfg)) continue;
    for (const f of [...s.fields, ...(s.advanced ?? [])]) {
      if (f.kind !== 'number' && f.kind !== 'segmented' && f.kind !== 'select' && f.kind !== 'toggle') continue;
      if (f.show && !f.show(cfg)) continue;
      if (SKIP.some((re) => re.test(f.path))) continue;
      fields.push(f);
    }
  }
  const explicit = w.paths ?? [];
  const scope = w.scope ?? [];
  const first = fields.filter((f) => explicit.includes(f.path));
  const rest = fields.filter((f) => !explicit.includes(f.path) && pathIn(f.path, scope));
  return [...first, ...rest];
}

const fmt = (v: number): string => String(Math.round(v * 100) / 100).replace('.', ',');

/** Field label, with its section's title when another section has a field of the same name ("Колёса · Ширина"). */
const fieldName = (() => {
  const count = new Map<string, number>();
  const title = new Map<string, string>();
  for (const s of SECTIONS) for (const f of [...s.fields, ...(s.advanced ?? [])]) if ('path' in f && 'label' in f) {
    count.set(f.label, (count.get(f.label) ?? 0) + 1);
    title.set(f.path, s.title);
  }
  return (f: Candidate['field']) => ((count.get(f.label) ?? 0) > 1 ? `${title.get(f.path)} · ${f.label}` : f.label);
})();

function label(f: Candidate['field'], from: unknown, to: number | string | boolean): string {
  const name = fieldName(f);
  if (f.kind === 'number') return `${name}: ${fmt(to as number)}${f.unit ? ' ' + f.unit : ''} (сейчас ${fmt(Number(from))})`;
  if (f.kind === 'toggle') return `${name}: ${to ? 'вкл.' : 'выкл.'}`;
  const opt = (v: unknown) => f.options.find((o) => String(o.value) === String(v))?.label ?? String(v);
  return `${name}: ${opt(to)} (сейчас ${opt(from)})`;
}

export type Probe = (cfg: Config) => Promise<Warning[]>;

/**
 * Search single-setting fixes for `w` on `cfg`. `baseline`: the warnings `cfg`
 * has now (a fix may not add one that is not among them). Numbers: steps
 * doubling away from the current value in both directions up to the field's
 * range (and the live limits), then bisection down to the smallest change.
 */
export async function findRemedies(
  cfg: Config,
  w: Warning,
  baseline: Warning[],
  probe: Probe,
  opts: { max?: number; budget?: number; onFound?: (r: Remedy) => void; onProbe?: (n: number) => void } = {},
): Promise<{ remedies: Remedy[]; probes: number }> {
  const max = opts.max ?? 4;
  const budget = opts.budget ?? 60;
  const target = problemKey(w);
  const known = new Set(baseline.filter((x) => x.level !== 'info').map(problemKey));
  const lim = paramLimits(cfg);
  const out: Remedy[] = [];
  let probes = 0;

  /** null: still there, or a new error; else fixed, maybe at the price of a new warning (`but`) */
  const fixes = async (path: string, value: unknown): Promise<{ but: string | null } | null> => {
    probes++;
    opts.onProbe?.(probes);
    const next = normalizeConfig(editPath(cfg, path, value), cfg);
    // normalisation may clamp the value back: then this is not a change
    const got = getPath(next, path);
    if (typeof value === 'number' ? Math.abs(Number(got) - value) > 1e-6 : got !== value) return null;
    const ws = await probe(next);
    if (ws.some((x) => problemKey(x) === target)) return null;
    const added = ws.filter((x) => x.level !== 'info' && !known.has(problemKey(x)));
    if (added.some((x) => x.level === 'error')) return null;
    return { but: added.length ? added[0].msg : null };
  };
  const found = (f: Candidate['field'], value: number | string | boolean, but: string | null) => {
    const r: Remedy = { path: f.path, value, label: label(f, getPath(cfg, f.path), value), ...(but ? { but } : {}) };
    out.push(r);
    opts.onFound?.(r);
  };

  for (const f of candidates(cfg, w)) {
    if (out.length >= max || probes >= budget) break;
    const cur = getPath(cfg, f.path);
    if (f.kind === 'toggle') {
      const r = await fixes(f.path, !cur);
      if (r) found(f, !cur, r.but);
      continue;
    }
    if (f.kind !== 'number') {
      let soft: [string | number, string] | null = null;
      for (const o of f.options) {
        if (probes >= budget) break;
        if (String(o.value) === String(cur)) continue;
        const r = await fixes(f.path, o.value);
        if (r && !r.but) {
          found(f, o.value, null);
          soft = null;
          break;
        }
        if (r && !soft) soft = [o.value, r.but!];
      }
      if (soft) found(f, soft[0], soft[1]);
      continue;
    }
    const v = Number(cur);
    const l = lim[f.path];
    const lo = Math.max(f.min, l?.min !== undefined && l.min <= v ? l.min : f.min);
    const hi = Math.min(f.max, l?.max !== undefined && l.max >= v ? l.max : f.max);
    const snap = (x: number) => Math.round(x / f.step) * f.step;
    const s0 = Math.max(f.step, snap(Math.abs(v) * 0.02));
    let best: { val: number; but: string | null } | null = null;
    for (const dir of [1, -1]) {
      if (probes >= budget) break;
      let prev = 0;
      for (let d = s0; probes < budget; d *= 2) {
        const end = dir > 0 ? hi : lo;
        const atEnd = dir > 0 ? v + d >= hi : v - d <= lo;
        const x = atEnd ? end : snap(v + dir * d);
        if (x === v) break;
        let hit = await fixes(f.path, x);
        if (hit) {
          // bisect between the last failing and this succeeding step
          let a = prev;
          let b = Math.abs(x - v);
          while (b - a > f.step * 1.5 && probes < budget) {
            const mid = snap((a + b) / 2);
            if (mid <= a || mid >= b) break;
            const r = await fixes(f.path, snap(v + dir * mid));
            if (r) {
              b = mid;
              hit = r;
            } else a = mid;
          }
          const val = Math.round(snap(v + dir * b) * 1000) / 1000;
          // a clean fix beats one with a new warning; then the smaller change wins
          const better = !best || (!hit.but && !!best.but) || (!!hit.but === !!best.but && Math.abs(val - v) < Math.abs(best.val - v));
          if (better) best = { val, but: hit.but };
          break;
        }
        prev = d;
        if (atEnd) break;
      }
    }
    if (best) found(f, best.val, best.but);
  }
  return { remedies: out, probes };
}
