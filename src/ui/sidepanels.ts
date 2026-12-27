import { problemKey, type Remedy } from '../assembly/remedies';
import type { Assembly, BomItem, PartGroup, Warning } from '../assembly/types';
import { weightText } from '../assembly/weight';
import type { Config } from '../model/config';
import type { ChecksPayload, PartMeta } from '../worker/protocol';
import { fill, h, svgEl } from './dom';
import { icon } from './icons';

export interface BuildView {
  parts: PartMeta[];
  counts: Map<string, number>;
  bom: BomItem[];
  warnings: Warning[];
  stats: Assembly['stats'];
  /** functional checks of this build; null while they run */
  checks: ChecksPayload | null;
}

const GROUP_TITLE: Record<PartGroup, string> = {
  chassis: 'Шасси',
  drive: 'Трансмиссия',
  steering: 'Рулевое',
  suspension: 'Подвеска',
  wheels: 'Колёса и гусеницы',
  mounts: 'Крепления',
  electronics: 'Электроника',
  hardware: 'Крепёж',
};
const CAT_TITLE: Record<BomItem['category'], string> = {
  printed: 'Печатные детали',
  electronics: 'Электроника',
  drivetrain: 'Механика',
  hardware: 'Крепёж и подшипники',
  material: 'Расходники',
};
const grams = (g: number): string => `${g < 10 ? (Math.round(g * 10) / 10).toString().replace('.', ',') : Math.round(g)} г`;

const size = (p: PartMeta) => p.max.map((v, i) => Math.round(v - p.min[i])).join('×');

export interface SideHandlers {
  select(id: string | null): void;
  /** jump to a parameter row in the settings panel */
  focusParam(path: string): void;
  paramLabel(path: string): string | undefined;
  hover(id: string | null): void;
  stl(id: string): void;
  csv(): void;
  /** look for single-setting fixes of `w` (the other current problems may not get worse) */
  findFix(w: Warning, baseline: Warning[]): void;
  /** apply one found fix */
  applyFix(r: Remedy): void;
}

/** Fix search for one problem (by `problemKey`). */
export interface RemedyState {
  done: boolean;
  probes: number;
  items: Remedy[];
}

export class SidePanels {
  readonly tabs: Record<'parts' | 'bom' | 'checks', HTMLButtonElement>;
  private readonly bodies: Record<'parts' | 'bom' | 'checks', HTMLElement>;
  private rows = new Map<string, HTMLElement>();
  private selected: string | null = null;
  private remedies = new Map<string, RemedyState>();
  private last: BuildView | null = null;

  constructor(host: HTMLElement, private readonly hd: SideHandlers) {
    const mk = (id: 'parts' | 'bom' | 'checks', label: string) =>
      h('button', { type: 'button', role: 'tab', class: 'tab', id: `tab-${id}`, 'aria-controls': `pane-${id}`, onclick: () => this.show(id) }, label);
    this.tabs = { parts: mk('parts', 'Детали'), bom: mk('bom', 'Покупки'), checks: mk('checks', 'Проверки') };
    this.bodies = {
      parts: h('div', { class: 'pane', id: 'pane-parts', role: 'tabpanel' }),
      bom: h('div', { class: 'pane', id: 'pane-bom', role: 'tabpanel' }),
      checks: h('div', { class: 'pane', id: 'pane-checks', role: 'tabpanel' }),
    };
    host.append(h('div', { class: 'tabs', role: 'tablist' }, this.tabs.parts, this.tabs.bom, this.tabs.checks), this.bodies.parts, this.bodies.bom, this.bodies.checks);
    this.show('parts');
  }

  show(id: 'parts' | 'bom' | 'checks') {
    for (const k of Object.keys(this.tabs) as (keyof typeof this.tabs)[]) {
      this.tabs[k].setAttribute('aria-selected', String(k === id));
      this.bodies[k].hidden = k !== id;
    }
  }

  render(v: BuildView, cfg: Config) {
    this.last = v;
    this.renderParts(v, cfg);
    this.renderBom(v);
    this.renderChecks(v);
  }

  /** Fix search progress for one problem; null clears every search (the config changed). */
  setRemedies(key: string | null, st?: RemedyState) {
    if (key === null) this.remedies.clear();
    else if (st) this.remedies.set(key, st);
    if (this.last) this.renderChecks(this.last);
  }

  private remedyBlock(w: Warning, all: Warning[]): HTMLElement | null {
    if (w.level === 'info' || (!w.paths?.length && !w.scope?.length)) return null;
    const st = this.remedies.get(problemKey(w));
    const stop = (e: Event) => e.stopPropagation();
    if (!st) {
      return h('div', { class: 'remedy' }, h('button', { type: 'button', class: 'remedy-find', onclick: (e: Event) => { stop(e); this.hd.findFix(w, all); } }, 'Подобрать решение'));
    }
    const head = st.done
      ? st.items.length
        ? 'Можно так (остальное без изменений):'
        : `Одной настройкой не исправить (проверено ${st.probes} вариантов) — меняйте отмеченные параметры вместе`
      : `Подбираю… проверено ${st.probes}`;
    return h('div', { class: 'remedy', onclick: stop },
      h('span', { class: st.done ? 'remedy-head' : 'remedy-head remedy-busy' }, st.done ? null : h('span', { class: 'spin' }), head),
      ...[...st.items].sort((p, q) => Number(!!p.but) - Number(!!q.but)).map((r) => h('button', { type: 'button', class: r.but ? 'remedy-btn remedy-but' : 'remedy-btn', title: 'Применить', onclick: (e: Event) => { stop(e); this.hd.applyFix(r); } },
        r.label, r.but ? h('span', { class: 'remedy-note' }, `но появится: ${r.but.replace(/\s*[—:].*$/, '')}`) : null)));
  }

  private renderParts(v: BuildView, cfg: Config) {
    this.rows.clear();
    const printed = v.parts.filter((p) => p.role === 'print');
    const bought = v.parts.filter((p) => p.role === 'buy');
    const total = printed.reduce((n, p) => n + (v.counts.get(p.id) ?? 1), 0);
    const groups = new Map<PartGroup, PartMeta[]>();
    for (const p of printed) groups.set(p.group, [...(groups.get(p.group) ?? []), p]);
    const w = v.stats.weight;
    const out: (HTMLElement | null)[] = [
      h('p', { class: 'pane-lead' }, `${total} деталей к печати${w ? `, около ${Math.round(w.print)} г пластика (${cfg.print.material}${v.parts.some((p) => p.role === 'print' && p.material === 'TPU') ? ' и TPU' : ''})` : ''}. Стол ${cfg.print.bedX}×${cfg.print.bedY}×${cfg.print.bedZ} мм.`),
      w ? h('p', { class: 'pane-lead' }, `Готовая машина ≈ ${Math.round(w.total)} г: ${weightText(w)}.`) : null,
    ];
    for (const [g, list] of groups) {
      out.push(h('h3', { class: 'pane-h' }, GROUP_TITLE[g]));
      for (const p of list) out.push(this.partRow(p, v.counts.get(p.id) ?? 1, true));
    }
    if (bought.length) {
      out.push(h('h3', { class: 'pane-h' }, 'Покупные узлы в сборке'));
      for (const p of bought) out.push(this.partRow(p, v.counts.get(p.id) ?? 1, false));
    }
    this.bodies.parts.replaceChildren(...out.filter((x) => x !== null));
    this.highlight(this.selected);
  }

  private partRow(p: PartMeta, qty: number, printed: boolean): HTMLElement {
    const row = h('div', { class: `part${printed ? '' : ' part-buy'}${p.fitsBed ? '' : ' part-bad'}`, tabindex: 0, role: 'button', 'data-id': p.id },
      h('span', { class: 'part-qty' }, `${qty}×`),
      h('span', { class: 'part-main' },
        h('span', { class: 'part-name' }, p.name),
        h('span', { class: 'part-meta' }, printed ? `${size(p)} мм, ${(p.volume / 1000).toFixed(1)} см³${p.material ? `, ${p.material}` : ''}` : p.spec ?? size(p) + ' мм')),
      !p.fitsBed ? h('span', { class: 'badge badge-warn', title: 'Не помещается на стол' }, 'стол') : null,
      printed ? h('button', { type: 'button', class: 'btn-ghost btn-small', title: `Скачать STL: ${p.name}`, onclick: (e: Event) => { e.stopPropagation(); this.hd.stl(p.id); } }, 'STL') : null);
    row.addEventListener('click', () => this.hd.select(this.selected === p.id ? null : p.id));
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.hd.select(this.selected === p.id ? null : p.id);
      }
    });
    row.addEventListener('mouseenter', () => this.hd.hover(p.id));
    row.addEventListener('mouseleave', () => this.hd.hover(null));
    this.rows.set(p.id, row);
    return row;
  }

  highlight(id: string | null) {
    this.selected = id;
    for (const [k, r] of this.rows) r.classList.toggle('on', k === id);
    if (id) this.rows.get(id)?.scrollIntoView({ block: 'nearest' });
  }

  hoverRow(id: string | null) {
    for (const [k, r] of this.rows) r.classList.toggle('hover', k === id);
  }

  private renderBom(v: BuildView) {
    const cats = new Map<BomItem['category'], BomItem[]>();
    for (const b of v.bom) if (b.category !== 'printed') cats.set(b.category, [...(cats.get(b.category) ?? []), b]);
    const out: HTMLElement[] = [
      h('div', { class: 'pane-actions' },
        h('p', { class: 'pane-lead' }, 'Что купить для сборки. Печатные детали — на вкладке «Детали».'),
        h('button', { type: 'button', class: 'btn-ghost btn-small', onclick: () => this.hd.csv() }, svgEl(icon('download')), 'CSV')),
    ];
    for (const [cat, items] of cats) {
      out.push(h('h3', { class: 'pane-h' }, CAT_TITLE[cat]));
      out.push(h('table', { class: 'bom' }, h('tbody', {}, ...items.map((b) => h('tr', {},
        h('td', { class: 'bom-qty' }, `${b.qty}${b.unit ? ' ' + b.unit : ''}`),
        h('td', {}, h('span', { class: 'part-name' }, b.name), h('span', { class: 'part-meta' }, b.spec + (b.note ? `. ${b.note}` : ''))))))));
    }
    this.bodies.bom.replaceChildren(...out);
  }

  private renderChecks(v: BuildView) {
    const all = [...v.warnings, ...(v.checks?.warnings ?? [])];
    const n = all.filter((w) => w.level !== 'info').length;
    const errs = all.some((w) => w.level === 'error');
    fill(this.tabs.checks, 'Проверки', n ? h('span', { class: errs ? 'tab-count tab-count-err' : 'tab-count' }, String(n)) : null);
    const order = { error: 0, warn: 1, info: 2 } as const;
    const list = all.sort((a, b) => order[a.level] - order[b.level]);
    const clashOf = new Map((v.checks?.clashes ?? []).map((c) => [c.a, c]));
    const items = list.map((w) => {
      // the settings that fix it, as links to their rows
      const fixes = (w.paths ?? []).map((p) => [p, this.hd.paramLabel(p)] as const).filter((x): x is readonly [string, string] => !!x[1]);
      const fixRow = fixes.length
        ? h('span', { class: 'check-fix' }, 'Исправить: ', ...fixes.map(([p, label]) => h('button', { type: 'button', class: 'fix-link', onclick: (e: Event) => { e.stopPropagation(); this.hd.focusParam(p); } }, label)))
        : null;
      const li = h('li', { class: `check check-${w.level}` }, svgEl(icon(w.level === 'error' ? 'error' : w.level === 'warn' ? 'warn' : 'info')), h('span', { class: 'check-body' }, h('span', {}, w.msg), fixRow, v.checks ? this.remedyBlock(w, all) : null));
      // a clash line selects one of the two parts
      const m = /^«(.+?)» пересекается с «(.+?)»/.exec(w.msg);
      const part = w.parts?.length && m ? v.parts.find((p) => p.id === w.parts![0]) : m ? v.parts.find((p) => p.name === m[1]) : undefined;
      if (part && clashOf.size) {
        li.classList.add('check-link');
        li.addEventListener('click', () => this.hd.select(part.id));
      }
      return li;
    });
    const passed = (v.checks?.passed ?? []).map((t) => h('li', { class: 'check check-ok' }, svgEl(icon('ok')), h('span', {}, t)));
    const pending = v.checks ? null : h('li', { class: 'check check-pending' }, h('span', { class: 'spin' }), h('span', {}, 'Проверяю пересечения, поворот колёс и клиренс…'));
    this.bodies.checks.replaceChildren(
      list.length === 0 && v.checks && passed.length === 0
        ? h('div', { class: 'empty' }, svgEl(icon('ok'), 'ico ico-ok'), h('p', {}, 'Размеры согласованы: всё помещается, зазоры соблюдены.'))
        : h('ul', { class: 'checks' }, pending, ...items, ...passed),
    );
  }
}

export function statsStrip(host: HTMLElement, v: BuildView, cfg: Config) {
  const [L, W, H] = v.stats.overall.map((x) => Math.round(x));
  const w = v.stats.weight;
  const items: [string, string, string?][] = [
    ['Габарит', `${L}×${W}×${H} мм`],
    ...(w ? [['Вес', `≈ ${Math.round(w.total)} г`, `Готовая машина: ${weightText(w)}`] as [string, string, string]] : []),
    ['Передача', `${v.stats.gearRatio.toFixed(1)} : 1`],
  ];
  if (v.stats.topSpeedKmh) items.push(['Скорость', `≈ ${v.stats.topSpeedKmh.toFixed(v.stats.topSpeedKmh < 10 ? 1 : 0)} км/ч`]);
  if (v.checks?.steer) {
    const st = v.checks.steer;
    const a = Math.min(st.left, st.right);
    items.push(['Поворот колёс', a < st.wanted ? `±${a}° из ${st.wanted}°` : `±${a}°`]);
  }
  if (v.checks?.ground) items.push(['Клиренс', `${Math.max(0, Math.round(v.checks.ground.z))} мм`]);
  if (v.stats.turnRadius) items.push(['Разворот', `R ${Math.round(v.stats.turnRadius)} мм`]);
  else if (cfg.steering.kind === 'skid') items.push(['Разворот', cfg.type === 'screw' && cfg.augers.count === 2 ? 'на месте, на рыхлом' : 'на месте']);
  if (v.stats.trackLinks) items.push(['Траки', `${v.stats.trackLinks / 2} на борт`]);
  if (v.stats.beltTeeth) items.push(['Ремень', `${v.stats.beltTeeth} зубьев`]);
  if (w) items.push(['Пластик', `≈ ${Math.round(w.print)} г`]);
  host.replaceChildren(...items.map(([k, val, title]) => h('div', { class: 'stat', ...(title ? { title } : {}) }, h('span', { class: 'stat-k' }, k), h('span', { class: 'stat-v' }, val))));
}

export function partCard(host: HTMLElement, p: PartMeta | undefined, qty: number, screws: string, onStl: (id: string) => void, onClose: () => void) {
  if (!p) {
    host.hidden = true;
    return;
  }
  host.hidden = false;
  fill(host,
    h('div', { class: 'card-head' },
      h('span', { class: `role role-${p.role}` }, p.role === 'print' ? 'Печать' : 'Покупка'),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Закрыть', onclick: onClose }, svgEl(icon('close')))),
    h('h4', {}, p.name),
    h('dl', {},
      h('dt', {}, 'Количество'), h('dd', {}, `${qty} шт.`),
      h('dt', {}, 'Габарит'), h('dd', {}, `${size(p)} мм`),
      h('dt', {}, 'Вес'), h('dd', {}, `≈ ${grams(p.grams)}${qty > 1 ? `, все ${grams(p.grams * qty)}` : ''}`),
      p.role === 'print' ? [h('dt', {}, 'Объём'), h('dd', {}, `${(p.volume / 1000).toFixed(1)} см³`), h('dt', {}, 'Материал'), h('dd', {}, p.material ?? '—')] : null,
      p.spec ? [h('dt', {}, 'Спецификация'), h('dd', {}, p.spec)] : null,
      screws ? [h('dt', {}, 'Крепёж'), h('dd', {}, screws)] : null),
    p.note ? h('p', { class: 'card-note' }, p.note) : null,
    p.role === 'print' ? h('button', { type: 'button', class: 'btn btn-small', onclick: () => onStl(p.id) }, svgEl(icon('download')), 'Скачать STL') : null,
  );
}
