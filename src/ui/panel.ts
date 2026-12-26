import type { Config } from '../model/config';
import type { BoardSpec } from '../model/catalog/types';
import { pathIn } from '../assembly/params';
import { paramLimits, type Limit } from '../model/limits';
import { BOARD_CATALOG, SECTIONS, getPath, type Field, type Section } from '../model/schema';
import { fmtNum, h, svgEl } from './dom';
import { icon } from './icons';
import { BoardEditor } from './boardEditor';
import { customBoardId } from '../model/boardSpec';
import { boardAxes, dimOf, packPose, packTurns, turnBoard, turnPack } from '../model/orient';

export interface PanelHandlers {
  change(path: string, value: unknown, commit: boolean): void;
  catalog(path: string, id: string): void;
  boards(next: BoardSpec[]): void;
  /** "show every setting" in the selected-part banner */
  clearFilter(): void;
}

interface Bound {
  field: Field;
  row: HTMLElement;
  sync(c: Config, lim: Record<string, Limit>): void;
}

const OPEN_DEFAULT = new Set(['dims', 'wheels', 'tracks', 'drive']);

export class ParamPanel {
  private bound: Bound[] = [];
  private sections: { s: Section; el: HTMLDetailsElement }[] = [];
  /** selected part: only the settings under these path prefixes are shown */
  private only: { paths: string[]; name: string } | null = null;
  private openBefore: Map<HTMLElement, boolean> | null = null;
  private banner: HTMLElement | null = null;
  private last: Config | null = null;

  constructor(private readonly host: HTMLElement, private readonly h0: PanelHandlers) {}

  render(c: Config) {
    this.host.replaceChildren();
    this.bound = [];
    this.sections = [];
    this.openBefore = null;
    this.banner = h('div', { class: 'filter-banner', hidden: true });
    this.host.append(this.banner);
    for (const s of SECTIONS) {
      const body = h('div', { class: 'sec-body' });
      for (const f of s.fields) body.append(this.field(f));
      if (s.advanced?.length) {
        const adv = h('details', { class: 'adv' }, h('summary', {}, svgEl(icon('sliders')), 'Размеры вручную'));
        const grid = h('div', { class: 'adv-grid' });
        for (const f of s.advanced) grid.append(this.field(f, true));
        adv.append(grid);
        body.append(adv);
      }
      const el = h('details', { class: 'sec', 'data-sec': s.id, open: OPEN_DEFAULT.has(s.id) },
        h('summary', {}, svgEl(icon(s.icon)), h('span', { class: 'sec-title' }, s.title), svgEl(icon('chevron'), 'ico chev')),
        body);
      this.sections.push({ s, el });
      this.host.append(el);
    }
    this.last = c;
    this.filter(this.only?.paths ?? null, this.only?.name ?? '');
  }

  sync(c: Config) {
    this.last = c;
    const lim = paramLimits(c);
    const only = this.only;
    for (const b of this.bound) {
      let vis = 'show' in b.field && b.field.show ? b.field.show(c) : true;
      if (only) vis &&= 'path' in b.field && pathIn(b.field.path, only.paths);
      b.row.hidden = !vis;
      if (vis) b.sync(c, lim);
    }
    for (const { s, el } of this.sections) {
      el.hidden = (s.show ? !s.show(c) : false) || (!!only && !this.bound.some((b) => !b.row.hidden && el.contains(b.row)));
      if (only && !el.hidden) {
        el.open = true;
        const adv = el.querySelector<HTMLDetailsElement>('details.adv');
        if (adv) adv.open = this.bound.some((b) => !b.row.hidden && adv.contains(b.row));
      }
    }
  }

  /**
   * Show only the settings that shape the selected part (`paths` from `partParams`), or all
   * of them again (`null`). Sections open for the part; their old open state comes back after.
   */
  filter(paths: string[] | null, name = '') {
    if (paths && !this.openBefore) this.openBefore = new Map([...this.host.querySelectorAll('details')].map((d) => [d as HTMLElement, (d as HTMLDetailsElement).open]));
    this.only = paths ? { paths, name } : null;
    if (this.banner) {
      this.banner.hidden = !paths;
      this.banner.replaceChildren(...(paths
        ? [h('span', { class: 'filter-name' }, 'Настройки детали ', h('b', {}, `«${name}»`)),
          h('button', { type: 'button', class: 'btn btn-small', onclick: () => this.h0.clearFilter() }, 'Все настройки')]
        : []));
    }
    if (!paths && this.openBefore) {
      for (const [d, open] of this.openBefore) (d as HTMLDetailsElement).open = open;
      this.openBefore = null;
    }
    if (this.last) this.sync(this.last);
    this.host.scrollTop = 0;
  }

  /** Rows of a config path (one path may have several rows, e.g. per-bore selects); only visible ones. */
  private rowsOf(path: string): HTMLElement[] {
    return this.bound.filter((b) => 'path' in b.field && b.field.path === path && !b.row.hidden).map((b) => b.row);
  }

  /** Human label of a config path, for links in the checks list. */
  labelOf(path: string): string | undefined {
    const named = this.bound.filter((x) => 'path' in x.field && x.field.path === path && 'label' in x.field);
    const b = named.find((x) => !x.row.hidden) ?? named[0];
    if (!b || !('label' in b.field)) return undefined;
    const sec = this.sections.find((s) => s.el.contains(b.row))?.s.title;
    return sec && sec !== b.field.label ? `${sec}: ${b.field.label}` : b.field.label;
  }

  /** Mark the rows the current problems point at (error / warn / info), and their sections. */
  flag(levels: Map<string, 'error' | 'warn' | 'info'>) {
    for (const b of this.bound) {
      const lv = 'path' in b.field ? levels.get(b.field.path) : undefined;
      b.row.classList.toggle('row-flag-error', lv === 'error');
      b.row.classList.toggle('row-flag-warn', lv === 'warn' || lv === 'info');
    }
    for (const { el } of this.sections) el.classList.toggle('sec-flag', !!el.querySelector('.row-flag-error'));
  }

  /** Open the section with this path, scroll its row into view and flash it. */
  focus(path: string): boolean {
    // a fix link may point outside the selected part's settings: show them all first
    if (this.only && !this.rowsOf(path).length) this.h0.clearFilter();
    const row = this.rowsOf(path)[0];
    if (!row) return false;
    for (let el: HTMLElement | null = row; el; el = el.parentElement) if (el instanceof HTMLDetailsElement) el.open = true;
    row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    row.classList.remove('row-flash');
    void row.offsetWidth;
    row.classList.add('row-flash');
    row.querySelector<HTMLElement>('input, button, select')?.focus({ preventScroll: true });
    return true;
  }

  private field(f: Field, compact = false): HTMLElement {
    switch (f.kind) {
      case 'number': return this.num(f, compact);
      case 'select': return this.select(f);
      case 'segmented': return this.segmented(f);
      case 'toggle': return this.toggle(f);
      case 'color': return this.color(f);
      case 'catalog': return this.catalog(f);
      case 'boards': return this.boards(f);
      case 'turn': return this.turn(f);
      case 'info': {
        const row = h('p', { class: 'info-line' });
        this.bound.push({ field: f, row, sync: (c) => (row.textContent = f.text(c)) });
        return row;
      }
    }
  }

  private num(f: Extract<Field, { kind: 'number' }>, compact: boolean): HTMLElement {
    const id = `f-${f.path}`;
    const input = h('input', { id, type: 'number', min: f.min, max: f.max, step: f.step, inputmode: 'decimal' });
    const range = h('input', { type: 'range', min: f.min, max: f.max, step: f.step, 'aria-label': f.label });
    const commit = (v: number, done: boolean) => {
      if (!Number.isFinite(v)) return;
      v = Math.min(f.max, Math.max(f.min, v));
      this.h0.change(f.path, v, done);
    };
    range.addEventListener('input', () => {
      input.value = fmtNum(+range.value, f.step);
      setFill();
      commit(+range.value, false);
    });
    range.addEventListener('change', () => commit(+range.value, true));
    input.addEventListener('change', () => commit(+input.value, true));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
    });
    const setFill = () => range.style.setProperty('--fill', `${((+range.value - f.min) / (f.max - f.min)) * 100}%`);
    const why = h('p', { class: 'why', hidden: true });
    const row = h('div', { class: compact ? 'row row-compact' : 'row', title: f.hint ?? '' },
      h('label', { for: id }, f.label, f.hint && !compact ? h('span', { class: 'hint', title: f.hint }, '?') : null),
      h('div', { class: 'num' }, input, f.unit ? h('span', { class: 'unit' }, f.unit) : null),
      compact ? null : range,
      why);
    const pct = (v: number) => `${Math.min(100, Math.max(0, ((v - f.min) / (f.max - f.min)) * 100))}%`;
    this.bound.push({
      field: f,
      row,
      sync: (c, lim) => {
        const v = Number(getPath(c, f.path) ?? 0);
        if (document.activeElement !== input) input.value = fmtNum(v, f.step);
        if (document.activeElement !== range) range.value = String(v);
        setFill();
        // forbidden zones from the rest of the configuration
        const l = lim[f.path];
        range.style.setProperty('--lo', l?.min !== undefined ? pct(l.min) : '0%');
        range.style.setProperty('--hi', l?.max !== undefined ? pct(l.max) : '100%');
        const bad = l ? (l.min !== undefined && v < l.min - 1e-9 ? l.whyMin : l.max !== undefined && v > l.max + 1e-9 ? l.whyMax : undefined) : undefined;
        row.classList.toggle('bad', !!bad);
        why.hidden = !bad;
        if (bad && l) {
          const range2 = l.min !== undefined && v < l.min ? `не меньше ${fmtNum(l.min, f.step)}` : `не больше ${fmtNum(l.max!, f.step)}`;
          why.textContent = `${bad} — ${range2}${f.unit ? ' ' + f.unit : ''}`;
        }
        const tip = [l?.min !== undefined ? `от ${fmtNum(l.min, f.step)}: ${l.whyMin}` : '', l?.max !== undefined ? `до ${fmtNum(l.max, f.step)}: ${l.whyMax}` : ''].filter(Boolean).join('\n');
        range.title = tip;
      },
    });
    return row;
  }

  private select(f: Extract<Field, { kind: 'select' }>): HTMLElement {
    const sel = h('select', { id: `f-${f.path}` }, ...f.options.map((o) => h('option', { value: String(o.value) }, o.label)));
    sel.addEventListener('change', () => {
      const o = f.options.find((x) => String(x.value) === sel.value);
      if (o) this.h0.change(f.path, o.value, true);
    });
    const row = h('div', { class: 'row row-inline' }, h('label', { for: `f-${f.path}` }, f.label), sel);
    this.bound.push({ field: f, row, sync: (c) => (sel.value = String(getPath(c, f.path))) });
    return row;
  }

  private segmented(f: Extract<Field, { kind: 'segmented' }>): HTMLElement {
    const btns = f.options.map((o) => h('button', { type: 'button', class: 'seg-btn', 'data-v': String(o.value), onclick: () => this.h0.change(f.path, o.value, true) }, o.label));
    const row = h('div', { class: 'row' }, h('label', {}, f.label, f.hint ? h('span', { class: 'hint', title: f.hint }, '?') : null), h('div', { class: 'seg', role: 'radiogroup' }, ...btns));
    this.bound.push({
      field: f,
      row,
      sync: (c) => {
        const v = String(getPath(c, f.path));
        for (const b of btns) {
          const on = b.dataset.v === v;
          b.classList.toggle('on', on);
          b.setAttribute('aria-checked', String(on));
        }
      },
    });
    return row;
  }

  private toggle(f: Extract<Field, { kind: 'toggle' }>): HTMLElement {
    const cb = h('input', { type: 'checkbox', id: `f-${f.path}`, role: 'switch' });
    cb.addEventListener('change', () => this.h0.change(f.path, cb.checked, true));
    const row = h('div', { class: 'row row-inline', title: f.hint ?? '' }, h('label', { for: `f-${f.path}` }, f.label), h('label', { class: 'switch' }, cb, h('span')));
    this.bound.push({ field: f, row, sync: (c) => (cb.checked = Boolean(getPath(c, f.path))) });
    return row;
  }

  private color(f: Extract<Field, { kind: 'color' }>): HTMLElement {
    const inp = h('input', { type: 'color', id: `f-${f.path}` });
    inp.addEventListener('input', () => this.h0.change(f.path, inp.value, false));
    inp.addEventListener('change', () => this.h0.change(f.path, inp.value, true));
    const row = h('div', { class: 'row row-inline' }, h('label', { for: `f-${f.path}` }, f.label), inp);
    this.bound.push({ field: f, row, sync: (c) => (inp.value = String(getPath(c, f.path))) });
    return row;
  }

  private catalog(f: Extract<Field, { kind: 'catalog' }>): HTMLElement {
    const sel = h('select', { id: `f-${f.path}`, class: 'cat-select' });
    const custom = h('option', { value: 'custom' }, 'Свои размеры');
    sel.append(...f.items.map((i) => h('option', { value: i.id }, i.name)), custom);
    sel.addEventListener('change', () => this.h0.catalog(f.path, sel.value));
    const desc = h('div', { class: 'cat-desc' });
    const row = h('div', { class: 'row cat' }, h('label', { for: `f-${f.path}` }, f.label), sel, desc);
    this.bound.push({
      field: f,
      row,
      sync: (c) => {
        const id = String(getPath(c, `${f.path}.id`) ?? 'custom');
        sel.value = f.items.some((i) => i.id === id) ? id : 'custom';
        desc.textContent = f.describe(c);
      },
    });
    return row;
  }

  /** Quarter-turn buttons (X / Y / Z) for a board chip or the battery row. */
  private turnButtons(name: string, can: (axis: 'x' | 'y' | 'z') => boolean, turn: (axis: 'x' | 'y' | 'z') => void): HTMLElement {
    const AX = { x: 'длинной оси машины (X)', y: 'поперечной оси (Y)', z: 'вертикали (Z)' } as const;
    return h('span', { class: 'turn-group', role: 'group', 'aria-label': `Повернуть ${name}` },
      ...(['x', 'y', 'z'] as const).map((a) => h('button', { type: 'button', class: 'turn-btn', title: `Повернуть на 90° вокруг ${AX[a]}`, 'aria-label': `Повернуть ${name} вокруг ${a.toUpperCase()}`, disabled: !can(a), onclick: () => turn(a) }, svgEl(icon('rotate')), h('span', {}, a.toUpperCase()))));
  }

  private turn(f: Extract<Field, { kind: 'turn' }>): HTMLElement {
    const pose = h('span', { class: 'cat-desc' });
    const slot = h('span');
    const row = h('div', { class: 'row row-inline turn-row', title: f.hint ?? '' }, h('label', {}, f.label), h('span', { class: 'turn-wrap' }, pose, slot));
    this.bound.push({
      field: f,
      row,
      sync: (c) => {
        pose.textContent = packPose(c.battery);
        slot.replaceChildren(this.turnButtons('аккумулятор', (a) => packTurns(c.battery, a), (a) => this.h0.change('battery', turnPack(c.battery, a), true)));
      },
    });
    return row;
  }

  private boards(f: Extract<Field, { kind: 'boards' }>): HTMLElement {
    const list = h('div', { class: 'board-list' });
    const add = h('select', { class: 'cat-select', 'aria-label': 'Добавить плату' }, h('option', { value: '' }, '+ Добавить плату…'), ...BOARD_CATALOG.map((b) => h('option', { value: b.id }, `${b.name}, ${b.l}×${b.w} мм`)), h('option', { value: 'custom' }, 'Своя плата: размер и отверстия…'));
    let current: BoardSpec[] = [];
    const editor = new BoardEditor(() => (add.hidden = false));
    // a hand-made board, or any board edited: saved as a custom one in its place
    const edit = (i: number) => {
      const b = current[i];
      const custom = b.id.startsWith('custom-');
      add.hidden = true;
      editor.open(b, (nb) => {
        add.hidden = false;
        const out = custom ? nb : { ...nb, id: customBoardId(current), name: nb.name === b.name ? `${b.name} (изм.)` : nb.name };
        this.h0.boards(current.map((x, k) => (k === i ? out : x)));
      }, 'Сохранить');
    };
    add.addEventListener('change', () => {
      if (add.value === 'custom') {
        const id = customBoardId(current);
        add.hidden = true;
        editor.open({ id, name: `Плата ${id.slice(7)}`, role: 'other', l: 50, w: 30, h: 12, holes: [], holeD: 3.2 }, (nb) => {
          add.hidden = false;
          this.h0.boards([...current, nb]);
        });
      } else if (add.value) {
        const b = BOARD_CATALOG.find((x) => x.id === add.value);
        if (b) this.h0.boards([...current, structuredClone(b)]);
      }
      add.value = '';
    });
    const row = h('div', { class: 'row' }, list, add, editor.el);
    this.bound.push({
      field: f,
      row,
      sync: (c) => {
        current = c.boards;
        list.replaceChildren(
          ...(c.boards.length ? c.boards.map((b, i) => h('div', { class: 'chip' },
            h('span', { class: 'chip-name' }, b.name, b.up ? h('span', { class: 'chip-pose' }, ' · стоя') : ''), h('span', { class: 'chip-dim' }, boardAxes(b).map((d) => dimOf(b, d)).join('×')),
            this.turnButtons(b.name, () => true, (a) => this.h0.boards(c.boards.map((x, k) => (k === i ? turnBoard(x, a) : x)))),
            h('button', { type: 'button', class: 'chip-x chip-edit', title: b.id.startsWith('custom-') ? 'Изменить размер и отверстия' : 'Изменить размер и отверстия (станет своей платой)', 'aria-label': `Изменить ${b.name}`, onclick: () => edit(i) }, svgEl(icon('edit'))),
            h('button', { type: 'button', class: 'chip-x', 'aria-label': `Убрать ${b.name}`, onclick: () => this.h0.boards(c.boards.filter((_, k) => k !== i)) }, svgEl(icon('close'))))) : [h('p', { class: 'info-line' }, 'Плат нет — площадка не печатается')]),
        );
      },
    });
    return row;
  }
}
