import './styles.css';
import { cloneSpec, getBattery, getMotor, getServo, getSpring } from './model/catalog';
import type { BoardSpec } from './model/catalog/types';
import { normalizeConfig, type ChassisType, type Config } from './model/config';
import { PRESETS, defaultConfig, presetConfig, variantConfig } from './model/presets';
import { editPath, getPath, setPath } from './model/schema';
import { decodeConfig, encodeConfig } from './model/share';
import { download, h, svgEl, toast } from './ui/dom';
import { CHASSIS_ART, icon } from './ui/icons';
import { partParams } from './assembly/params';
import { autoBlock, dragBlock } from './assembly/drag';
import { ParamPanel } from './ui/panel';
import { partScrews, screwCard, screwText } from './ui/screwcard';
import { SidePanels, partCard, statsStrip, type BuildView, type RemedyState } from './ui/sidepanels';
import type { TestDrive } from './viewer/drive';
import { Viewer } from './viewer/viewer';
import type { FromWorker, ToWorker } from './worker/protocol';
import { problemKey } from './assembly/remedies';
import type { Block, Fixing, Warning } from './assembly/types';
import type { ScrewHead } from './model/catalog/hardware';

const STORE_KEY = 'rc-chassis-lab:last';

// ------------------------------------------------------------------ state

function initialConfig(): Config {
  const base = defaultConfig();
  if (location.hash.startsWith('#c=')) {
    const c = decodeConfig(location.hash, base);
    if (c) return c;
    toast('Ссылка повреждена — открыта конфигурация по умолчанию', 'warn');
  }
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) return normalizeConfig(JSON.parse(raw), base);
  } catch {
    /* private mode or bad JSON: fall through */
  }
  return base;
}

let cfg = initialConfig();
const undoStack: Config[] = [];
const redoStack: Config[] = [];
let dragging = false;
let last: BuildView | null = null;
let resultSeq = 0;
let selected: string | null = null;
/** what the last build lets the user drag, and the block just dropped (told if it could not stand there) */
let blocks: Block[] = [];
/** the screws on screen, their head kind, each instance's part, and the screw the card shows */
let fixings: Fixing[] = [];
let builtHead: ScrewHead = 'cap';
let instParts: string[] = [];
let screw: number | null = null;
let dropped: Block['id'] | null = null;

// ------------------------------------------------------------------ DOM shell

const app = document.getElementById('app')!;
app.className = 'app';

const typeBtns = new Map<ChassisType, HTMLButtonElement>();
const types = h('nav', { class: 'types', 'aria-label': 'Тип шасси' },
  ...PRESETS.map((p) => {
    const b = h('button', { type: 'button', class: 'type', 'aria-pressed': 'false', title: p.subtitle, onclick: () => pickType(p.id) });
    b.innerHTML = CHASSIS_ART[p.id] ?? '';
    b.append(h('b', {}, p.title), h('small', {}, p.tags.slice(0, 2).join(', ')));
    typeBtns.set(p.id, b);
    return b;
  }));

const undoBtn = h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Отменить', title: 'Отменить (⌘Z)', onclick: () => undo() }, svgEl(icon('undo')));
const redoBtn = h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Повторить', title: 'Повторить (⇧⌘Z)', onclick: () => redo() }, svgEl(icon('redo')));
const resetBtn = h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Сбросить', title: 'Вернуть настройки пресета', onclick: () => resetScene() }, svgEl(icon('reset')));
const fileInput = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
fileInput.addEventListener('change', () => openConfigFile());

const menu = h('div', { class: 'menu', role: 'menu', hidden: true });
const menuItem = (ic: string, title: string, sub: string, run: () => void) =>
  h('button', { type: 'button', role: 'menuitem', onclick: () => { closeMenu(); run(); } }, svgEl(icon(ic)), h('span', {}, title), h('small', {}, sub));
menu.append(
  menuItem('box', 'Архив для печати', 'STL всех деталей, 3MF, спецификация, макросы', () => exportFile('zip')),
  menuItem('layers', '3MF со всеми деталями', 'Открыть в слайсере, копии уже расставлены', () => exportFile('3mf')),
  menuItem('download', 'Макрос FreeCAD', 'Твердотельные детали и сборка для доработки', () => exportFile('freecad')),
  menuItem('download', 'Файл OpenSCAD', 'Та же геометрия в виде CSG-кода', () => exportFile('scad')),
  h('hr'),
  menuItem('save', 'Сохранить конфигурацию', 'JSON со всеми параметрами', () => saveConfig()),
  menuItem('open', 'Открыть конфигурацию…', 'Загрузить сохранённый JSON', () => fileInput.click()),
  menuItem('camera', 'Снимок экрана', 'PNG текущего вида', () => download(`${fileStem()}.png`, dataUrlBytes(viewer.screenshot()), 'image/png')),
);
const menuBtn = h('button', { type: 'button', class: 'btn', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => (menu.hidden ? openMenu() : closeMenu()) }, svgEl(icon('download')), 'Скачать');

const top = h('header', { class: 'top' },
  h('div', { class: 'brand' }, h('b', {}, 'RC Chassis Lab'), h('span', {}, 'Шасси под 3D-печать')),
  types,
  h('div', { class: 'actions' }, undoBtn, redoBtn, resetBtn,
    h('button', { type: 'button', class: 'btn-ghost', onclick: () => share() }, svgEl(icon('share')), h('span', { class: 'lbl' }, 'Поделиться')),
    h('div', { class: 'menu-wrap' }, menuBtn, menu), fileInput));

const params = h('aside', { class: 'params', 'aria-label': 'Параметры' });
const stage = h('main', { class: 'stage' });
const side = h('aside', { class: 'side', 'aria-label': 'Детали и спецификация' });
app.append(top, params, stage, side);

// viewport overlays
const busy = h('div', { class: 'busy', 'aria-hidden': 'true' });
const status = h('div', { class: 'status', role: 'status', 'aria-live': 'polite' });
const stats = h('div', { class: 'stats' });
const card = h('div', { class: 'card', hidden: true });
const empty = h('div', { class: 'empty-stage' }, 'Загрузка геометрического ядра…');
const pressed = (b: HTMLButtonElement, on: boolean) => b.setAttribute('aria-pressed', String(on));
const viewBtn = (k: 'iso' | 'front' | 'side' | 'top', label: string) => h('button', { type: 'button', onclick: () => viewer.view(k) }, label);
const xrayBtn = h('button', { type: 'button', 'aria-pressed': 'false', title: 'Рентген: полупрозрачный пластик', 'aria-label': 'Рентген' }, svgEl(icon('xray')), h('span', { class: 'lbl' }, 'Рентген'));
const printedBtn = h('button', { type: 'button', 'aria-pressed': 'false', title: 'Только печать: скрыть покупные узлы', 'aria-label': 'Только печать' }, svgEl(icon('printer')), h('span', { class: 'lbl' }, 'Только печать'));
const dimsBtn = h('button', { type: 'button', 'aria-pressed': 'true', title: 'Размерные линии', 'aria-label': 'Размеры' }, svgEl(icon('dims')), h('span', { class: 'lbl' }, 'Размеры'));
const screwsBtn = h('button', { type: 'button', 'aria-pressed': 'false', title: 'Винты: где стоят, чем крутить и что держат', 'aria-label': 'Винты' }, svgEl(icon('screw')), h('span', { class: 'lbl' }, 'Винты'));
const moveBtn = h('button', { type: 'button', 'aria-pressed': 'false', title: 'Двигать: тяните аккумулятор, электронику или серво руля — остальное подстроится. Двойной щелчок — вернуть авто', 'aria-label': 'Двигать блоки' }, svgEl(icon('move')), h('span', {}, 'Двигать'));
const explode = h('input', { type: 'range', min: 0, max: 1, step: 0.01, value: 0, 'aria-label': 'Разнести детали' });
// steering preview: turn the wheels (inner wheel angle), parts they touch light up red; red track = beyond the reachable lock
const steerRange = h('input', { type: 'range', min: -30, max: 30, step: 1, value: 0, 'aria-label': 'Повернуть руль' });
const steerVal = h('b', { class: 'steer-val' }, '0°');
const steerPlay = h('button', { type: 'button', 'aria-pressed': 'false', title: 'Покрутить руль влево-вправо', 'aria-label': 'Покрутить руль' }, svgEl(icon('rotate')));
const steerGroup = h('div', { class: 'toolgroup', role: 'group', 'aria-label': 'Руль' },
  h('label', { class: 'explode steer', title: 'Повернуть колёса: вправо ← → влево; красным — что они задевают' }, svgEl(icon('steer')), h('span', { class: 'lbl' }, 'Руль'), steerRange, steerVal),
  steerPlay);
const tools = h('div', { class: 'tools' },
  h('div', { class: 'toolgroup', role: 'group', 'aria-label': 'Вид' },
    viewBtn('iso', 'Изометрия'), viewBtn('front', 'Спереди'), viewBtn('side', 'Сбоку'), viewBtn('top', 'Сверху'),
    h('span', { class: 'sep' }),
    h('button', { type: 'button', title: 'Вписать в экран', 'aria-label': 'Вписать в экран', onclick: () => viewer.fit() }, svgEl(icon('fit')))),
  h('div', { class: 'toolgroup', role: 'group', 'aria-label': 'Отображение' },
    h('label', { class: 'explode', title: 'Разнести детали' }, svgEl(icon('explode')), h('span', { class: 'lbl' }, 'Разнести'), explode),
    h('span', { class: 'sep' }), xrayBtn, printedBtn, dimsBtn, screwsBtn));
// moving blocks and the steering slider sit under the view buttons (the toolbar row has no room for a third group)
const viewGroup = tools.firstElementChild!;
const toolcol = h('div', { class: 'toolcol' });
tools.replaceChild(toolcol, viewGroup);
toolcol.append(viewGroup, h('div', { class: 'toolrow' }, h('div', { class: 'toolgroup', role: 'group', 'aria-label': 'Раскладка' }, moveBtn), steerGroup));
const driveBtn = h('button', { type: 'button', title: 'Прокатиться на этой машине по полигону', onclick: () => void startDrive() }, svgEl(icon('flag')), h('span', {}, 'Тест-драйв'));
toolcol.lastElementChild!.append(h('div', { class: 'toolgroup' }, driveBtn));
stage.append(busy, tools, stats, card, status, empty);

const viewer = new Viewer(stage);
viewer.setColors(cfg.print.color, cfg.print.accent);
function setMoveMode(on: boolean) {
  pressed(moveBtn, on);
  viewer.setMoveMode(on);
  if (on && +explode.value > 0) {
    explode.value = '0';
    explode.dispatchEvent(new Event('input'));
  }
}
moveBtn.addEventListener('click', () => {
  const on = moveBtn.getAttribute('aria-pressed') !== 'true';
  setMoveMode(on);
  if (on) toast(blocks.length ? `Тяните ${blocks.map((b) => ({ battery: 'аккумулятор', deck: 'электронику', servo: 'серво руля' })[b.id]).join(', ')} — остальное подстроится` : 'В этой сборке двигать нечего');
});
viewer.onDrag = (id, to, done) => {
  const b = blocks.find((x) => x.id === id);
  if (!b) return;
  const next = dragBlock(cfg, b, to);
  const same = JSON.stringify(next) === JSON.stringify(cfg);
  if (same && !(done && dragging)) return; // (the release of a drag that changed something still closes it)
  if (done) dropped = id;
  apply(next, done);
};
viewer.onAutoPlace = (id) => {
  const next = autoBlock(cfg, id);
  if (JSON.stringify(next) !== JSON.stringify(cfg)) apply(next, true);
};
explode.addEventListener('input', () => {
  if (+explode.value > 0) setMoveMode(false);
  viewer.setOptions({ explode: +explode.value });
  explode.style.setProperty('--fill', `${+explode.value * 100}%`);
});
explode.style.setProperty('--fill', '0%');
xrayBtn.addEventListener('click', () => {
  const on = xrayBtn.getAttribute('aria-pressed') !== 'true';
  pressed(xrayBtn, on);
  viewer.setOptions({ xray: on });
});
printedBtn.addEventListener('click', () => {
  const on = printedBtn.getAttribute('aria-pressed') !== 'true';
  pressed(printedBtn, on);
  viewer.setOptions({ showBought: !on });
});
dimsBtn.addEventListener('click', () => {
  const on = dimsBtn.getAttribute('aria-pressed') !== 'true';
  pressed(dimsBtn, on);
  viewer.setOptions({ dims: on });
});
screwsBtn.addEventListener('click', () => {
  const on = screwsBtn.getAttribute('aria-pressed') !== 'true';
  pressed(screwsBtn, on);
  viewer.setOptions({ screws: on });
  if (!on) pickScrew(null);
  else if (fixings.length) toast(`Винтов: ${fixings.length}. Серые доступны сразу, фиолетовые вкручивают до соседних деталей, до красных не подлезть. Щёлкните винт`);
});

const panel = new ParamPanel(params, {
  change: (path, value, commit) => change(path, value, commit),
  catalog: (path, id) => pickCatalog(path, id),
  boards: (next: BoardSpec[]) => apply(normalizeConfig({ ...cfg, boards: next }, cfg), true),
  clearFilter: () => select(null),
});
const sidePanels = new SidePanels(side, {
  select: (id) => select(id),
  focusParam: (path) => panel.focus(path),
  paramLabel: (path) => panel.labelOf(path),
  hover: (id) => viewer.setHover(id),
  stl: (id) => exportFile('stl', id),
  csv: () => exportFile('csv'),
  findFix: (w, baseline) => findFix(w, baseline),
  applyFix: (r) => change(r.path, r.value, true),
});
viewer.onPick = (id) => select(id, false);
viewer.onScrew = (n) => pickScrew(n === screw ? null : n);
viewer.onHover = (id) => sidePanels.hoverRow(id);

// ------------------------------------------------------------------ worker

const worker = new Worker(new URL('./worker/geometry.worker.ts', import.meta.url), { type: 'module' });
let seq = 0;
let inFlight = 0;
let pending = false;
const exports = new Map<number, string>();

worker.onmessage = (e: MessageEvent<FromWorker>) => {
  const m = e.data;
  switch (m.type) {
    case 'ready':
      break;
    case 'progress':
      status.textContent = exports.has(m.seq) ? `Экспорт: ${m.done} из ${m.total} деталей` : `Деталей построено: ${m.done} из ${m.total}`;
      break;
    case 'result': {
      if (m.seq !== inFlight) break;
      inFlight = 0;
      empty.hidden = true;
      const again = !!drive; // another vehicle picked on the way: the drive goes on with it
      endDrive();
      built = m;
      const counts = new Map<string, number>();
      for (const i of m.asm.instances) counts.set(i.part, (counts.get(i.part) ?? 0) + 1);
      last = { parts: m.parts, counts, bom: m.asm.bom, warnings: m.asm.warnings, stats: m.asm.stats, checks: null };
      resultSeq = m.seq;
      blocks = m.asm.blocks ?? [];
      fixings = m.asm.fixings ?? [];
      builtHead = m.asm.screwHead ?? 'cap';
      instParts = m.asm.instances.map((i) => i.part);
      screw = null;
      viewer.setScrews(fixings, builtHead);
      viewer.setAssembly(m.parts, m.meshes, m.asm.instances, m.asm.dims, blocks);
      viewer.markClashesStale();
      steerReset(m.asm.steer.length > 0);
      sidePanels.render(last, cfg);
      flagParams();
      statsStrip(stats, last, cfg);
      if (selected && !m.parts.some((p) => p.id === selected)) select(null);
      else refreshCard();
      status.textContent = `${m.parts.length} деталей, ${m.ms} мс`;
      if (pending) {
        pending = false;
        build();
      } else {
        busy.classList.remove('on');
        tellDropped();
        if (again) void startDrive();
      }
      break;
    }
    case 'steer':
      steerBusy = false;
      if (m.build !== resultSeq || !last) break;
      if (steerDeg !== 0) {
        viewer.setPose(m.pose);
        viewer.setClashes(m.clashes);
      }
      if (m.deg !== steerDeg) requestSteer();
      break;
    case 'checks': {
      if (m.seq !== resultSeq || !last) break;
      const { type: _t, seq: _s, ...checks } = m;
      void _t;
      void _s;
      last.checks = checks;
      if (steerDeg === 0) viewer.setClashes(checks.clashes);
      viewer.setScrewAccess(checks.screws);
      refreshCard();
      steerLimits();
      sidePanels.render(last, cfg);
      flagParams();
      statsStrip(stats, last, cfg);
      const errs = checks.warnings.filter((w) => w.level === 'error').length;
      if (errs) status.textContent = `${last.parts.length} деталей · проблем: ${errs}`;
      break;
    }
    case 'file':
      exports.delete(m.seq);
      download(m.name, m.data, m.mime);
      toast(`Скачано: ${m.name}`);
      if (!inFlight) busy.classList.remove('on');
      break;
    case 'error':
      if (exports.delete(m.seq)) toast(`Экспорт не удался: ${m.message}`, 'error');
      else {
        inFlight = 0;
        toast(`Сборка не построилась: ${m.message}`, 'error');
      }
      busy.classList.remove('on');
      break;
  }
};
worker.onerror = (e) => toast(`Геометрическое ядро остановилось: ${e.message}`, 'error');

// ------------------------------------------------------------------ fix search
// One problem at a time, in its own worker so builds never wait; a config change stops it.

let fixWorker: Worker | null = null;
let fixSeq = 0;

function stopFix() {
  fixWorker?.terminate();
  fixWorker = null;
  sidePanels.setRemedies(null);
}

function findFix(w: Warning, baseline: Warning[]) {
  fixWorker?.terminate();
  const s = ++fixSeq;
  const key = problemKey(w);
  const st: RemedyState = { done: false, probes: 0, items: [] };
  sidePanels.setRemedies(key, st);
  const fw = new Worker(new URL('./worker/geometry.worker.ts', import.meta.url), { type: 'module' });
  fixWorker = fw;
  fw.onmessage = (e: MessageEvent<FromWorker>) => {
    const m = e.data;
    if (m.type === 'ready' || m.seq !== s || fixWorker !== fw) return;
    if (m.type === 'remedy') st.items.push(m.remedy);
    else if (m.type === 'remedy-progress') st.probes = m.probes;
    else if (m.type === 'remedies-done') {
      st.done = true;
      st.probes = m.probes;
      fw.terminate();
      fixWorker = null;
    } else if (m.type === 'error') {
      st.done = true;
      fw.terminate();
      fixWorker = null;
    } else return;
    sidePanels.setRemedies(key, st);
  };
  fw.postMessage({ type: 'remedies', seq: s, cfg, warning: w, baseline } satisfies ToWorker);
}

// ------------------------------------------------------------------ steering preview

let steerDeg = 0;
let steerBusy = false;
let steerRaf = 0;

function steerPct(v: number): string {
  const max = +steerRange.max || 1;
  return `${((v + max) / (2 * max)) * 100}%`;
}

function steerLimits() {
  const lim = last?.checks?.steer;
  const max = +steerRange.max;
  steerRange.style.setProperty('--lo', lim && lim.right < max - 0.25 ? steerPct(-lim.right) : '0%');
  steerRange.style.setProperty('--hi', lim && lim.left < max - 0.25 ? steerPct(lim.left) : '100%');
  steerRange.title = lim ? `Влево до ${lim.left}°, вправо до ${lim.right}°${lim.blockLeft || lim.blockRight ? ' — дальше упирается' : ''}` : '';
}

function requestSteer() {
  if (steerBusy || !resultSeq) return;
  steerBusy = true;
  worker.postMessage({ type: 'steer', seq: ++seq, build: resultSeq, deg: steerDeg } satisfies ToWorker);
}

function setSteer(v: number) {
  steerDeg = v;
  steerRange.value = String(v);
  steerRange.style.setProperty('--fill', steerPct(v));
  steerVal.textContent = `${v > 0 ? '←' : v < 0 ? '→' : ''}${Math.abs(v)}°`;
  if (v === 0) {
    viewer.setPose(null);
    viewer.setClashes(last?.checks?.clashes ?? []);
  } else requestSteer();
}

function steerStop() {
  if (steerRaf) cancelAnimationFrame(steerRaf);
  steerRaf = 0;
  pressed(steerPlay, false);
}

/** New build: the instances changed, start straight; the slider spans ± the configured lock. */
function steerReset(steered: boolean) {
  steerStop();
  steerGroup.hidden = !steered;
  const max = Math.max(5, cfg.steering.maxAngle);
  steerRange.min = String(-max);
  steerRange.max = String(max);
  steerDeg = 0;
  steerRange.value = '0';
  steerRange.style.setProperty('--fill', '50%');
  steerVal.textContent = '0°';
  steerLimits();
}

steerRange.addEventListener('input', () => {
  steerStop();
  setSteer(Math.round(+steerRange.value));
});
steerPlay.addEventListener('click', () => {
  if (steerRaf) return steerStop(), setSteer(0);
  pressed(steerPlay, true);
  const t0 = performance.now();
  const max = +steerRange.max;
  const step = (now: number) => {
    const u = (now - t0) / 5000;
    if (u >= 1) {
      steerStop();
      setSteer(0);
      return;
    }
    const v = Math.round(Math.sin(u * 2 * Math.PI) * max);
    if (v !== steerDeg) setSteer(v);
    steerRaf = requestAnimationFrame(step);
  };
  steerRaf = requestAnimationFrame(step);
});

/** A block dropped where something stands went to the nearest room: say so. */
function tellDropped() {
  const id = dropped;
  dropped = null;
  if (!id || id === 'servo') return;
  const b = blocks.find((x) => x.id === id);
  const want = cfg.place[id];
  if (b && want.on && Math.hypot(b.at[0] - want.x, b.at[1] - want.y) > 4) toast(`Там занято: ${id === 'battery' ? 'аккумулятор встал' : 'площадка встала'} в ближайшее свободное место`, 'warn');
}

function build() {
  stopFix();
  steerStop();
  if (inFlight) {
    pending = true;
    return;
  }
  inFlight = ++seq;
  busy.classList.add('on');
  worker.postMessage({ type: 'build', seq: inFlight, cfg } satisfies ToWorker);
}

function exportFile(what: 'zip' | 'stl' | '3mf' | 'freecad' | 'scad' | 'csv', partId?: string) {
  const s = ++seq;
  exports.set(s, what);
  busy.classList.add('on');
  status.textContent = 'Готовлю файл…';
  worker.postMessage({ type: 'export', seq: s, cfg, what, partId } satisfies ToWorker);
}

// ------------------------------------------------------------------ config changes

function apply(next: Config, commit: boolean) {
  if (commit && !dragging) pushUndo(cfg);
  if (!commit && !dragging) {
    pushUndo(cfg);
    dragging = true;
  }
  if (commit) dragging = false;
  cfg = next;
  viewer.setColors(cfg.print.color, cfg.print.accent);
  panel.sync(cfg);
  syncTop();
  build();
  if (commit) persist();
}

function change(path: string, value: unknown, commit: boolean) {
  if (path === 'variant') return pickVariant(String(value));
  // a place set by hand starts where the block stands
  const on = /^place\.(battery|deck)\.on$/.exec(path);
  const now = on && value === true ? blocks.find((b) => b.id === on[1]) : undefined;
  if (now) return apply(dragBlock(cfg, now, now.at), commit);
  apply(normalizeConfig(editPath(cfg, path, value), cfg), commit);
}

/** Another preset of the current type: a whole new config (print settings kept), undoable. */
function pickVariant(id: string) {
  if (id === cfg.variant) return;
  pushUndo(cfg);
  restore(variantConfig(cfg.type, id, { print: cfg.print }));
  viewer.requestFit();
  select(null);
}

function pickCatalog(path: string, id: string) {
  if (id === 'custom') {
    const cur = getPath(cfg, path) as { name: string };
    let next = setPath(cfg, `${path}.id`, 'custom');
    if (!cur.name.endsWith(' (изм.)')) next = setPath(next, `${path}.name`, `${cur.name} (изм.)`);
    apply(normalizeConfig(next, cfg), true);
    const sec = params.querySelector<HTMLDetailsElement>(`.sec[data-sec] .adv`);
    if (sec && path !== 'suspension.spring') sec.open = true;
    return;
  }
  let spec: unknown;
  if (path === 'motor') spec = cloneSpec(getMotor(id)!);
  else if (path === 'servo') spec = cloneSpec(getServo(id)!);
  else if (path === 'suspension.spring') spec = cloneSpec(getSpring(id)!);
  else if (path === 'battery') spec = { ...cloneSpec(getBattery(id)!), series: cfg.battery.series, parallel: cfg.battery.parallel };
  if (!spec) return;
  apply(normalizeConfig(setPath(cfg, path, spec), cfg), true);
}

function pickType(id: ChassisType) {
  if (id === cfg.type) return;
  pushUndo(cfg);
  cfg = presetConfig(id, { print: cfg.print });
  panel.sync(cfg);
  syncTop();
  viewer.requestFit();
  select(null);
  build();
  persist();
}

/** Return the current preset's values (the type's, or the chosen preset inside it; print settings are kept). */
function resetScene() {
  pushUndo(cfg);
  restore(variantConfig(cfg.type, cfg.variant, { print: cfg.print }));
  viewer.requestFit();
  select(null);
}

/** Mark the settings rows that the current problems name. */
function flagParams() {
  const levels = new Map<string, 'error' | 'warn' | 'info'>();
  const rank = { error: 2, warn: 1, info: 0 } as const;
  for (const w of [...(last?.warnings ?? []), ...(last?.checks?.warnings ?? [])]) {
    for (const p of w.paths ?? []) {
      const cur = levels.get(p);
      if (cur === undefined || rank[w.level] > rank[cur]) levels.set(p, w.level);
    }
  }
  panel.flag(levels);
}

function pushUndo(c: Config) {
  undoStack.push(c);
  if (undoStack.length > 100) undoStack.shift();
  redoStack.length = 0;
  syncTop();
}
function undo() {
  const prev = undoStack.pop();
  if (!prev) return;
  redoStack.push(cfg);
  restore(prev);
}
function redo() {
  const next = redoStack.pop();
  if (!next) return;
  undoStack.push(cfg);
  restore(next);
}
function restore(c: Config) {
  const typeChanged = c.type !== cfg.type;
  cfg = c;
  dragging = false;
  viewer.setColors(cfg.print.color, cfg.print.accent);
  panel.sync(cfg);
  syncTop();
  if (typeChanged) viewer.requestFit();
  build();
  persist();
}

function syncTop() {
  for (const [id, b] of typeBtns) pressed(b, id === cfg.type);
  undoBtn.disabled = undoStack.length === 0;
  redoBtn.disabled = redoStack.length === 0;
}

function persist() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(cfg));
  } catch {
    /* storage full or disabled */
  }
  history.replaceState(null, '', `#c=${encodeConfig(cfg)}`);
}

// ------------------------------------------------------------------ selection

function select(id: string | null, fromList = true) {
  selected = id;
  screw = null;
  viewer.pickScrew(null);
  viewer.select(id);
  sidePanels.highlight(id);
  if (fromList && id) sidePanels.show('parts');
  refreshCard();
  // the settings panel shows only what shapes the selected part
  const p = last?.parts.find((x) => x.id === id);
  panel.filter(p ? partParams(p.id) : null, p?.name ?? '');
}
function pickScrew(n: number | null) {
  if (n !== null && selected) select(null);
  screw = n;
  viewer.pickScrew(n);
  refreshCard();
}
function refreshCard() {
  const access = last?.checks?.screws ?? [];
  const partName = (k: number) => last?.parts.find((x) => x.id === instParts[k])?.name ?? instParts[k];
  if (screw !== null && access[screw]) {
    screwCard(card, screwText(screw, fixings, access, builtHead, partName), () => pickScrew(null));
    return;
  }
  const p = last?.parts.find((x) => x.id === selected);
  partCard(card, p, last?.counts.get(selected ?? '') ?? 1, p ? partScrews(p.id, fixings, access, (k) => instParts[k]) : '', (id) => exportFile('stl', id), () => select(null));
}

// ------------------------------------------------------------------ share / files

async function share() {
  persist();
  const url = location.href;
  try {
    await navigator.clipboard.writeText(url);
    toast('Ссылка на конфигурацию скопирована');
  } catch {
    prompt('Ссылка на конфигурацию', url);
  }
}

const fileStem = () => (cfg.name || 'rc_chassis').trim().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '') || 'rc_chassis';

function saveConfig() {
  download(`${fileStem()}.json`, JSON.stringify(cfg, null, 2), 'application/json');
  toast('Конфигурация сохранена');
}

async function openConfigFile() {
  const f = fileInput.files?.[0];
  fileInput.value = '';
  if (!f) return;
  try {
    const raw = JSON.parse(await f.text());
    pushUndo(cfg);
    restore(normalizeConfig(raw, defaultConfig()));
    viewer.requestFit();
    toast(`Открыто: ${f.name}`);
  } catch {
    toast(`Файл ${f.name} не похож на конфигурацию: нужен JSON, сохранённый из конструктора`, 'error');
  }
}

function dataUrlBytes(url: string): Uint8Array {
  const bin = atob(url.slice(url.indexOf(',') + 1));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function openMenu() {
  menu.hidden = false;
  menuBtn.setAttribute('aria-expanded', 'true');
  menu.querySelector('button')?.focus();
}
function closeMenu() {
  menu.hidden = true;
  menuBtn.setAttribute('aria-expanded', 'false');
}
document.addEventListener('click', (e) => {
  if (!menu.hidden && !(e.target as HTMLElement).closest('.menu-wrap')) closeMenu();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!menu.hidden) closeMenu();
    else if (selected) select(null);
    return;
  }
  const t = e.target as HTMLElement;
  if (t.matches('input:not([type=range]):not([type=checkbox]), select, textarea')) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) redo();
    else undo();
  }
});
window.addEventListener('hashchange', () => {
  const c = decodeConfig(location.hash, defaultConfig());
  if (c && JSON.stringify(c) !== JSON.stringify(cfg)) {
    pushUndo(cfg);
    restore(c);
  }
});

// ------------------------------------------------------------------ test drive

let drive: TestDrive | null = null;
/** the last build as the worker gave it, and what the editor's tools were doing before the drive */
let built: Extract<FromWorker, { type: 'result' }> | null = null;
let movedBefore = false;

async function startDrive() {
  if (drive || !built) return;
  if (inFlight) return toast('Сборка ещё считается — чуть позже');
  const m = built;
  driveBtn.disabled = true;
  try {
    const [{ TestDrive }, { buildDriveModel }] = await Promise.all([import('./viewer/drive'), import('./drive/model')]);
    if (m !== built || drive) return;
    const mesh = new Map(m.meshes.map((q) => [q.id, q]));
    const parts = new Map(m.parts.map((p) => [p.id, { ...p, positions: mesh.get(p.id)!.positions, indices: mesh.get(p.id)!.indices }]));
    const model = buildDriveModel(cfg, m.asm, parts, last?.checks?.steer ?? null);
    movedBefore = moveBtn.getAttribute('aria-pressed') === 'true';
    setMoveMode(false);
    steerStop();
    closeMenu();
    app.classList.add('driving');
    drive = new TestDrive(viewer, stage, model, parts, endDrive);
  } catch (e) {
    viewer.setDrive(null);
    app.classList.remove('driving');
    toast(`Тест-драйв не запустился: ${(e as Error).message}`, 'error');
  } finally {
    driveBtn.disabled = false;
  }
}

/** Back to the editor as it was left. */
function endDrive() {
  if (!drive) return;
  drive.stop();
  drive = null;
  app.classList.remove('driving');
  closeMenu();
  setMoveMode(movedBefore);
  setSteer(steerDeg);
}

// ------------------------------------------------------------------ boot

panel.render(cfg);
syncTop();
build();
