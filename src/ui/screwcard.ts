/** What the card says about one screw of the 3D view, and about a part's screws. */
import { screwShape, type ScrewAccess } from '../assembly/fasten';
import type { Fixing } from '../assembly/types';
import { screwSpec, type ScrewHead } from '../model/catalog/hardware';
import { fill, h, svgEl } from './dom';
import { icon } from './icons';

export interface ScrewText { title: string; what: string; rows: [string, string][]; stuck: boolean }

const list = (names: string[], max = 4): string => {
  const n = new Map<string, number>();
  for (const x of names) n.set(x, (n.get(x) ?? 0) + 1);
  const all = [...n].map(([x, k]) => (k > 1 ? `${x} ×${k}` : x));
  return all.slice(0, max).join(', ') + (all.length > max ? ` и ещё ${all.length - max}` : '');
};

/** `name` of an instance's part. */
export function screwText(n: number, fix: Fixing[], access: ScrewAccess[], kind: ScrewHead, name: (instance: number) => string): ScrewText {
  const f = fix[n];
  const a = access[n];
  const { head } = screwShape(f, kind);
  const sp = screwSpec(f.m);
  const tool = head.tool === 'key' ? `шестигранник ${head.size} мм` : head.tool === 'driver' ? `отвёртка ${head.size}` : `ключ на ${head.size} или торцевой`;
  const way = a.way === null ? '' : { straight: 'прямо', side: 'коротким концом, сбоку', slant: 'шаром, под углом', spanner: 'сбоку' }[a.way];
  const rows: [string, string][] = [['Инструмент', way ? `${tool}, ${way}` : tool]];
  if (f.nut) {
    const hold = f.twin ? 'по одной с каждой стороны, обе в гнёздах' : f.trap ? 'в гнезде, держать не надо' : f.rest ? 'упирается в стенку, держать не надо' : `держать ключом ${sp.nutAF.toString().replace('.', ',')}${a.nutWay === 'side' ? ' сбоку' : ''}`;
    rows.push([f.twin ? 'Гайки' : 'Гайка', `M${f.m}${f.nut === 'lock' ? ' самоконтрящаяся' : ''}: ${hold}`]);
  } else rows.push(['Резьба', f.into?.length ? 'в покупной детали' : f.grub ? 'в пластике, упирается в вал' : 'нарезает в пластике']);
  if (a.holds.length) rows.push(['Держит', list(a.holds.map(name))]);
  const first = [...a.parts.map(name), ...a.screws.map((k) => `винт (${fix[k].what})`)];
  if (first.length) rows.push([a.way === null ? 'Мешает' : 'Вкрутить до', list(first)]);
  return { title: `${head.name.split(' (')[0]} M${f.m}×${f.len}`, what: f.what, rows, stuck: a.way === null };
}

export function screwCard(host: HTMLElement, t: ScrewText, onClose: () => void): void {
  host.hidden = false;
  fill(host,
    h('div', { class: 'card-head' },
      h('span', { class: `role ${t.stuck ? 'role-bad' : 'role-buy'}` }, t.stuck ? 'Не подлезть' : 'Винт'),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Закрыть', onclick: onClose }, svgEl(icon('close')))),
    h('h4', {}, t.title),
    h('p', { class: 'card-note' }, t.what.charAt(0).toUpperCase() + t.what.slice(1)),
    h('dl', {}, ...t.rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])));
}

/** The screws that hold part `id`, by size: «M3×12 ×4, M3×8 ×2». */
export function partScrews(id: string, fix: Fixing[], access: ScrewAccess[], partOf: (instance: number) => string): string {
  return list(fix.filter((_, n) => access[n]?.holds.some((k) => partOf(k) === id)).map((f) => `M${f.m}×${f.len}`), 6);
}
