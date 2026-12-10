/**
 * Vehicle assembly: turns a Config into printed parts, purchased mock-ups,
 * instances (placements), BOM, warnings and dimensions.
 * Frame: X forward, Y left, Z up, ground z=0, axles at x = ±wheelbase/2.
 */
import type { S3 } from '../cad/csg';
import { box, cyl, cylY, diff, move, rotate, extrude, mirror, union } from '../cad/csg';
import { gearCenterDistance, gearOuterR } from '../cad/profiles';
import { Tf } from '../cad/transform';
import { bearingForShaft, bearingLabel, screwSpec } from '../model/catalog/hardware';
import type { Config } from '../model/config';
import { Ctx } from './ctx';
import type { Assembly, Finish, PartDef } from './types';
import { bumper, chassisPlate, crossMember, frameRail, type Keepout, type MountHole } from '../parts/chassis';
import {
  batteryHolder, batteryMock, boardMock, deckPost, electronicsDeck, hornMock, motorMock, motorMount, motorOutput, packBoards, packLayout, servoMock, servoMount, servoSpline,
} from '../parts/components';
import { axleHousing, axleHousingGeom, bearingBlock, bevelGear, driveshaft, printedShaftPair, rodMock, splitHalves, spurGear, transmissionCase } from '../parts/drivetrain';
import { alignX, alignZ, frontBeam, knuckle, link, rodEndMock, hornExtension } from '../parts/steering';
import { leafSpring, printedShockBody, shockMock, springHanger } from '../parts/suspension';
import { beltPath, roadWheel, sidePlate, sprocket, sprocketPitchR, trackLink, type Circle2 } from '../parts/tracks';
import { hexHub, rim, tire, wheelGeom } from '../parts/wheels';

type V3 = [number, number, number];
const T = () => Tf.of();

interface Surface {
  /** mount holes in vehicle XY (for the plate/tray generator) */
  holes: MountHole[];
  keepouts: Keepout[];
  extraCuts: S3[];
}

// ------------------------------------------------------------------ helpers

function printPart(ctx: Ctx, id: string, name: string, group: PartDef['group'], node: S3, opts: { finish?: Finish; note?: string; material?: PartDef['material'] } = {}): string {
  return ctx.part({ id, name, role: 'print', group, node, finish: opts.finish ?? 'plastic', ...(opts.material ? { material: opts.material } : {}), ...(opts.note ? { note: opts.note } : {}) });
}

function buyPart(ctx: Ctx, id: string, name: string, group: PartDef['group'], node: S3, finish: Finish, spec?: string): string {
  return ctx.part({ id, name, role: 'buy', group, node, finish, ...(spec ? { spec } : {}) });
}

function wheelTf(x: number, side: 1 | -1, halfTrack: number, w: number, R: number): Tf {
  return side > 0 ? T().rot(-90, 0, 0).move(x, halfTrack - w / 2, R) : T().rot(90, 0, 0).move(x, -(halfTrack - w / 2), R);
}

/** Wheel set (rim + tyre + hub) at x on both sides; `driven` adds nothing here, axles are separate. */
function addWheels(ctx: Ctx, xs: number[], opts: { dBore?: { d: number; flat: number } } = {}): void {
  const c = ctx.cfg;
  const g = wheelGeom(c);
  let rimNode = rim(c);
  if (opts.dBore) {
    // gearmotor D-shaft straight into the hub
    rimNode = diff(rimNode, move(extrude({ t: 'poly', pts: dShape(opts.dBore.d + c.print.tol, opts.dBore.flat + c.print.tol) }, 40), 0, 0, -5));
  }
  const rimId = printPart(ctx, 'rim', 'Диск колеса', 'wheels', rimNode, { finish: 'accent', note: 'Печать лицевой стороной вверх, 3–4 периметра' });
  const tyre = tire(c);
  const tyreId = c.make.tires === 'print'
    ? printPart(ctx, 'tyre', 'Шина (TPU)', 'wheels', tyre, { finish: 'tpu', material: 'TPU', note: 'TPU 95A, 2 периметра, заполнение 15–20 % gyroid' })
    : buyPart(ctx, 'tyre', 'Шина', 'wheels', tyre, 'rubber', `Ø${c.wheels.d}×${c.wheels.w} мм`);
  if (c.make.tires === 'buy') ctx.buy('drivetrain', 'Шины', `Ø${c.wheels.d}×${c.wheels.w} мм, посадка Ø${Math.round(2 * g.Rr)} мм`, xs.length * 2);
  const hub = c.wheels.hub === 'hex12' || c.wheels.hub === 'hex7' ? printPart(ctx, 'hex-hub', `Хаб-шестигранник ${c.wheels.hub === 'hex12' ? 12 : 7} мм`, 'wheels', hexHub(c), { finish: 'accent', note: 'Штифт Ø1.8 через ось' }) : null;
  // the tyre is stretched over the rim bead seat; the hex sits in the rim pocket
  ctx.allow(rimId, tyreId);
  if (hub) ctx.allow(hub, rimId);
  for (const x of xs) {
    for (const side of [1, -1] as const) {
      const tf = wheelTf(x, side, c.body.track / 2, g.w, g.R);
      const idx = [ctx.place(rimId, tf, [0, side * 1.6, 0]), ctx.place(tyreId, tf, [0, side * 1.9, 0])];
      if (hub && !opts.dBore) idx.push(ctx.place(hub, T().move(0, 0, g.hubInnerZ - 2).then(tf), [0, side * 1.2, 0]));
      ctx.steer.find((sg) => Math.abs(sg.wheelAt.x - x) < 0.01 && sg.wheelAt.side === side)?.members.push(...idx);
    }
  }
  if (c.wheels.hub === 'bearing' && !opts.dBore) {
    const b = bearingForShaft(c.drive.axleD);
    ctx.buy('hardware', 'Подшипник', bearingLabel(b), xs.length * 4, undefined, 'в ступицы колёс');
  }
  if (hub && !opts.dBore) ctx.buy('hardware', 'Штифт стальной', `Ø1.8×${c.wheels.hub === 'hex12' ? 14 : 9}`, xs.length * 2);
  ctx.nut(c.drive.axleD >= 5 ? 4 : 3, xs.length * 2, true);
}

function dShape(d: number, flat: number): [number, number][] {
  const r = d / 2;
  const f = flat / 2;
  const pts: [number, number][] = [];
  for (let i = 0; i < 40; i++) {
    const a = (2 * Math.PI * i) / 40;
    let x = r * Math.cos(a);
    if (x > f) x = f;
    if (x < -f) x = -f;
    pts.push([x, r * Math.sin(a)]);
  }
  return pts;
}

/** Battery holder + electronics deck in region x ∈ [x0, x1] on a surface at height z. */
function addPayload(ctx: Ctx, s: Surface, x0: number, x1: number, z: number, maxW: number): void {
  const c = ctx.cfg;
  const b = c.battery;
  const bh = batteryHolder(b, { tol: c.print.tol, screw: c.print.screw });
  const pl = packLayout(b);
  const holderL = pl.l + 2 * c.print.tol + 4.8;
  const holderW = pl.w + 2 * c.print.tol + 4.8;
  const deck = packBoards(c.boards, Math.max(30, maxW - 8));
  const deckL = Math.max(deck.l + 8, 40);
  const deckW = Math.max(deck.w + 8, 30);
  const span = x1 - x0;
  const sideBySide = holderL + deckL + 8 <= span;
  const bx = sideBySide ? x0 + holderL / 2 : (x0 + x1) / 2;
  if (holderW > maxW) ctx.warn('warn', `Аккумулятор (${Math.round(holderW)} мм) шире посадочного места (${Math.round(maxW)} мм) — увеличьте ширину шасси или выберите другой формат`);
  if (holderL > span + 10) ctx.warn('warn', `Аккумулятор (${Math.round(holderL)} мм) не помещается по длине между узлами (${Math.round(span)} мм) — увеличьте длину/базу`);
  const hid = printPart(ctx, 'battery-holder', b.kind === 'flat' ? 'Ложемент аккумулятора' : `Держатель ${b.series * b.parallel}× ${b.name}`, 'mounts', bh.node, { note: 'Крепление стяжкой-липучкой через прорези' });
  ctx.place(hid, T().move(bx, 0, z), [0, 0, 1]);
  for (const [hx, hy] of bh.baseHoles) s.holes.push({ x: bx + hx, y: hy, m: c.print.screw });
  s.keepouts.push({ x: bx, y: 0, w: holderL, h: holderW });
  ctx.screw(c.print.screw, c.body.thickness + 3 + 4, bh.baseHoles.length);
  const bm = buyPart(ctx, 'battery', b.kind === 'flat' ? b.name : `${b.series}S${b.parallel}P ${b.name}`, 'electronics', batteryMock(b), 'battery');
  ctx.place(bm, T().move(bx, 0, z + bh.floor + (b.kind === 'cyl' ? 0.2 : 0)), [0, 0, 1.6]);
  const volts = b.kind === 'cyl' ? b.series * b.voltage : b.voltage;
  const cap = b.kind === 'cyl' ? b.parallel * b.capacity : b.capacity;
  ctx.buy('electronics', 'Аккумулятор', b.kind === 'cyl' ? `${b.series}S${b.parallel}P ${b.name} (${volts.toFixed(1)} В, ${cap} мА·ч)` : `${b.name} (${volts.toFixed(1)} В)`, b.kind === 'cyl' ? b.series * b.parallel : 1, b.kind === 'cyl' ? 'шт. ячеек' : undefined);
  if (b.kind === 'cyl') ctx.buy('electronics', 'Контакты/пружины для ячеек', b.name, 2 * b.parallel);
  ctx.buy('material', 'Ремешок-липучка', '10×200 мм', 1);

  if (c.boards.length === 0) return;
  const posts: [number, number][] = [[-deckL / 2 + 4, -deckW / 2 + 4], [deckL / 2 - 4, -deckW / 2 + 4], [deckL / 2 - 4, deckW / 2 - 4], [-deckL / 2 + 4, deckW / 2 - 4]];
  const deckNode = electronicsDeck(deck.slots, { l: deck.l, w: deck.w, tol: c.print.tol, screw: c.print.screw, posts });
  const did = printPart(ctx, 'electronics-deck', 'Площадка электроники', 'electronics', deckNode, { note: 'Платы на стойках/клипсах, кабели через прорези' });
  let dx: number;
  let dz: number;
  let postH: number;
  if (sideBySide) {
    dx = x0 + holderL + 8 + deckL / 2;
    postH = 6;
  } else {
    dx = bx;
    postH = Math.ceil(pl.h + bh.floor + 4);
  }
  dz = z + postH;
  ctx.place(did, T().move(dx, 0, dz), [0, 0, 2.4]);
  const pid = printPart(ctx, `deck-post-${postH}`, `Стойка ${postH} мм`, 'electronics', deckPost(postH, c.print.screw), { note: 'Саморез/винт с двух сторон' });
  for (const [px, py] of posts) {
    ctx.place(pid, T().move(dx + px, py, z), [0, 0, 1.2]);
    s.holes.push({ x: dx + px, y: py, m: c.print.screw });
  }
  ctx.screw(c.print.screw, 8, 8);
  if (sideBySide) s.keepouts.push({ x: dx, y: 0, w: deckL, h: deckW });
  for (const slot of deck.slots) {
    const bd = slot.board;
    const id = buyPart(ctx, `board-${bd.id}`, bd.name, 'electronics', boardMock(bd), 'pcb');
    ctx.place(id, T().move(dx + slot.x, slot.y, dz + 2.4 + (bd.holes.length ? 4 : 0.4)), [0, 0, 3.2]);
    ctx.buy('electronics', bd.name, `${bd.l}×${bd.w}×${bd.h} мм`, 1);
  }
}

/** Steel axle (or printed) along Y centred at (x, 0, z). */
/** Steel (or printed) shaft centred at (x, y0, z), along Y by default or along X. */
function addAxleRod(ctx: Ctx, idSuffix: string, x: number, z: number, len: number, d: number, y0 = 0, axis: 'x' | 'y' = 'y'): void {
  const c = ctx.cfg;
  const tf = axis === 'y' ? T().rot(-90, 0, 0).move(x, y0 - len / 2, z) : T().rot(0, 90, 0).move(x - len / 2, y0, z);
  if (c.make.axles === 'print') {
    const id = printPart(ctx, `axle-${idSuffix}`, `Ось Ø${d} печатная (${Math.round(len)} мм)`, 'drive', cyl(d / 2, len), { note: 'Печать стоя, 100 % заполнение; надёжнее стальной пруток' });
    ctx.place(id, tf);
  } else {
    const id = buyPart(ctx, `axle-${idSuffix}`, `Ось стальная Ø${d}`, 'drive', rodMock(d, len), 'steel');
    ctx.place(id, tf);
    ctx.buy('drivetrain', 'Пруток стальной (серебрянка)', `Ø${d}×${Math.ceil(len)} мм`, 1);
  }
}

function motorSpecLine(c: Config): string {
  const m = c.motor;
  const extra = m.kv ? `${m.kv} kv` : m.rpm ? `${m.rpm} об/мин` : '';
  return `${m.name}: Ø${m.d}${m.flat ? `, срез ${m.flat}` : ''} × ${m.len} мм, вал ${m.shaftD} мм, ${m.voltage}${extra ? ', ' + extra : ''}`;
}

/** Effective motor rpm at the battery voltage. */
function motorRpm(c: Config): number {
  const v = c.battery.kind === 'cyl' ? c.battery.series * c.battery.voltage : c.battery.voltage;
  if (c.motor.kv) return c.motor.kv * v;
  return c.motor.rpm ?? 10000;
}

/** Skid/tank steering needs a two-channel driver with throttle/steer mixing. */
function addMixingDriver(ctx: Ctx, motors: number, note: string): void {
  if (ctx.cfg.boards.some((b) => b.role === 'driver' || b.role === 'esc')) {
    ctx.warn('info', `Смешение газа и руля по бортам делает контроллер (${ctx.cfg.boards.find((b) => b.role === 'mcu')?.name ?? 'приёмник с микшированием'}): ${note.toLowerCase()}`);
    return;
  }
  ctx.buy('electronics', 'Двухканальный регулятор с микшированием', `${motors} мотора, каналы лево/право`, 1, undefined, note);
  ctx.warn('info', 'В списке плат нет драйвера моторов — в спецификацию добавлен двухканальный регулятор; добавьте плату, чтобы под неё была площадка');
}

/** Gaps of [lo, hi] not covered by any busy interval. */
function freeIntervals(lo: number, hi: number, busy: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  let cur = lo;
  for (const [a, b] of [...busy].sort((p, q) => p[0] - q[0])) {
    if (a > cur) out.push([cur, Math.min(a, hi)]);
    cur = Math.max(cur, b);
    if (cur >= hi) break;
  }
  if (cur < hi) out.push([cur, hi]);
  return out.filter(([a, b]) => b - a > 1);
}

// ------------------------------------------------------------------ shared drive unit

/**
 * Motor + face mount + spur stage driving a shaft along Y at (ax, az), on the
 * side `side` (gears outboard toward the wheel). Mount base sits on z = baseZ.
 * Returns the motor zone along X for payload planning.
 */
function addSideDrive(ctx: Ctx, s: Surface, o: { ax: number; az: number; baseZ: number; side: 1 | -1; yFace: number; tag: string; forward: 1 | -1 }): { x0: number; x1: number; ratio: number } {
  const c = ctx.cfg;
  const m = c.motor;
  const d = c.drive;
  const tol = c.print.tol;
  const b = bearingForShaft(d.axleD);
  const C = gearCenterDistance(d.module, d.pinion, d.spur);
  const r = m.d / 2;
  // motor centre height: above the base with clearance, as close to the axle height as possible
  const minZ = o.baseZ + r + 2.5;
  let dz = Math.max(0, minZ - o.az);
  if (dz > C * 0.95) {
    ctx.warn('warn', `Мотор не помещается над плитой при межосевом ${C.toFixed(1)} мм — увеличьте модуль/число зубьев или уменьшите клиренс`);
    dz = C * 0.95;
  }
  const dxm = Math.sqrt(Math.max(0, C * C - dz * dz));
  const mx = o.ax + o.forward * dxm;
  const mz = o.az + dz;
  const wall = Math.max(4, b.B + 1.5);
  const axisZ = mz - o.baseZ;
  // local mount frame: motor axis +Y (face at y=0, gears at y>wall), motor at local x=0
  // local x points to vehicle -forward*side... we pick rotation so local +Y -> vehicle side*Y (outboard)
  const bearingLocalX = -o.forward * dxm * (o.side > 0 ? 1 : -1);
  const mm = motorMount(m, { axisZ, tol, wall, screw: c.print.screw, bearingD: b.D, bearingB: b.B, bearingAt: [bearingLocalX, o.az - o.baseZ] });
  const rotZ = o.side > 0 ? 0 : 180;
  const placeMount = T().rot(0, 0, rotZ).move(mx, o.yFace - o.side * wall, o.baseZ);
  const mid = printPart(ctx, `motor-mount-${o.tag}`, `Моторама ${m.name}${o.tag ? ' (' + o.tag + ')' : ''}`, 'mounts', mm.node, { note: 'Плита мотора + подшипник оси: межосевое задаётся этой деталью' });
  ctx.place(mid, placeMount, [0, 0, 0.8]);
  for (const [hx, hy] of mm.baseHoles) {
    const p = placeMount.point([hx, hy, 0]);
    s.holes.push({ x: p[0], y: p[1], m: c.print.screw });
  }
  ctx.screw(c.print.screw, c.body.thickness + 3 + 4, mm.baseHoles.length);
  ctx.buy('hardware', 'Подшипник', bearingLabel(b), 1, undefined, 'в моторамe');
  // motor: local +Z (shaft) -> vehicle side*Y; face at the mount face plane
  const out = motorOutput(m);
  const yMotorFace = o.yFace - o.side * wall;
  const motorTf = (o.side > 0 ? T().rot(-90, 0, 0) : T().rot(90, 0, 0)).move(mx, yMotorFace - o.side * (out.p[2] - m.bossH), mz);
  const mo = buyPart(ctx, `motor`, m.name, 'drive', motorMock(m), 'motor', motorSpecLine(c));
  ctx.place(mo, motorTf, [0, -o.side * 1.4, 0.6]);
  ctx.screw(m.screw, 6, m.holeSpacing > 0 ? 2 : 0);
  // gears: pinion on the motor shaft, spur on the axle, both just outboard of the face plate
  const gw = Math.max(5, d.module * 7);
  const gy = o.yFace + o.side * 1.2;
  const pin = spurGear({ m: d.module, z: d.pinion, width: gw, bore: m.shaftD + tol * 0.5, hubLen: 4, hubD: Math.max(m.shaftD + 6, 8), dFlat: false });
  const spur = spurGear({ m: d.module, z: d.spur, width: gw, bore: d.axleD + tol, hubLen: 6, setScrew: true, lighten: true });
  const gearTf = (x: number, z: number) => (o.side > 0 ? T().rot(-90, 0, 0) : T().rot(90, 0, 0)).move(x, gy, z);
  ctx.allow(`pinion-${d.pinion}`, `spur-${d.spur}`);
  if (c.make.gears === 'print') {
    ctx.place(printPart(ctx, `pinion-${d.pinion}`, `Шестерня ${d.pinion}T m${d.module}`, 'drive', pin, { finish: 'accent', note: 'PETG/нейлон, 100 % заполнение' }), gearTf(mx, mz), [0, o.side * 2.4, 0]);
    ctx.place(printPart(ctx, `spur-${d.spur}`, `Шестерня ${d.spur}T m${d.module}`, 'drive', spur, { finish: 'accent', note: 'Стопорный винт M3 с гайкой в ступице' }), gearTf(o.ax, o.az), [0, o.side * 2.4, 0]);
    ctx.screw(3, 4, 1);
    ctx.nut(3, 1, false);
  } else {
    ctx.place(buyPart(ctx, `pinion-${d.pinion}`, `Шестерня ${d.pinion}T`, 'drive', pin, 'brass'), gearTf(mx, mz), [0, o.side * 2.4, 0]);
    ctx.place(buyPart(ctx, `spur-${d.spur}`, `Шестерня ${d.spur}T`, 'drive', spur, 'dark'), gearTf(o.ax, o.az), [0, o.side * 2.4, 0]);
    ctx.buy('drivetrain', 'Шестерня (пиньон)', `m${d.module} ${d.pinion}T, вал ${m.shaftD}`, 1);
    ctx.buy('drivetrain', 'Шестерня ведомая', `m${d.module} ${d.spur}T, вал ${d.axleD}`, 1);
  }
  const ro = gearOuterR(d.module, d.spur);
  // the spur may dip through the plate: cut a slot there
  s.extraCuts.push(move(box(ro * 2 + 6, gw + 5, 400, 'xy'), o.ax, gy + (o.side * gw) / 2, -200));
  if (o.az - ro < 4) ctx.warn('error', `Ведомая шестерня (Ø${(2 * ro).toFixed(0)}) почти касается земли — уменьшите число зубьев/модуль или увеличьте колёса`);
  ctx.buy('electronics', 'Мотор', motorSpecLine(c), 1);
  return { x0: Math.min(o.ax, mx) - r - 8, x1: Math.max(o.ax, mx) + r + 8, ratio: d.spur / d.pinion };
}

// ------------------------------------------------------------------ buggy (plate, spool, servo)

function buildBuggy(ctx: Ctx): void {
  const c = ctx.cfg;
  const tol = c.print.tol;
  const g = wheelGeom(c);
  const R = g.R;
  const wb = c.body.wheelbase;
  const ht = c.body.track / 2;
  const t = c.body.thickness;
  const b = bearingForShaft(c.drive.axleD);
  const kingR = Math.max(5, c.drive.axleD / 2 + 3.5);
  const gap = Math.max(14, 2 * kingR + 4);
  const tab = 4;
  // effective clearance: axle above the plate, beam above the plate
  const maxClear = Math.min(R - t - b.D / 2 - 5, R - gap / 2 - tab - t - 2);
  let clear = c.body.clearance;
  if (clear > maxClear) {
    ctx.warn('warn', `Клиренс ${clear} мм недостижим с колёсами Ø${c.wheels.d}: используется ${Math.max(3, Math.floor(maxClear))} мм (ось должна быть выше плиты)`);
    clear = Math.max(3, Math.floor(maxClear));
  }
  const zTop = clear + t;
  const s: Surface = { holes: [], keepouts: [], extraCuts: [] };
  const rearX = -wb / 2;
  const frontX = wb / 2;
  const plateW = c.body.width;
  const wi = ht - g.w / 2; // wheel inner face

  // ---- rear drive
  const yFace = Math.min(plateW / 2 - 2, wi - Math.max(5, c.drive.module * 7) - 4);
  const fwd = addSideDrive(ctx, s, { ax: rearX, az: R, baseZ: zTop, side: -1, yFace: -yFace, tag: '', forward: 1 });
  const bb = bearingBlock(b, { h: R - zTop, tol, screw: c.print.screw });
  const bbId = printPart(ctx, 'bearing-block', 'Опора подшипника', 'drive', bb.node);
  const bbY = Math.min(plateW / 2 - (b.B + 3) / 2 - 1, wi - (b.B + 3) / 2 - 2);
  ctx.place(bbId, T().move(rearX, bbY, zTop), [0, 0.5, 0.5]);
  for (const [hx, hy] of bb.holes) s.holes.push({ x: rearX + hx, y: bbY + hy, m: c.print.screw });
  ctx.screw(c.print.screw, t + 8, 2);
  ctx.buy('hardware', 'Подшипник', bearingLabel(b), 1, undefined, 'в опоре оси');
  const axleLen = 2 * ht + g.w - 6;
  addAxleRod(ctx, 'rear', rearX, R, axleLen, c.drive.axleD);
  if (c.drive.axle === 'diff') ctx.warn('info', 'Для багги на плите используется сплошная ось (spool); дифференциал доступен в мостах трака/краулера');

  // ---- front steering: beam + knuckles + tie rod + servo
  const kp = wi - 7;
  const stubLen = wi - kp - 1;
  const la = Math.max(14, Math.min(22, wb * 0.09));
  const alpha = c.steering.ackermann ? Math.atan2(kp, wb) : 0;
  const arm: [number, number] = [-la * Math.cos(alpha), -la * Math.sin(alpha)];
  const kg = { gap, stubLen, arm, armZ: 0 };
  const padDown = R - gap / 2 - tab - zTop;
  const beam = frontBeam({ kp, gap, tab, r: kingR, padDown, padL: 26, tol, m: c.print.screw, kingpinM: 3 });
  const beamId = printPart(ctx, 'front-beam', 'Передняя балка (C-хабы)', 'steering', beam.node, { note: 'Печать вверх дном не нужна: опоры под нижние проушины' });
  ctx.place(beamId, T().move(frontX, 0, R), [0, 0, -0.4]);
  for (const [hx, hy] of beam.holes) s.holes.push({ x: frontX + hx, y: hy, m: c.print.screw });
  ctx.screw(c.print.screw, t + 8, 4);
  const kl = knuckle(kg, { axleD: c.drive.axleD, tol, kingpinM: 3 });
  const klId = printPart(ctx, 'knuckle-l', 'Поворотный кулак левый', 'steering', move(kl, 0, 0, gap / 2 - 0.3), { note: 'Печать вертикально (ось шкворня по Z)' });
  const krId = printPart(ctx, 'knuckle-r', 'Поворотный кулак правый', 'steering', move(mirror(kl, 0, 1, 0), 0, 0, gap / 2 - 0.3));
  const kli = ctx.place(klId, T().move(0, 0, -(gap / 2 - 0.3)).move(frontX, kp, R), [0, 1, 0]);
  const kri = ctx.place(krId, T().move(0, 0, -(gap / 2 - 0.3)).move(frontX, -kp, R), [0, -1, 0]);
  ctx.screw(3, gap + 2 * tab + 4, 2, 'шкворни');
  ctx.nut(3, 2);
  // stub axles = steel screws/rods through knuckle and wheel
  const stubL = stubLen + g.w + 8;
  const stubId = buyPart(ctx, 'stub-axle', `Полуось Ø${c.drive.axleD}`, 'steering', rodMock(c.drive.axleD, stubL), 'steel');
  const sli = ctx.place(stubId, T().rot(-90, 0, 0).move(frontX, kp - 2, R));
  const sri = ctx.place(stubId, T().rot(90, 0, 0).move(frontX, -kp + 2, R));
  ctx.steer.push({ label: 'левое', pivot: [frontX, kp, R], axis: [0, 0, 1], members: [kli, sli], wheelAt: { x: frontX, side: 1 } });
  ctx.steer.push({ label: 'правое', pivot: [frontX, -kp, R], axis: [0, 0, 1], members: [kri, sri], wheelAt: { x: frontX, side: -1 } });
  ctx.buy('drivetrain', 'Пруток стальной (полуоси)', `Ø${c.drive.axleD}×${Math.ceil(stubL)} мм`, 2);
  // tie rod between arm tips
  const tipL: V3 = [frontX + arm[0], kp + arm[1], R];
  const tipR: V3 = [frontX + arm[0], -kp - arm[1], R];
  const tie = alignX(tipR, tipL);
  const linkId = c.make.links === 'print'
    ? printPart(ctx, `link-${Math.round(tie.len)}`, `Рулевая тяга ${Math.round(tie.len)} мм`, 'steering', diff(link(tie.len, { eyeR: 4, hole: 3.4, t: 4 }), move(cyl(1.3, 20, { center: true }), tie.len / 2, 0, 0)), { finish: 'accent' })
    : buyPart(ctx, `link-${Math.round(tie.len)}`, 'Рулевая тяга', 'steering', rodEndMock(tie.len), 'steel');
  ctx.place(linkId, T().move(0, 0, 2).then(tie.tf), [0, 0, 0.6]);
  if (c.make.links === 'buy') ctx.buy('drivetrain', 'Тяга M3 с шаровыми наконечниками', `${Math.round(tie.len)} мм`, 1);
  ctx.screw(3, 12, 2, 'тяга-кулак');
  // servo: upright behind the tie rod, spline forward, horn → drag link → tie rod centre
  const sv = c.servo;
  const lift = 3.5;
  const spl = servoSpline(sv);
  const servoX = tipL[0] - 14 - spl[0];
  const splX = servoX - spl[0];
  const mountRes = servoMount(sv, { tol, screw: c.print.screw, lift });
  const smId = printPart(ctx, 'servo-mount', `Крепление серво ${sv.name}`, 'steering', mountRes.node);
  ctx.place(smId, T().rot(0, 0, 180).move(servoX, 0, zTop), [0, 0, 0.6]);
  for (const [hx, hy] of mountRes.baseHoles) s.holes.push({ x: servoX - hx, y: -hy, m: c.print.screw });
  ctx.screw(c.print.screw, t + 6, 2);
  ctx.screw(sv.holeD >= 2.4 ? 3 : 2, 10, 4, 'серво');
  const svId = buyPart(ctx, 'servo', sv.name, 'steering', servoMock(sv), 'servo', `${sv.torque} кг·см`);
  ctx.place(svId, T().rot(0, 0, 180).move(servoX, 0, zTop + lift), [0, 0, 1.2]);
  ctx.buy('electronics', 'Сервопривод', `${sv.name}, ${sv.torque} кг·см, ${sv.bodyL}×${sv.bodyW} мм`, 1);
  const hornLen = Math.min(18, Math.max(10, la * 0.8));
  const splZ = zTop + lift + spl[2];
  ctx.place(buyPart(ctx, 'servo-horn', 'Качалка серво', 'steering', hornMock(sv, hornLen), 'dark'), T().move(splX, 0, splZ), [0, 0, 1.4]);
  const dl = alignX([splX + hornLen, 0, splZ + 2], [tipL[0], 0, R + 4]);
  const dlId = printPart(ctx, `link-${Math.round(dl.len)}`, `Тяга серво ${Math.round(dl.len)} мм`, 'steering', link(Math.max(6, dl.len), { eyeR: 3.5, hole: 2.2, t: 3 }), { finish: 'accent' });
  ctx.place(dlId, T().move(0, 0, -1.5).then(dl.tf), [0, 0, 1]);
  ctx.linkage.push(linkId, dlId, 'servo-horn');
  ctx.screw(2, 8, 2, 'тяга серво');
  ctx.dim('Рычаг кулака', [frontX, kp, R + 12], [tipL[0], tipL[1], R + 12]);

  // ---- payload between motor zone and servo zone
  const servoZone0 = servoX - sv.flangeL / 2 - 10;
  addPayload(ctx, s, fwd.x1, servoZone0, zTop, plateW - 6);
  s.keepouts.push({ x: servoX, y: 0, w: sv.flangeL + 16, h: sv.bodyW + 14 });
  s.keepouts.push({ x: frontX, y: 0, w: 30, h: 2 * kp * 0.55 + 10 });

  // ---- plate + bumpers
  const plate = diff(
    chassisPlate({ L: c.body.length, W: plateW, t, r: 8, pattern: c.body.lightening, holes: s.holes.map((h) => ({ ...h })), keepouts: s.keepouts, tol, noseTaper: plateW * 0.16 }),
    ...s.extraCuts.map((cut) => move(cut, 0, 0, -clear)),
  );
  const pid = printPart(ctx, 'chassis-plate', 'Плита шасси', 'chassis', plate, { note: 'Заполнение 30–40 %, 4 периметра' });
  ctx.place(pid, T().move(0, 0, clear), [0, 0, -0.6]);
  if (c.body.bumpers) addBumpers(ctx, c.body.length / 2, -c.body.length / 2, clear, plateW, true);
  ctx.dim('Колёсная база', [rearX, ht + g.w / 2 + 8, 0.5], [frontX, ht + g.w / 2 + 8, 0.5]);
  ctx.dim('Клиренс', [0, -plateW / 2 - 4, 0], [0, -plateW / 2 - 4, clear]);
  ctx.stats.gearRatio = fwd.ratio;
}

function addBumpers(ctx: Ctx, xf: number, xr: number, zBase: number, W: number, onPlate: boolean): void {
  const c = ctx.cfg;
  const bw = Math.min(W * 0.9, 140);
  const node = bumper({ W: bw, depth: 18, h: 10, tabSpan: Math.min(bw * 0.5, W - 20), m: c.print.screw, tol: c.print.tol });
  const id = printPart(ctx, 'bumper', 'Бампер', 'chassis', node, { finish: 'accent', note: 'PETG/TPU' });
  const z = onPlate ? zBase + c.body.thickness : zBase;
  ctx.place(id, T().move(xf + 6, 0, z), [1, 0, 0]);
  ctx.place(id, T().rot(0, 0, 180).move(xr - 6, 0, z), [-1, 0, 0]);
  ctx.screw(c.print.screw, c.body.thickness + 6, 4);
}

// ------------------------------------------------------------------ solid-axle trucks (truck / crawler)

function buildSolidAxle(ctx: Ctx): void {
  const c = ctx.cfg;
  const tol = c.print.tol;
  const g = wheelGeom(c);
  const R = g.R;
  const wb = c.body.wheelbase;
  const ht = c.body.track / 2;
  const d = c.drive;
  const b = bearingForShaft(d.axleD);
  const ringR = gearOuterR(d.module, d.ring);
  const wi = ht - g.w / 2;
  const kingOff = 9;
  const t = c.body.thickness;
  const railT = 3;
  const railH = Math.max(16, Math.min(26, wb * 0.08));
  const W = c.body.width;
  const railY = W / 2 - railT / 2;
  const frontDriven = d.layout === 'awd' || d.layout === 'fwd';
  const rearDriven = d.layout !== 'fwd';
  const geoms = {
    front: axleHousingGeom(d.axleD, b, ringR, wi - 7 - kingOff, -1),
    rear: axleHousingGeom(d.axleD, b, ringR, wi - 3, 1),
  };
  const rt = geoms.rear.rt;
  // ---- frame height from the suspension
  let frameBottom = c.body.clearance + t; // underside of rails = tray top
  const leafL = Math.min(wb * 0.46, 130);
  const susp = c.suspension;
  const stackH = susp.leaves * susp.leafThickness;
  const eyeR = 3.4 / 2 + 1.6;
  let arch = 0;
  if (susp.kind === 'leaf') {
    const drop = 10;
    const eyeZ = frameBottom + railH / 2 - drop;
    arch = eyeZ - (R + rt + 2) - eyeR - stackH;
    const maxArch = leafL / 6;
    if (arch < 2) {
      const need = 2 - arch;
      ctx.warn('warn', `Клиренс рамы поднят на ${need.toFixed(0)} мм — иначе рессорам не хватает высоты над мостом`);
      frameBottom += need;
      arch = 2;
    } else if (arch > maxArch) {
      ctx.warn('info', `Рессоры ограничены стрелой ${maxArch.toFixed(0)} мм; рама опущена`);
      frameBottom -= arch - maxArch;
      arch = maxArch;
    }
  } else if (frameBottom < R + rt + 6) {
    ctx.warn('info', `Рама поднята на ${(R + rt + 6 - frameBottom).toFixed(0)} мм, чтобы пройти над мостами`);
    frameBottom = R + rt + 6;
  }
  const clearEff = frameBottom - t;
  const s: Surface = { holes: [], keepouts: [], extraCuts: [] };
  const railHoles: { x: number; z: number; m: number }[] = [];
  const axleXs = { front: wb / 2, rear: -wb / 2 };

  // ---- axles
  for (const which of ['front', 'rear'] as const) {
    const ax = axleXs[which];
    const geo = geoms[which];
    const steer = which === 'front';
    const driven = which === 'front' ? frontDriven : rearDriven;
    const mounts: S3[] = [];
    if (susp.kind === 'leaf') {
      for (const sy of [-1, 1]) mounts.push(move(box(16, susp.leafWidth + 4, 3, true), 0, sy * railY, rt + 1));
    } else if (susp.kind === 'coil') {
      for (const sy of [-1, 1]) mounts.push(move(union(box(8, 4, rt + 6, 'xy'), cylY(4, 4, { center: true })), -geo.pinionDir * 0, sy * (railY + 8), rt));
      for (const sy of [-1, 1]) mounts.push(move(box(8, 4, rt + 4, 'xy'), 0, sy * railY * 0.8, -rt - 4));
    }
    if (steer) mounts.push(move(box(26, 20, 3, true), 0, railY * 0.2, rt + 1.5));
    const body = axleHousing(geo, { axleD: d.axleD, bearing: b, tol, steer, kingpinOff: kingOff, mounts });
    const halves = splitHalves(body);
    const label = which === 'front' ? 'Передний мост' : 'Задний мост';
    const topId = printPart(ctx, `axle-${which}-top`, `${label}: верхняя половина`, 'drive', halves.top, { finish: 'accent', note: 'Печать плоскостью разъёма вниз, поддержки не нужны' });
    const botId = printPart(ctx, `axle-${which}-bottom`, `${label}: нижняя половина`, 'drive', halves.bottom, { finish: 'accent', note: 'Печать плоскостью разъёма вниз' });
    ctx.place(topId, T().move(ax, 0, R), [0, 0, 0.6]);
    ctx.place(botId, T().rot(180, 0, 0).move(ax, 0, R), [0, 0, -0.6]);
    ctx.screw(3, 2 * rt + 4, 6, 'стяжка моста');
    ctx.nut(3, 6, false);
    ctx.buy('hardware', 'Подшипник', bearingLabel(b), steer ? 3 : 5, undefined, `${label.toLowerCase()}`);
    // ring + pinion inside
    if (driven) {
      const ring = bevelGear({ m: d.module, z: d.ring, face: Math.max(4, d.module * 6), bore: d.axleD + tol, coneTop: 0.82, hubLen: 4 });
      const pin = bevelGear({ m: d.module, z: d.ringPinion, face: Math.max(4, d.module * 6), bore: d.axleD + tol, coneTop: 0.7, hubLen: 6 });
      const rid = c.make.gears === 'print'
        ? printPart(ctx, `ring-${d.ring}`, `Коронная ${d.ring}T`, 'drive', ring, { finish: 'dark', note: '100 % заполнение, нейлон/PETG' })
        : buyPart(ctx, `ring-${d.ring}`, `Коронная ${d.ring}T`, 'drive', ring, 'brass');
      const pid = c.make.gears === 'print'
        ? printPart(ctx, `bevel-pinion-${d.ringPinion}`, `Ведущая ${d.ringPinion}T`, 'drive', pin, { finish: 'dark' })
        : buyPart(ctx, `bevel-pinion-${d.ringPinion}`, `Ведущая ${d.ringPinion}T`, 'drive', pin, 'brass');
      ctx.allow(rid, pid);
      const rp = (d.module * d.ring) / 2;
      ctx.place(rid, T().rot(90, 0, 0).move(ax, -geo.pinionDir * 2, R), [0, 0, 1.2]);
      ctx.place(pid, T().rot(0, -90 * geo.pinionDir, 0).move(ax + geo.pinionDir * (rp * 0.55 + 4), 0, R), [geo.pinionDir, 0, 1.2]);
      if (c.make.gears === 'buy') ctx.buy('drivetrain', 'Пара коническая', `m${d.module} ${d.ring}/${d.ringPinion}`, 1);
      if (d.axle === 'diff') {
        ctx.buy('drivetrain', 'Дифференциал (сателлиты+полуосевые)', `под ось Ø${d.axleD}`, 1, undefined, 'или печать — см. README');
      }
    }
    // axle shafts
    const shaftLen = 2 * (geo.half + (steer ? kingOff : 0)) + g.w;
    addAxleRod(ctx, which, ax, R, shaftLen, d.axleD);
    if (steer) addSolidSteering(ctx, ax, R, geo.half + kingOff, rt, wi, tol);
    // suspension per axle
    if (susp.kind === 'leaf') {
      const ls = leafSpring({ L: leafL, arch, leaves: susp.leaves, t: susp.leafThickness, w: susp.leafWidth, eyeHole: 3.4 });
      const leafId = c.make.leafSprings === 'print'
        ? printPart(ctx, 'leaf-spring', `Рессора ${susp.leaves} листа ${Math.round(leafL)} мм`, 'suspension', ls.node, { finish: 'dark', material: 'PETG', note: 'Печать на боку (слои вдоль листа), PETG/нейлон' })
        : buyPart(ctx, 'leaf-spring', 'Рессора', 'suspension', ls.node, 'steel', `${Math.round(leafL)} мм`);
      if (c.make.leafSprings === 'buy') ctx.buy('drivetrain', 'Рессора стальная', `${Math.round(leafL)} мм, ширина ${susp.leafWidth}`, 4);
      const springBottom = R + rt + 2;
      for (const sy of [-1, 1]) {
        ctx.place(leafId, T().rot(90, 0, 0).move(ax, sy * railY + susp.leafWidth / 2, springBottom - susp.leaves * susp.leafThickness), [0, 0, 0.5]);
      }
      const eyeZ = springBottom - stackH + ls.eyeY;
      const drop = frameBottom + railH / 2 - eyeZ;
      const hanger = springHanger({ drop, w: susp.leafWidth, m: 3, tol });
      const hid = printPart(ctx, `spring-hanger-${Math.round(drop)}`, 'Серьга рессоры', 'suspension', rotate(hanger, -90, 0, 0), { note: 'Печать плоской стороной вниз' });
      for (const sy of [-1, 1]) for (const sx of [-1, 1]) {
        const ex = ax + (sx * leafL) / 2;
        const tf = sy > 0 ? T().rot(90, 0, 0).move(ex, sy * (railY - railT / 2) - susp.leafWidth - 6.4, frameBottom + railH / 2) : T().rot(90, 0, 0).rot(0, 0, 180).move(ex, sy * (railY - railT / 2) + susp.leafWidth + 6.4, frameBottom + railH / 2);
        ctx.place(hid, tf, [0, sy * 0.4, 0.4]);
        railHoles.push({ x: ex, z: railH / 2, m: 3 });
      }
      ctx.screw(3, 16, 8, 'серьги рессор');
      ctx.screw(3, susp.leafWidth + 10, 8, 'оси ушек рессор');
      ctx.buy('hardware', 'U-болт (стремянка)', `M3, ширина ${susp.leafWidth + 2} мм`, 4);
    } else if (susp.kind === 'coil') {
      const sp = susp.spring;
      const len = Math.round(sp.freeLen + 14);
      const lowZ = R + rt + 3;
      const topZ = lowZ + len;
      const sy0 = railY + 8;
      const shock = c.make.shocks === 'print'
        ? printPart(ctx, `shock-${len}`, `Амортизатор ${len} мм (корпус)`, 'suspension', printedShockBody(len, sp), { note: 'Пружина покупная' })
        : buyPart(ctx, `shock-${len}`, `Амортизатор ${len} мм`, 'suspension', shockMock(len, sp, Math.max(sp.od - 2 * sp.wireD - 1, 7)), 'alu');
      for (const sy of [-1, 1]) ctx.place(shock, T().move(ax, sy * sy0, lowZ), [0, sy * 0.3, 0.8]);
      ctx.buy('drivetrain', c.make.shocks === 'print' ? 'Пружина' : 'Амортизатор масляный', c.make.shocks === 'print' ? `${sp.name}: проволока ${sp.wireD}, Ø${sp.od}×${sp.freeLen}` : `${len} мм, пружина ${sp.name}`, 2);
      // towers on the rails
      const towerUp = topZ - (frameBottom + railH / 2);
      if (towerUp < 4) ctx.warn('warn', 'Амортизатор слишком короткий для этой высоты рамы — выберите пружину длиннее или поднимите раму');
      const tower = springHanger({ drop: Math.max(6, towerUp), w: 6, m: 3, tol });
      const tid = printPart(ctx, `shock-tower-${Math.round(Math.max(6, towerUp))}`, 'Стойка амортизатора', 'suspension', rotate(tower, -90, 0, 0));
      for (const sy of [-1, 1]) {
        const tf = T().rot(0, 180, 0).rot(sy > 0 ? 180 : 0, 0, 0).move(ax, sy * (railY + railT / 2), frameBottom + railH / 2);
        ctx.place(tid, T().rot(90, 0, 0).then(tf), [0, sy * 0.4, 0.6]);
        railHoles.push({ x: ax, z: railH / 2, m: 3 });
      }
      // lower links (4-link)
      const linkLen = Math.min(wb * 0.32, 90);
      for (const sy of [-1, 1]) {
        const a: V3 = [ax - Math.sign(ax) * linkLen, sy * railY * 0.8, frameBottom - 2];
        const bpt: V3 = [ax, sy * railY * 0.8, R - rt - 2];
        const ln = alignX(a, bpt);
        const lid = c.make.links === 'print'
          ? printPart(ctx, `link-${Math.round(ln.len)}`, `Тяга подвески ${Math.round(ln.len)} мм`, 'suspension', link(ln.len, { eyeR: 4, hole: 3.4, t: 5 }), { finish: 'accent' })
          : buyPart(ctx, `link-${Math.round(ln.len)}`, 'Тяга подвески', 'suspension', rodEndMock(ln.len), 'steel');
        ctx.place(lid, T().move(0, 0, -2.5).then(ln.tf), [0, 0, -0.5]);
        if (c.make.links === 'buy') ctx.buy('drivetrain', 'Тяга M3 с шаровыми наконечниками', `${Math.round(ln.len)} мм`, 1);
      }
      ctx.screw(3, 14, 8, 'амортизаторы и тяги');
    } else {
      ctx.warn('info', 'Жёсткая подвеска моста: мост крепится к раме через стойки');
    }
  }

  // ---- center transmission + driveshafts
  const C = gearCenterDistance(d.module, d.pinion, d.spur);
  const spurR = gearOuterR(d.module, d.spur);
  const gw = Math.max(5, d.module * 7);
  const baseDrop = b.D / 2 + 4;
  const trans = transmissionCase({ cd: C, spurR, gearW: gw, bearing: b, motorFace: { d: c.motor.d, bossD: c.motor.bossD, holeSpacing: c.motor.holeSpacing, holeSpacing2: c.motor.holeSpacing2, screw: c.motor.screw }, tol, screw: c.print.screw, baseDrop });
  const transX = d.layout === 'awd' ? Math.min(15, wb * 0.08) : -wb * 0.05;
  const outZ = frameBottom + baseDrop;
  const tid = printPart(ctx, 'transmission', 'Редуктор (раздатка)', 'drive', trans.node, { finish: 'accent', note: 'Печать основанием вниз' });
  ctx.place(tid, T().move(transX, 0, outZ), [0, 0, 1]);
  for (const [hx, hy] of trans.holes) s.holes.push({ x: transX + hx, y: hy, m: c.print.screw });
  ctx.buy('hardware', 'Подшипник', bearingLabel(b), 2, undefined, 'выходной вал редуктора');
  const m = c.motor;
  const out = motorOutput(m);
  const motorTf = T().rot(0, 90, 0).move(transX - trans.len / 2 - (out.p[2] - m.bossH), 0, outZ + C);
  const mo = buyPart(ctx, 'motor', m.name, 'drive', motorMock(m), 'motor', motorSpecLine(c));
  ctx.place(mo, motorTf, [-1, 0, 0.6]);
  ctx.buy('electronics', 'Мотор', motorSpecLine(c), 1);
  ctx.screw(m.screw, 6, m.holeSpacing > 0 ? 2 : 0);
  const pin = spurGear({ m: d.module, z: d.pinion, width: gw, bore: m.shaftD + tol * 0.5, hubLen: 4, hubD: Math.max(m.shaftD + 6, 8) });
  const spur = spurGear({ m: d.module, z: d.spur, width: gw, bore: d.axleD + tol, hubLen: 5, setScrew: true, lighten: true });
  const gx = transX - trans.len / 2 + Math.max(b.B + 2, 5) + 3;
  const gearRole = c.make.gears === 'print';
  const pinId = gearRole ? printPart(ctx, `pinion-${d.pinion}`, `Шестерня ${d.pinion}T m${d.module}`, 'drive', pin, { finish: 'dark' }) : buyPart(ctx, `pinion-${d.pinion}`, `Шестерня ${d.pinion}T`, 'drive', pin, 'brass');
  const spurId = gearRole ? printPart(ctx, `spur-${d.spur}`, `Шестерня ${d.spur}T m${d.module}`, 'drive', spur, { finish: 'dark' }) : buyPart(ctx, `spur-${d.spur}`, `Шестерня ${d.spur}T`, 'drive', spur, 'dark');
  ctx.allow(pinId, spurId);
  ctx.place(pinId, T().rot(0, 90, 0).move(gx, 0, outZ + C), [0, 0, 2]);
  ctx.place(spurId, T().rot(0, 90, 0).move(gx, 0, outZ), [0, 0, 2]);
  if (!gearRole) ctx.buy('drivetrain', 'Шестерни редуктора', `m${d.module} ${d.pinion}/${d.spur}`, 1);
  addAxleRod(ctx, 'trans', transX, outZ, trans.len + 14, d.axleD, 0, 'x');
  // driveshafts
  const dsD = Math.max(5, d.axleD + 1);
  for (const which of ['front', 'rear'] as const) {
    const driven = which === 'front' ? frontDriven : rearDriven;
    if (!driven) continue;
    const geo = geoms[which];
    const ax = axleXs[which];
    const a: V3 = [transX + (which === 'front' ? 1 : -1) * (trans.len / 2 + 7), 0, outZ];
    const bpt: V3 = [ax + geo.pinionDir * (geo.pinionLen + 2), 0, R];
    const al = alignZ(a, bpt);
    if (c.make.driveshafts === 'print') {
      const pair = printedShaftPair(al.len, 5, tol);
      const tId = printPart(ctx, `ds-tube-${which}`, `Кардан ${which === 'front' ? 'передний' : 'задний'}: труба`, 'drive', pair.tube, { finish: 'dark' });
      const rId = printPart(ctx, `ds-rod-${which}`, `Кардан ${which === 'front' ? 'передний' : 'задний'}: шток`, 'drive', pair.rod, { finish: 'dark' });
      ctx.place(tId, al.tf, [0, 0, -1]);
      ctx.place(rId, T().rot(180, 0, 0).move(0, 0, al.len).then(al.tf), [0, 0, -1]);
    } else {
      const id = buyPart(ctx, `driveshaft-${which}`, 'Кардан металлический', 'drive', driveshaft(al.len, dsD), 'steel');
      ctx.place(id, al.tf, [0, 0, -1]);
      ctx.buy('drivetrain', 'Кардан телескопический', `${Math.round(al.len - 8)}–${Math.round(al.len + 8)} мм`, 1);
    }
    ctx.dim(`Кардан ${which === 'front' ? 'пер.' : 'зад.'}`, a, bpt);
  }

  // ---- frame: rails, tray, top deck, cross members, bumpers
  const L = c.body.length;
  const F = 8;
  const flangeY = railY - F / 2;
  const flangeHoles: { x: number; m: number }[] = [];
  const innerHanger = susp.kind === 'leaf' ? wb / 2 - leafL / 2 - 8 : Infinity;
  const trayL = Math.min(L - 30, wb * 0.75, 2 * innerHanger);
  const frameTop = frameBottom + railH;
  // Payload rides on a deck bolted to the top flanges: pick the longest stretch
  // of frame that nothing pokes through (motor + gearbox, axle-mounted servo).
  const m0 = transX - trans.len / 2 - m.len - 10;
  const busy: [number, number][] = [[m0 - 4, transX + trans.len / 2 + 4]];
  if (c.steering.kind === 'servo' && R + rt + 6.5 + c.servo.bodyH + susp.travel > frameTop) busy.push([wb / 2 - c.servo.bodyW / 2 - 16, Infinity]);
  const free = freeIntervals(-L / 2 + 24, L / 2 - 24, busy);
  const [d0, d1] = free.reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a), [0, 0] as [number, number]);
  const deckS: Surface = { holes: [], keepouts: [], extraCuts: [] };
  const deckCx = (d0 + d1) / 2;
  addPayload(ctx, deckS, d0 + 6, d1 - 6, frameTop + t, W - 8);
  // payload holes/keepouts come in vehicle X; the deck part is centred on deckCx
  for (const h of deckS.holes) h.x -= deckCx;
  for (const k of deckS.keepouts) k.x -= deckCx;
  for (const sx of [-1, 1]) {
    const lx = sx * ((d1 - d0) / 2 - 8);
    flangeHoles.push({ x: deckCx + lx, m: c.print.screw });
    for (const sy of [-1, 1]) deckS.holes.push({ x: lx, y: sy * flangeY, m: c.print.screw });
  }
  const deck = chassisPlate({ L: d1 - d0, W, t, r: 4, pattern: c.body.lightening, holes: deckS.holes, keepouts: deckS.keepouts, tol });
  const deckId = printPart(ctx, 'top-deck', 'Верхняя площадка', 'chassis', deck, { note: 'На верхних полках лонжеронов' });
  ctx.place(deckId, T().move(deckCx, 0, frameTop), [0, 0, 1.6]);
  ctx.screw(c.print.screw, t + railT + 4, 4, 'площадка к лонжеронам');
  ctx.nut(c.print.screw, 4, true);
  s.keepouts.push({ x: transX, y: 0, w: trans.len + 30, h: 40 });
  if (m0 < -trayL / 2) ctx.warn('info', 'Мотор выступает за нижнюю площадку — проверьте зазор до заднего кардана');
  for (const sx of [-1, 1]) {
    const x = sx * (trayL / 2 - 8);
    flangeHoles.push({ x, m: c.print.screw });
    for (const sy of [-1, 1]) s.holes.push({ x, y: sy * flangeY, m: c.print.screw });
  }
  ctx.screw(c.print.screw, t + railT + 4, 4, 'нижняя площадка к лонжеронам');
  ctx.nut(c.print.screw, 4, true);
  const tray = chassisPlate({ L: trayL, W: W + 2, t, r: 4, pattern: c.body.lightening, holes: s.holes, keepouts: s.keepouts, tol });
  const trayId = printPart(ctx, 'tray', 'Площадка рамы', 'chassis', tray, { note: 'Крепится к нижним полкам лонжеронов' });
  ctx.place(trayId, T().move(0, 0, frameBottom - t), [0, 0, -0.8]);
  for (const cx of [L / 2 - 12, -L / 2 + 12]) {
    railHoles.push({ x: cx, z: railH * 0.6, m: c.print.screw });
  }
  const railNode = frameRail({ L, H: railH, F, t: railT, holes: railHoles, flangeHoles, tol, pattern: true });
  const railId = printPart(ctx, 'frame-rail', `Лонжерон ${L} мм`, 'chassis', railNode, { finish: 'accent', note: L > Math.hypot(c.print.bedX, c.print.bedY) - 10 ? 'Длиннее стола — печать из двух частей' : 'Печать стенкой вниз' });
  // print frame: web on bed (z ∈ [0,t]), flanges up; vehicle: web vertical at y = ±railY, flanges inward
  ctx.place(railId, T().move(0, 0, -railT / 2).rot(90, 0, 0).move(0, railY, frameBottom + railH / 2), [0, 1, 0]);
  ctx.place(railId, T().move(0, 0, -railT / 2).rot(-90, 0, 0).move(0, -railY, frameBottom + railH / 2), [0, -1, 0]);
  const xmSpan = 2 * railY - railT;
  const xm = crossMember({ span: xmSpan, w: 14, h: railH - 4, t: 3, tol, m: c.print.screw });
  const xmId = printPart(ctx, 'cross-member', 'Поперечина', 'chassis', xm);
  for (const cx of [L / 2 - 12, -L / 2 + 12]) ctx.place(xmId, T().move(cx, 0, frameBottom + 1), [0, 0, 0.4]);
  ctx.screw(c.print.screw, 10, 4 + railHoles.length);
  ctx.nut(c.print.screw, 4 + railHoles.length);
  if (c.body.bumpers) addBumpers(ctx, L / 2, -L / 2, frameBottom + railH * 0.3, W + 20, false);
  ctx.dim('Колёсная база', [-wb / 2, ht + g.w / 2 + 8, 0.5], [wb / 2, ht + g.w / 2 + 8, 0.5]);
  ctx.dim('Клиренс под мостом', [wb / 2 + geoms.front.rp + 6, 0, 0], [wb / 2 + geoms.front.rp + 6, 0, R - geoms.front.rp]);
  ctx.dim('Клиренс рамы', [0, -W / 2 - 6, 0], [0, -W / 2 - 6, clearEff]);
  const ratio = (d.spur / d.pinion) * (d.ring / d.ringPinion);
  ctx.stats.gearRatio = ratio;
  if (R - geoms.front.rp < 10) ctx.warn('warn', `Клиренс под редуктором моста всего ${(R - geoms.front.rp).toFixed(0)} мм — увеличьте колёса или уменьшите коронную шестерню`);
  if (c.make.axles === 'print') ctx.warn('warn', 'Печатные оси в ведущих мостах быстро изнашиваются — рекомендуется стальной пруток');
}

function addSolidSteering(ctx: Ctx, ax: number, R: number, kp: number, rt: number, wi: number, tol: number): void {
  const c = ctx.cfg;
  const gapH = rt * 2 + 2;
  const la = Math.max(16, Math.min(24, c.body.wheelbase * 0.09));
  const alpha = c.steering.ackermann ? Math.atan2(kp, c.body.wheelbase) : 0;
  const arm: [number, number] = [-la * Math.cos(alpha), -la * Math.sin(alpha)];
  const kg = { gap: gapH, stubLen: Math.max(4, wi - kp - 1), arm, armZ: gapH / 2 - 2.5 };
  const kl = knuckle(kg, { axleD: c.drive.axleD, tol, kingpinM: 3 });
  const lift = gapH / 2 - 0.3;
  const klId = printPart(ctx, 'knuckle-l', 'Поворотный кулак левый', 'steering', move(kl, 0, 0, lift));
  const krId = printPart(ctx, 'knuckle-r', 'Поворотный кулак правый', 'steering', move(mirror(kl, 0, 1, 0), 0, 0, lift));
  const kli = ctx.place(klId, T().move(0, 0, -lift).move(ax, kp, R), [0, 1, 0]);
  const kri = ctx.place(krId, T().move(0, 0, -lift).move(ax, -kp, R), [0, -1, 0]);
  ctx.steer.push({ label: 'левое', pivot: [ax, kp, R], axis: [0, 0, 1], members: [kli], wheelAt: { x: ax, side: 1 } });
  ctx.steer.push({ label: 'правое', pivot: [ax, -kp, R], axis: [0, 0, 1], members: [kri], wheelAt: { x: ax, side: -1 } });
  ctx.screw(3, gapH + 10, 2, 'шкворни');
  ctx.nut(3, 2);
  const tipL: V3 = [ax + arm[0], kp + arm[1], R + kg.armZ + 2];
  const tipR: V3 = [ax + arm[0], -kp - arm[1], R + kg.armZ + 2];
  const tie = alignX(tipR, tipL);
  const lid = c.make.links === 'print'
    ? printPart(ctx, `link-${Math.round(tie.len)}`, `Рулевая тяга ${Math.round(tie.len)} мм`, 'steering', link(tie.len, { eyeR: 4, hole: 3.4, t: 4 }), { finish: 'accent' })
    : buyPart(ctx, `link-${Math.round(tie.len)}`, 'Рулевая тяга', 'steering', rodEndMock(tie.len), 'steel');
  ctx.place(lid, T().move(0, 0, 0).then(tie.tf), [0, 0, 0.6]);
  if (c.make.links === 'buy') ctx.buy('drivetrain', 'Тяга M3 с шаровыми наконечниками', `${Math.round(tie.len)} мм`, 1);
  // axle-mounted servo on the housing top pad, horn toward the left knuckle
  const sv = c.servo;
  const mountZ = R + rt + 3;
  const sm = servoMount(sv, { tol, screw: c.print.screw, lift: 3.5 });
  const smId = printPart(ctx, 'servo-mount', `Крепление серво ${sv.name}`, 'steering', sm.node);
  const sy = c.body.width / 2 * 0.2;
  ctx.place(smId, T().rot(0, 0, 90).move(ax - 4, sy, mountZ), [0, 0, 0.8]);
  const svId = buyPart(ctx, 'servo', sv.name, 'steering', servoMock(sv), 'servo');
  ctx.place(svId, T().rot(0, 0, 90).move(ax - 4, sy, mountZ + 3.5), [0, 0, 1.4]);
  ctx.buy('electronics', 'Сервопривод', `${sv.name}, ${sv.torque} кг·см`, 1);
  ctx.screw(c.print.screw, 10, 2);
  const spl = servoSpline(sv);
  const splP: V3 = [ax - 4, sy + spl[0], mountZ + 3.5 + spl[2]];
  const hornLen = 16;
  ctx.place(printPart(ctx, 'horn-ext', 'Удлинитель качалки', 'steering', hornExtension(hornLen), { finish: 'accent' }), T().rot(0, 0, 180).move(splP[0], splP[1], splP[2]), [0, 0, 1.6]);
  const dl = alignX([splP[0] - hornLen, splP[1], splP[2] + 3], [tipL[0], tipL[1] - 6, tipL[2] + 4]);
  const dlId = printPart(ctx, `link-${Math.round(dl.len)}`, `Тяга серво ${Math.round(dl.len)} мм`, 'steering', link(Math.max(6, dl.len), { eyeR: 3.5, hole: 2.2, t: 3 }), { finish: 'accent' });
  ctx.place(dlId, T().move(0, 0, -1.5).then(dl.tf), [0, 0, 1]);
  ctx.linkage.push(lid, dlId, 'horn-ext');
  ctx.screw(2, 8, 2);
  // stub/axle ends
  void tol;
}

// ------------------------------------------------------------------ tank

function buildTank(ctx: Ctx): void {
  const c = ctx.cfg;
  const tol = c.print.tol;
  const tr = c.tracks;
  const wb = c.body.wheelbase;
  const t = c.body.thickness;
  const sideT = 4;
  const clear = c.body.clearance;
  const zTop = clear + t;
  let W = c.body.width;
  const yTrack = c.body.track / 2;
  const maxW = 2 * (yTrack - tr.width / 2 - sideT - 3);
  if (W > maxW) {
    ctx.warn('warn', `Корпус сужен до ${Math.floor(maxW)} мм, чтобы гусеницы не задевали борт`);
    W = Math.floor(maxW);
  }
  const knuckleR = tr.linkThickness / 2 + 0.9;
  const Rs = sprocketPitchR(tr.sprocketTeeth, tr.pitch);
  const rr = tr.roadWheelD / 2;
  const rwZ = rr + tr.linkThickness;
  const hc = Math.max(Rs + tr.linkThickness + 6, rwZ + 4, zTop - 2);
  const s: Surface = { holes: [], keepouts: [], extraCuts: [] };
  const rearX = -wb / 2;
  const frontX = wb / 2;
  // road wheels between sprocket and idler
  const n = tr.roadWheels;
  const span0 = rearX + Rs * 0.9;
  const span1 = frontX - Rs * 0.9;
  const rwXs = Array.from({ length: n }, (_, i) => span0 + ((span1 - span0) * (i + 0.5)) / n);
  if ((span1 - span0) / n < tr.roadWheelD + 2) ctx.warn('warn', 'Катки перекрываются — уменьшите их диаметр или количество, или увеличьте базу');
  // side plates
  const plateL = wb + 2 * Rs + 10;
  const zLow = rwZ - rr * 0.5 - 6;
  const zHigh = Math.max(hc + Rs * 0.5 + 4, zTop + 16);
  const plateH = zHigh - zLow;
  const pcz = (zHigh + zLow) / 2;
  const axleHoles = [
    { x: rearX, y: hc - pcz, d: c.motor.kind === 'tt' ? 9 : 6 },
    { x: frontX, y: hc - pcz, d: 3.4 },
    ...rwXs.map((x) => ({ x, y: rwZ - pcz, d: 3.4 })),
  ];
  const plateMount = [-1, 1].map((k) => ({ x: (k * plateL) / 3, y: zTop - t / 2 - pcz, m: c.print.screw }));
  const sp = sidePlate({ L: plateL, H: plateH, t: sideT, holes: axleHoles, mountHoles: plateMount, tol });
  const spId = printPart(ctx, 'side-plate', 'Борт (ходовая)', 'chassis', sp, { finish: 'accent' });
  for (const sy of [-1, 1]) {
    const tf = sy > 0 ? T().rot(90, 0, 0).move(0, W / 2 + sideT, pcz) : T().rot(-90, 0, 0).move(0, -W / 2 - sideT, pcz);
    ctx.place(spId, tf, [0, sy * 0.6, 0]);
  }
  // L-brackets join plate and sides: reuse cross member flange idea — the hull plate gets edge lips
  // running gear per side
  const pinD = 2 * knuckleR + 0.5;
  const sprocketNode = c.motor.kind === 'tt'
    ? sprocket({ z: tr.sprocketTeeth, pitch: tr.pitch, pinD, width: tr.width, bore: c.motor.shaftD, boreFlat: 3.7, tol })
    : sprocket({ z: tr.sprocketTeeth, pitch: tr.pitch, pinD, width: tr.width, bore: c.drive.axleD, tol });
  const sprId = printPart(ctx, 'sprocket', `Ведущая звезда ${tr.sprocketTeeth}T`, 'drive', sprocketNode, { finish: 'dark' });
  const idler = roadWheel({ d: Rs * 2 - 2, width: tr.width - 4, bore: 3.4 + tol, flange: false });
  const idlerId = printPart(ctx, 'idler', 'Ленивец', 'drive', idler, { finish: 'dark' });
  const rw = roadWheel({ d: tr.roadWheelD, width: tr.width - 4, bore: 3.4 + tol, flange: true });
  const rwId = printPart(ctx, 'road-wheel', 'Каток', 'drive', rw, { finish: 'dark' });
  const linkNode = trackLink({ pitch: tr.pitch, width: tr.width, t: tr.linkThickness, pinD: tr.pinD, tol, hornGap: 5 });
  const linkId = printPart(ctx, 'track-link', 'Трак гусеницы', 'drive', linkNode, { finish: 'tpu', note: 'Пальцы — пруток/филамент Ø' + tr.pinD });
  // links hinge into each other; sprocket teeth and wheels engage the links
  ctx.allow(linkId, linkId, sprId, idlerId, rwId);
  ctx.rolling.push(linkId, sprId, idlerId, rwId);
  let linksTotal = 0;
  for (const sy of [-1, 1] as const) {
    const ySide = (y: number) => (sy > 0 ? T().rot(-90, 0, 0).move(0, y, 0) : T().rot(90, 0, 0).move(0, y, 0));
    const yW0 = sy * (yTrack - (tr.width - 4) / 2) - (sy > 0 ? 0 : tr.width - 4);
    for (const x of rwXs) ctx.place(rwId, T().then(ySide(0)).move(x, sy > 0 ? yW0 : yW0 + tr.width - 4, rwZ), [0, sy * 1.2, 0]);
    ctx.place(idlerId, T().then(ySide(0)).move(frontX, sy > 0 ? yW0 : yW0 + tr.width - 4, hc), [0, sy * 1.2, 0]);
    ctx.place(sprId, T().then(ySide(0)).move(rearX, sy * (yTrack - tr.width / 2), hc), [0, sy * 1.2, 0]);
    // belt
    const circles: Circle2[] = [
      { x: rearX, z: hc, r: Rs },
      ...rwXs.map((x) => ({ x, z: rwZ, r: rr + tr.linkThickness / 2 - tr.linkThickness / 2 })),
      { x: frontX, z: hc, r: Rs - 1 },
    ].map((ci) => ({ ...ci, r: ci.r + tr.linkThickness / 2 }));
    const belt = beltPath(circles, undefined, tr.pitch);
    const count = Math.round(belt.length / tr.pitch);
    const path = beltPath(circles, count);
    linksTotal += count;
    for (const p of path.samples) {
      // link: local X along travel, Z inward; origin at pad bottom centre → offset outward by t/2
      const nx = Math.cos(((p.ang + 90) * Math.PI) / 180);
      const nz = Math.sin(((p.ang + 90) * Math.PI) / 180);
      ctx.place(linkId, T().move(0, 0, 0).rot(0, -p.ang, 0).move(p.x - (nx * tr.linkThickness) / 2, sy * yTrack, p.z - (nz * tr.linkThickness) / 2), [0, sy * 2, 0]);
    }
    // motor drive
    if (c.motor.kind === 'tt' && c.motor.gearbox) {
      const gb = c.motor.gearbox;
      const out = motorOutput(c.motor);
      const yOut = sy * (W / 2 - gb.h / 2 - 1);
      const base = sy > 0 ? T().rot(0, 90, 0).rot(90, 0, 0) : T().rot(0, 90, 0).rot(-90, 0, 0);
      const local = base.point(out.p);
      const mtf = base.move(rearX - local[0], yOut - local[1], hc - local[2]);
      const mo = buyPart(ctx, 'motor', c.motor.name, 'drive', motorMock(c.motor), 'motor', motorSpecLine(c));
      ctx.place(mo, mtf, [0, -sy * 0.6, 0.6]);
      // cradle under the gearbox
      const cradleH = Math.max(2, hc - gb.w / 2 - zTop);
      const cradle = diff(
        union(box(gb.len + 10, gb.h + 8, cradleH + 6, 'y'), move(box(gb.len + 24, gb.h + 8, 3, 'y'), -7, 0, 0)),
        move(box(gb.len + 1, gb.h + 2 * tol, 20, 'y'), 4.5, 0, cradleH),
        move(rotate(cyl(1.6, 40, { center: true }), 90, 0, 0), gb.len * 0.55, 0, cradleH + 3),
        ...[-6, gb.len + 12].map((x) => move(cyl((screwSpec(c.print.screw).clearance + tol) / 2, 20, { center: true }), x, 0, 0)),
      );
      const cid = printPart(ctx, 'tt-cradle', 'Ложемент мотор-редуктора', 'mounts', cradle, { note: 'Мотор фиксируется винтом M3 сквозь корпус редуктора' });
      const gx0 = rearX - (out.p[2] - c.motor.len - gb.len + gb.outX) ;
      void gx0;
      ctx.place(cid, T().move(rearX - gb.outX - 4.5, yOut, zTop), [0, 0, 0.6]);
      s.holes.push({ x: rearX - gb.outX - 4.5 - 6, y: yOut, m: c.print.screw }, { x: rearX - gb.outX - 4.5 + gb.len + 12, y: yOut, m: c.print.screw });
      s.keepouts.push({ x: rearX + 10, y: yOut, w: c.motor.len + gb.len + 20, h: gb.h + 10 });
      ctx.screw(3, gb.h + 12, 1, 'фиксация TT');
    } else {
      addSideDrive(ctx, s, { ax: rearX, az: hc, baseZ: zTop, side: sy, yFace: sy * (W / 2 - 2), tag: sy > 0 ? 'Л' : 'П', forward: 1 });
    }
  }
  ctx.buy('electronics', 'Мотор', motorSpecLine(c), c.motor.kind === 'tt' ? 2 : 0);
  ctx.buy('material', c.tracks.pinD <= 1.8 ? 'Филамент как пальцы траков' : 'Пруток стальной (пальцы траков)', `Ø${tr.pinD}×${tr.width + 2} мм`, linksTotal);
  ctx.buy('hardware', 'Винт-ось катка', `M3×${tr.width + sideT + 6}`, 2 * (n + 1));
  ctx.nut(3, 2 * (n + 1));
  addMixingDriver(ctx, 2, 'Повороты разностью скоростей или реверсом бортов');
  ctx.stats.trackLinks = linksTotal;
  // payload
  addPayload(ctx, s, rearX + (c.motor.kind === 'tt' ? 30 : 40), frontX - 10, zTop, W - 8);
  const plateNode = chassisPlate({ L: Math.min(c.body.length, plateL - 4), W, t, r: 6, pattern: c.body.lightening, holes: s.holes, keepouts: s.keepouts, tol });
  // side lips to bolt the side plates
  const lips = [-1, 1].map((sy) => move(diff(box(plateL * 0.8, 3, 12, 'x'), ...[-1, 1].map((k) => move(rotate(cyl((screwSpec(c.print.screw).clearance + tol) / 2, 20, { center: true }), 90, 0, 0), (k * plateL) / 3, 0, t / 2 + 4 - 4))), 0, sy > 0 ? W / 2 - 3 : -W / 2, 0));
  const hull = diff(union(plateNode, ...lips), ...s.extraCuts.map((cut) => move(cut, 0, 0, -clear)));
  const hid = printPart(ctx, 'hull-plate', 'Днище корпуса', 'chassis', hull, { note: 'Борта крепятся винтами через бортики' });
  ctx.place(hid, T().move(0, 0, clear), [0, 0, -0.6]);
  ctx.screw(c.print.screw, sideT + 8, 4);
  ctx.dim('База (звезда–ленивец)', [rearX, yTrack + tr.width / 2 + 8, hc], [frontX, yTrack + tr.width / 2 + 8, hc]);
  ctx.dim('Клиренс', [0, 0, 0], [0, 0, clear]);
  ctx.stats.gearRatio = c.motor.gearbox?.ratio ?? (c.drive.spur / c.drive.pinion);
}

// ------------------------------------------------------------------ skid-steer

function buildSkid(ctx: Ctx): void {
  const c = ctx.cfg;
  const tol = c.print.tol;
  const g = wheelGeom(c);
  const R = g.R;
  const wb = c.body.wheelbase;
  const ht = c.body.track / 2;
  const t = c.body.thickness;
  const W = c.body.width;
  const wi = ht - g.w / 2;
  const s: Surface = { holes: [], keepouts: [], extraCuts: [] };
  const m = c.motor;
  const tt = m.kind === 'tt' && m.gearbox;
  let clear = c.body.clearance;
  const xs = [wb / 2, -wb / 2];
  const per = c.drive.motorsPerSide;
  if (tt) {
    const gb = m.gearbox!;
    const maxClear = R - gb.w / 2 - 1 - t;
    if (clear > maxClear) {
      ctx.warn('info', `Клиренс уменьшен до ${Math.floor(maxClear)} мм: мотор-редуктор TT стоит на плите соосно колесу`);
      clear = Math.max(3, Math.floor(maxClear));
    }
  } else {
    const b = bearingForShaft(c.drive.axleD);
    const maxClear = R - t - b.D / 2 - 5;
    if (clear > maxClear) {
      ctx.warn('info', `Клиренс уменьшен до ${Math.floor(maxClear)} мм: оси должны быть выше плиты`);
      clear = Math.max(3, Math.floor(maxClear));
    }
  }
  const zTop = clear + t;
  let zone0 = -wb / 2 + 25;
  let zone1 = wb / 2 - 25;
  let innerY = Infinity; // free half-width between side-mounted gear motors
  for (const x of xs) {
    const driven = per === 2 || x < 0;
    for (const sy of [-1, 1] as const) {
      if (driven && tt) {
        const gb = m.gearbox!;
        const out = motorOutput(m);
        // motor along X pointing inward (toward the vehicle centre), output shaft along ±Y into the wheel
        const base = sy > 0 ? T().rot(0, 90, 0).rot(90, 0, 0) : T().rot(0, 90, 0).rot(-90, 0, 0);
        const dirIn = x > 0 ? T().rot(0, 0, 180) : T();
        const b2 = base.then(dirIn);
        const local = b2.point(out.p);
        const yOut = sy * Math.min(W / 2 - gb.h / 2 - 1, wi - gb.h / 2 - 3);
        innerY = Math.min(innerY, Math.abs(yOut) - (gb.h + 8) / 2 - 2);
        const mtf = b2.move(x - local[0], yOut - local[1], R - local[2]);
        const mo = buyPart(ctx, 'motor', m.name, 'drive', motorMock(m), 'motor', motorSpecLine(c));
        ctx.place(mo, mtf, [0, -sy * 0.5, 0.6]);
        const cradleH = Math.max(2, R - gb.w / 2 - zTop);
        const cradle = diff(
          union(box(gb.len + 10, gb.h + 8, cradleH + 6, 'y'), move(box(gb.len + 24, gb.h + 8, 3, 'y'), -7, 0, 0)),
          move(box(gb.len + 1, gb.h + 2 * tol, 20, 'y'), 4.5, 0, cradleH),
          move(rotate(cyl(1.6, 40, { center: true }), 90, 0, 0), gb.len * 0.55, 0, cradleH + 3),
          ...[-6, gb.len + 12].map((hx) => move(cyl((screwSpec(c.print.screw).clearance + tol) / 2, 20, { center: true }), hx, 0, 0)),
        );
        const cid = printPart(ctx, 'tt-cradle', 'Ложемент мотор-редуктора', 'mounts', cradle);
        const dir = x > 0 ? -1 : 1; // gearbox extends toward the centre
        const cx0 = x - gb.outX - 4.5;
        const ctf = dir > 0 ? T().move(cx0, yOut, zTop) : T().rot(0, 0, 180).move(x + gb.outX + 4.5, yOut, zTop);
        ctx.place(cid, ctf, [0, 0, 0.6]);
        for (const hx of [-6, gb.len + 12]) {
          const p = ctf.point([hx, 0, 0]);
          s.holes.push({ x: p[0], y: p[1], m: c.print.screw });
        }
        const reach = gb.len + m.len + 6;
        if (x > 0) zone1 = Math.min(zone1, x - reach + gb.outX);
        else zone0 = Math.max(zone0, x + reach - gb.outX);
        s.keepouts.push({ x: x + (x > 0 ? -1 : 1) * reach / 2, y: yOut, w: reach + 8, h: gb.h + 10 });
      } else if (driven) {
        const z = addSideDrive(ctx, s, { ax: x, az: R, baseZ: zTop, side: sy, yFace: sy * Math.min(W / 2 - 2, wi - 10), tag: `${x > 0 ? 'П' : 'З'}${sy > 0 ? 'Л' : 'П'}`, forward: x > 0 ? -1 : 1 });
        if (x > 0) zone1 = Math.min(zone1, z.x0); else zone0 = Math.max(zone0, z.x1);
        addAxleRod(ctx, `stub-${x > 0 ? 'f' : 'r'}${sy > 0 ? 'l' : 'r'}`, x, R, ht - W / 2 + g.w, c.drive.axleD, sy * (W / 2 + (ht - W / 2 + g.w) / 2 - 8));
      } else {
        // free front wheel on a bearing block stub
        const b = bearingForShaft(c.drive.axleD);
        const bb = bearingBlock(b, { h: R - zTop, tol, screw: c.print.screw });
        const id = printPart(ctx, 'bearing-block', 'Опора подшипника', 'drive', bb.node);
        const by = sy * (W / 2 - (b.B + 3) / 2 - 2);
        ctx.place(id, T().move(x, by, zTop), [0, 0, 0.5]);
        for (const [hx, hy] of bb.holes) s.holes.push({ x: x + hx, y: by + hy, m: c.print.screw });
        ctx.buy('hardware', 'Подшипник', bearingLabel(b), 1);
        addAxleRod(ctx, `stub-f${sy > 0 ? 'l' : 'r'}`, x, R, ht - W / 2 + g.w + 6, c.drive.axleD, sy * (W / 2 + (ht - W / 2 + g.w) / 2 - 6));
      }
    }
  }
  const nMotors = (per === 2 ? 4 : 2);
  if (tt) ctx.buy('electronics', 'Мотор', motorSpecLine(c), nMotors);
  addWheels(ctx, xs, tt ? { dBore: { d: m.shaftD, flat: 3.7 } } : {});
  addMixingDriver(ctx, nMotors, nMotors > 2 ? 'Моторы одного борта параллельно' : 'Повороты разностью скоростей бортов');
  let px0 = zone0 + 4;
  let px1 = zone1 - 4;
  let pW = W - 8;
  if (tt && Number.isFinite(innerY)) {
    // gear motors sit along the sides: the centre strip runs the whole plate
    const pl = packLayout(c.battery);
    if (pl.w + 2 * tol + 4.8 <= 2 * innerY && px1 - px0 < pl.l + 12) {
      px0 = -c.body.length / 2 + 24;
      px1 = c.body.length / 2 - 24;
      pW = 2 * innerY;
    }
  }
  addPayload(ctx, s, px0, px1, zTop, pW);
  const plate = diff(chassisPlate({ L: c.body.length, W, t, r: 8, pattern: c.body.lightening, holes: s.holes, keepouts: s.keepouts, tol }), ...s.extraCuts.map((cut) => move(cut, 0, 0, -clear)));
  const pid = printPart(ctx, 'chassis-plate', 'Плита шасси', 'chassis', plate);
  ctx.place(pid, T().move(0, 0, clear), [0, 0, -0.6]);
  if (c.body.bumpers) addBumpers(ctx, c.body.length / 2, -c.body.length / 2, clear, W, true);
  ctx.dim('Колёсная база', [-wb / 2, ht + g.w / 2 + 8, 0.5], [wb / 2, ht + g.w / 2 + 8, 0.5]);
  ctx.dim('Клиренс', [0, -W / 2 - 4, 0], [0, -W / 2 - 4, clear]);
  ctx.stats.gearRatio = tt ? m.gearbox!.ratio : c.drive.spur / c.drive.pinion;
}

// ------------------------------------------------------------------ entry

export function buildAssembly(cfg: Config): Assembly {
  const ctx = new Ctx(cfg);
  try {
    switch (cfg.type) {
      case 'buggy': buildBuggy(ctx); addWheels(ctx, [cfg.body.wheelbase / 2, -cfg.body.wheelbase / 2]); break;
      case 'truck':
      case 'crawler': buildSolidAxle(ctx); addWheels(ctx, [cfg.body.wheelbase / 2, -cfg.body.wheelbase / 2]); break;
      case 'tank': buildTank(ctx); break;
      case 'skid': buildSkid(ctx); break;
    }
  } catch (e) {
    ctx.warn('error', `Ошибка построения: ${(e as Error).message}`);
  }
  // stats
  const R = cfg.type === 'tank' ? sprocketPitchR(cfg.tracks.sprocketTeeth, cfg.tracks.pitch) + cfg.tracks.linkThickness : cfg.wheels.d / 2;
  const rpm = motorRpm(cfg);
  // typical load takes ~20 % off the no-load rpm
  // gear motors list rpm at the gearbox output; others at the motor shaft
  const wheelRpm = cfg.motor.gearbox ? rpm : rpm / Math.max(ctx.stats.gearRatio, 0.01);
  ctx.stats.topSpeedKmh = Math.round(((0.8 * wheelRpm) * 2 * Math.PI * R * 60) / 1e6 * 10) / 10;
  if (cfg.steering.kind === 'servo') ctx.stats.turnRadius = Math.round(cfg.body.wheelbase / Math.tan((cfg.steering.maxAngle * Math.PI) / 180) + cfg.body.track / 2);
  const W = cfg.type === 'tank' ? cfg.body.track + cfg.tracks.width : cfg.body.track + cfg.wheels.w;
  const L = Math.max(cfg.body.length + (cfg.body.bumpers ? 30 : 0), cfg.body.wheelbase + (cfg.type === 'tank' ? 2 * R : cfg.wheels.d));
  // height needs the meshes: the worker replaces this with the measured box
  ctx.stats.overall = [Math.round(L), Math.round(W), 0];
  ctx.buy('material', `Филамент ${cfg.print.material}`, 'см. объём деталей', 1, 'катушка');
  return { parts: [...ctx.parts.values()], instances: ctx.instances, allow: ctx.allowed, steer: ctx.steer, linkage: ctx.linkage, rolling: ctx.rolling, bom: ctx.bom, warnings: ctx.warnings, dims: ctx.dims, stats: ctx.stats };
}

