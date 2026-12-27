import { boardGrams } from '../assembly/weight';
import type { BoardRole, BoardSpec } from '../model/catalog/types';
import { cornerHoles, normalizeBoard } from '../model/boardSpec';
import { h, svgEl } from './dom';
import { icon } from './icons';

/** Hole sizes offered for a hand-made board (clearance for the screw that self-taps into the standoff). */
const HOLE_D: { d: number; label: string }[] = [
  { d: 0, label: 'Без отверстий (клипсы)' },
  { d: 1.8, label: 'Ø1,8 — M1.6' },
  { d: 2.2, label: 'Ø2,2 — M2' },
  { d: 2.75, label: 'Ø2,75 — M2.5' },
  { d: 3.2, label: 'Ø3,2 — M3' },
];

const ROLES: { v: BoardRole; label: string }[] = [
  { v: 'other', label: 'Другое' },
  { v: 'mcu', label: 'Контроллер' },
  { v: 'rx', label: 'Приёмник' },
  { v: 'driver', label: 'Драйвер моторов' },
  { v: 'esc', label: 'Регулятор (ESC)' },
  { v: 'bec', label: 'Питание (BEC, DC-DC)' },
];

const SVG = 'http://www.w3.org/2000/svg';
const snap = (v: number) => Math.round(v * 2) / 2;
const mm = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',');

/**
 * Hand-made board: name, role, size, hole size and holes placed on a drawing of the board (click to add,
 * click a hole to remove, or four in the corners at an inset), each hole's position editable in mm.
 * The deck puts its standoffs (or a standing bracket's) right under them.
 */
export class BoardEditor {
  readonly el: HTMLElement;
  private b: BoardSpec = { id: '', name: '', role: 'other', l: 50, w: 30, h: 12, holes: [], holeD: 0 };
  private onSave: (b: BoardSpec) => void = () => {};
  private readonly name = h('input', { type: 'text', class: 'be-name', 'aria-label': 'Название платы', maxlength: 80 });
  private readonly role = h('select', { 'aria-label': 'Назначение платы' }, ...ROLES.map((r) => h('option', { value: r.v }, r.label)));
  private readonly L = num('Длина', 5, 300);
  private readonly W = num('Ширина', 5, 300);
  private readonly H = num('Высота с деталями', 1, 100);
  private readonly under = num('Высота ножек снизу', 0, 30);
  private readonly mass = num('Вес платы', 0, 2000);
  private readonly holeD = h('select', { 'aria-label': 'Диаметр отверстий' }, ...HOLE_D.map((o) => h('option', { value: o.d }, o.label)));
  private readonly inset = num('Отступ от края', 1, 30);
  private readonly draw = document.createElementNS(SVG, 'svg');
  private readonly list = h('div', { class: 'be-holes' });
  private readonly save = h('button', { type: 'button', class: 'btn btn-small' }, 'Добавить');

  constructor(onClose: () => void) {
    this.inset.value = '3.5';
    this.draw.setAttribute('class', 'be-draw');
    this.draw.setAttribute('role', 'img');
    this.draw.addEventListener('click', (e) => this.clickDraw(e));
    const corners = h('button', { type: 'button', class: 'btn-ghost btn-small', title: 'Четыре отверстия по углам с этим отступом от краёв' }, 'По углам');
    corners.addEventListener('click', () => {
      if (!this.b.holeD) this.b.holeD = 3.2;
      this.b.holes = cornerHoles(this.b.l, this.b.w, +this.inset.value || 3.5);
      this.render();
    });
    const clear = h('button', { type: 'button', class: 'btn-ghost btn-small' }, 'Убрать все');
    clear.addEventListener('click', () => {
      this.b.holes = [];
      this.render();
    });
    for (const [inp, key] of [[this.L, 'l'], [this.W, 'w'], [this.H, 'h']] as const)
      inp.addEventListener('change', () => {
        this.b = { ...this.b, [key]: +inp.value };
        this.render();
      });
    this.under.addEventListener('change', () => {
      this.b = { ...this.b, under: +this.under.value };
    });
    this.mass.addEventListener('change', () => {
      this.b = { ...this.b, mass: +this.mass.value || undefined };
      this.render();
    });
    this.holeD.addEventListener('change', () => {
      this.b.holeD = +this.holeD.value;
      if (!this.b.holeD) this.b.holes = [];
      this.render();
    });
    this.save.addEventListener('click', () => {
      const b = normalizeBoard({ ...this.b, name: this.name.value.trim() || this.b.name, role: this.role.value as BoardRole });
      this.onSave(b);
      this.el.hidden = true;
    });
    const cancel = h('button', { type: 'button', class: 'btn-ghost btn-small' }, 'Отмена');
    cancel.addEventListener('click', () => {
      this.el.hidden = true;
      onClose();
    });
    this.el = h('div', { class: 'board-editor', hidden: true, role: 'group', 'aria-label': 'Своя плата' },
      h('div', { class: 'be-line' }, this.name, this.role),
      h('div', { class: 'be-line' }, h('span', { class: 'be-k' }, 'Размер'), this.L, h('span', {}, '×'), this.W, h('span', {}, '×'), this.H, h('span', { class: 'unit' }, 'мм')),
      h('div', { class: 'be-line', title: 'Сколько торчит под платой: припаянная вниз гребёнка около 9 мм, с надетыми проводами около 17. Площадка поднимет плату над ними' }, h('span', { class: 'be-k' }, 'Снизу'), this.under, h('span', { class: 'unit' }, 'мм (ножки, провода)')),
      h('div', { class: 'be-line', title: 'Пусто — вес прикинут по размеру платы' }, h('span', { class: 'be-k' }, 'Вес'), this.mass, h('span', { class: 'unit' }, 'г')),
      h('div', { class: 'be-line' }, h('span', { class: 'be-k' }, 'Отверстия'), this.holeD),
      h('div', { class: 'be-line' }, corners, h('span', { class: 'be-k' }, 'отступ'), this.inset, h('span', { class: 'unit' }, 'мм'), clear),
      this.draw,
      h('p', { class: 'be-hint' }, 'Щёлкните по плате — поставить отверстие, по отверстию — убрать. Координаты — от левого нижнего угла, шаг 0,5 мм; под ними площадка поставит стойки.'),
      this.list,
      h('div', { class: 'be-line be-actions' }, this.save, cancel),
    );
  }

  /** Open on a board (a copy is edited) or a blank one; `save` gets the result. */
  open(b: BoardSpec, save: (b: BoardSpec) => void, verb = 'Добавить'): void {
    this.b = structuredClone(b);
    this.onSave = save;
    this.name.value = b.name;
    this.role.value = b.role;
    this.save.textContent = verb;
    this.el.hidden = false;
    this.render();
    this.name.focus();
  }

  private clickDraw(e: MouseEvent): void {
    const t = e.target as Element;
    const k = t.getAttribute('data-hole');
    if (k !== null) {
      this.b.holes = this.b.holes.filter((_, i) => i !== +k);
      this.render();
      return;
    }
    const pt = this.draw.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const ctm = this.draw.getScreenCTM();
    if (!ctm) return;
    const p = pt.matrixTransform(ctm.inverse());
    const { l, w } = this.b;
    if (p.x < 0 || p.x > l || p.y < 0 || p.y > w) return;
    if (!this.b.holeD) this.b.holeD = 3.2;
    const r = this.b.holeD / 2 + 0.5;
    this.b.holes = [...this.b.holes, { x: snap(Math.min(l - r, Math.max(r, p.x))), y: snap(Math.min(w - r, Math.max(r, w - p.y))) }];
    this.render();
  }

  private render(): void {
    const b = this.b;
    this.L.value = String(b.l);
    this.W.value = String(b.w);
    this.H.value = String(b.h);
    this.under.value = String(b.under ?? 0);
    this.mass.value = b.mass ? String(b.mass) : '';
    this.mass.placeholder = `≈ ${Math.round(boardGrams({ ...b, mass: undefined }))}`;
    this.holeD.value = String(HOLE_D.some((o) => o.d === b.holeD) ? b.holeD : HOLE_D.reduce((a, o) => (Math.abs(o.d - b.holeD) < Math.abs(a.d - b.holeD) ? o : a)).d);
    // the drawing: board coordinates (x along l, y along w, from the lower-left corner), y flipped for SVG
    const pad = Math.max(b.l, b.w) * 0.06;
    this.draw.setAttribute('viewBox', `${-pad} ${-pad} ${b.l + 2 * pad} ${b.w + 2 * pad}`);
    this.draw.setAttribute('aria-label', `Плата ${b.l}×${b.w} мм, отверстий: ${b.holes.length}`);
    const el = (tag: string, a: Record<string, string | number>) => {
      const n = document.createElementNS(SVG, tag);
      for (const [k, v] of Object.entries(a)) n.setAttribute(k, String(v));
      return n;
    };
    const grid: Element[] = [];
    const step = b.l > 120 || b.w > 120 ? 10 : 5;
    for (let x = step; x < b.l; x += step) grid.push(el('line', { x1: x, y1: 0, x2: x, y2: b.w, class: 'be-grid' }));
    for (let y = step; y < b.w; y += step) grid.push(el('line', { x1: 0, y1: b.w - y, x2: b.l, y2: b.w - y, class: 'be-grid' }));
    this.draw.replaceChildren(
      el('rect', { x: 0, y: 0, width: b.l, height: b.w, rx: Math.min(b.l, b.w) * 0.04, class: 'be-pcb' }),
      ...grid,
      ...b.holes.flatMap((p, i) => [
        el('circle', { cx: p.x, cy: b.w - p.y, r: b.holeD / 2 + 1.2, class: 'be-pad' }),
        el('circle', { cx: p.x, cy: b.w - p.y, r: Math.max(0.6, b.holeD / 2), class: 'be-hole', 'data-hole': i }),
      ]),
    );
    // each hole's position, editable
    this.list.replaceChildren(
      ...b.holes.map((p, i) => {
        const x = num(`Отверстие ${i + 1}, X`, 0, b.l);
        const y = num(`Отверстие ${i + 1}, Y`, 0, b.w);
        x.value = String(p.x);
        y.value = String(p.y);
        const set = () => {
          this.b.holes = this.b.holes.map((q, k) => (k === i ? { x: +x.value, y: +y.value } : q));
          this.render();
        };
        x.addEventListener('change', set);
        y.addEventListener('change', set);
        const del = h('button', { type: 'button', class: 'chip-x', 'aria-label': `Убрать отверстие ${i + 1}` }, svgEl(icon('close')));
        del.addEventListener('click', () => {
          this.b.holes = this.b.holes.filter((_, k) => k !== i);
          this.render();
        });
        return h('span', { class: 'be-hole-row', title: `Отверстие ${i + 1}: ${mm(p.x)} × ${mm(p.y)} мм` }, h('span', { class: 'be-k' }, `${i + 1}`), x, h('span', {}, '×'), y, del);
      }),
    );
  }
}

function num(label: string, min: number, max: number): HTMLInputElement {
  return h('input', { type: 'number', min, max, step: 0.5, 'aria-label': label, class: 'be-num' });
}
