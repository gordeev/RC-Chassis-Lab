/**
 * Vehicle assembly: turns a Config into printed parts, purchased mock-ups,
 * instances (placements), BOM, warnings and dimensions.
 * Frame: X forward, Y left, Z up, ground z=0, axles at x = ±wheelbase/2.
 */
import type { S3, V2 } from '../cad/csg';
import { box, cyl, cylY, diff, move, rotate, mirror, union } from '../cad/csg';
import { gearCenterDistance, gearOuterR, gearRootR } from '../cad/profiles';
import { Tf, apply, mul, type Mat4 } from '../cad/transform';
import { getMotor } from '../model/catalog';
import { motorChannels } from '../model/catalog/boards';
import { bearingLabel, lockNutExtra, screwHead, screwSpec } from '../model/catalog/hardware';
import { AUGER_BEAM_T, AUGER_GAP, AUGER_POST_T, augerHull, augerLength, axleBearing, axleMotors, gearSizes, sideShaftMotor, tankSideShaft, trackOf, wheelsOf, wishboned, type Config } from '../model/config';
import { Ctx, HULL_PROUD, stockScrew, stockWithin } from './ctx';
import { rotationAbout, steerPose } from './check';
import type { MotorSpec, ServoSpec, SpringSpec } from '../model/catalog/types';
import type { Assembly, Finish, PartDef } from './types';
import { ARM_DRAG } from './drag';
import { POST_LOW, centreRange, placeByHand, type Area, type Solid } from './place';
import { boxesOf } from '../cad/bounds';
import { linkageFrontX, solveSteer, sweepSteer, type SteerKin } from './linkage';
import { BUMPER_H, SOCKET_SCREW, SOCKET_WALL, SPRING_W, SPRING_WALL, blockLen, bumperSocket, bumperSpring, tongueT, waveCalc, waveLen, waveTravel, type RailTongue, type SpringFoot, type Wave } from '../parts/bumperspring';
import { BUMPER_SKIN, bumper, bumperBack, chassisPlate, crossMember, frameRail, xmFlange, type BumperLugs, type Keepout, type MountHole } from '../parts/chassis';
import { KEY, buttSplit, cutPlan, dovetailSpan, dovetailSplit, maxPieceLen, railSplice, spliceScrews } from '../parts/split';
import {
  batteryHolder, batteryMock, boardMock, boardScrewM, boardStand, collarMock, collarSize, deckPost, deckRoom, electronicsDeck, hornMock, hornSweepHalfW, linearCradle, linearMid, linearMock, linearSliderMock, linearTravel, motorFaceHoles, motorMock, motorMount, motorOutput, nutMock, packBoards, packLayout, postClear, shiftSlots, screwMock, servoCradleSide, servoMock, servoBridge, servoMount, axleServoSeat, earHoles,
  SIDE_MOUNT, TT, TT_FLATS, TT_SCREW, faceScrew, motorHolesAcross, ttHoles, ttTabClear, sideShaftGears, sideShaftMount, sideShaftReach,
} from '../parts/components';
import { grubHub, HOUSING_EAR, axleHousing, axleHousingGeom, housingScrews, bearingBlock, bevelGear, cHubGeom, cHubPlate, cHubPlatePlaces, driveshaft, jointMock, jointRadius, pinionAt, pumpkinSquash, pumpkinTop, rodMock, splitHalves, spurGear, sumpHalfLen, transmissionCase, transmissionLayout, transmissionSump, ujBlock, ujCentreYoke, ujHeadLen, ujMiddle, ujShaftYoke, uJoint, type AxleHousingGeom } from '../parts/drivetrain';
import { HORN_LINK_R, hornLink, alignX, alignZ, DRAG_EYE_R, FRONT_BEAM_W, frontBeam, HORN_EXT_T, HORN_EYE_R, hornExtension, knuckle, knuckleArm, knucklePrint, knuckleRadius, knuckleReach, knuckleStubStart, link, rodEndMock } from '../parts/steering';
import { SHOCK_FOOT, coilMock, leafSpring, linkHanger, printedShockBody, railBracket, shockMock, shockRodMock, springHanger, HANGER_DX } from '../parts/suspension';
import { AXLE_NUT, TENSIONER, beltKnuckleR, beltPath, beltSpec, idlerSlider, roadWheel, sidePlate, splitBelt, springCalc, sprocket, sprocketPitchR, tensionStop, tensionerDepth, trackBelt, trackLink, type BeltSpec, type Circle2 } from '../parts/tracks';
import { SHOCK_NECK, TOWER_T, WISH_IN_Y, WISH_MIN_ARM, WISH_PIN_BASE, WISH_PIN_IN, WISH_PIN_OUT, WISH_RISE, WISH_TAB, alongArm, bumpSteer, shockStroke, wishArm, wishBulkhead, wishGeom, wishHub, wishMirror, wishMoves, wishPinIn, wishPinZ, wishPose, wishTower } from '../parts/wishbone';
import { AUGER_FOOT, AUGER_MOTOR_WALL, auger, augerFaceWall, augerBeam, augerBeamR, augerMinD, augerMinL, augerMirror, augerPost, augerSnout, type AugerDrive } from '../parts/auger';
import { countersink, holeZ, nutTrap, screwTap } from '../parts/common';
import { MICRO_BRACKET_T, MICRO_COVER_SCREW, MICRO_COVER_T, MICRO_FLOOR_T, MICRO_FORK, MICRO_LINK_T, MICRO_TAB_T, MICRO_TAB_Z, MICRO_TIE_W, TAB_OVER_HORN, microBeam, microBracketScrews, microCover, microCoverScrews, microFloor, microLayout, microLinkBracket, microSidePlate, type MicroPlateHole } from '../parts/microaxle';
import { BEAD_RING_T, beadlockRing, collarSeatDepth, hexHub, hubFlat, hubNeed, hubPinned, rim, rimOpen, rimPrint, tire, wheelBearing, wheelGeom, type ShaftBore } from '../parts/wheels';

type V3 = [number, number, number];
const T = () => Tf.of();

interface Surface {
  /** mount holes in vehicle XY (for the plate/tray generator) */
  holes: MountHole[];
  keepouts: Keepout[];
  extraCuts: S3[];
}

// ------------------------------------------------------------------ helpers

/** A length for Russian text: decimal comma. */
const num = (v: number): string => String(Math.round(v * 10) / 10).replace('.', ',');

/** Stroke amplifier for a linear actuator: its pivot post (M2 screw as the pivot) and longest lever. */
const LEVER_POST_R = 2.9;
const LEVER_R2_MAX = 36;
const LEVER_T = 3;
/** Slider pin to lever pivot: the post just clear of the actuator pedestal's body (half width `podHalfW`). */
const leverR1 = (podHalfW: number) => Math.ceil((podHalfW + LEVER_POST_R + 0.8) * 2) / 2;
/** `k` (a direct slider on the rod centre) with a lever: pivot `r2` behind the rod, the slider pin `r1` ahead of it. */
function leverKin(k: SteerKin, r1: number, r2: number): SteerKin {
  const tx = k.kL[0] + k.aL[0];
  const half = k.kL[1] + k.aL[1];
  return { ...k, slider: { inst: [], x: tx - r2 + r1, y0: 0, at: half, lever: { inst: [], pivot: [tx - r2, 0], r2 } } };
}

/** radius of the printed spacer that lifts the tie rod over the beam bar on each knuckle arm tip */
const LINK_SPACER_R = 3.6;

function printPart(ctx: Ctx, id: string, name: string, group: PartDef['group'], node: S3, opts: { finish?: Finish; note?: string; material?: PartDef['material'] } = {}): string {
  return ctx.part({ id, name, role: 'print', group, node, finish: opts.finish ?? 'plastic', ...(opts.material ? { material: opts.material } : {}), ...(opts.note ? { note: opts.note } : {}) });
}

/**
 * A flat printed part (long along X, centred, z ∈ [0, t]) that may be longer than the bed:
 * cut into pieces joined by glued dovetail keys, clear of the holes at `holesX` and of the
 * `avoid` x-intervals (cut-outs). Returns the piece ids; the caller places each one with
 * the transform it would give the whole part.
 */
function printFlat(ctx: Ctx, id: string, name: string, group: PartDef['group'], node: S3, o: { L: number; W: number; t: number; holesX: number[]; avoid?: [number, number][]; span?: number }, opts: { finish?: Finish; note?: string } = {}): string[] {
  const c = ctx.cfg;
  const [a, b] = dovetailSpan(o.W, 4 + screwSpec(c.print.screw).headD / 2);
  const avoid: [number, number][] = [...o.holesX.map((x): [number, number] => [x - b, x - a]), ...(o.avoid ?? [])];
  const cuts = cutPlan(o.L, maxPieceLen(Math.max(o.W, o.span ?? 0), c.print.bedX, c.print.bedY) - KEY.depth, avoid);
  if (!cuts.length) return [printPart(ctx, id, name, group, node, opts)];
  const n = cuts.length + 1;
  const note = `${opts.note ? `${opts.note}. ` : ''}Длиннее стола: ${n} части на ласточкиных хвостах, склеить (эпоксидка или суперклей)`;
  return dovetailSplit(node, cuts, { w: o.W, zLo: 0, zHi: o.t, fit: Math.max(0.1, c.print.tol * 0.75), span: o.span })
    .map((piece, i) => printPart(ctx, `${id}-${i + 1}`, `${name}, часть ${i + 1} из ${n}`, group, piece, { ...opts, note }));
}

function buyPart(ctx: Ctx, id: string, name: string, group: PartDef['group'], node: S3, finish: Finish, spec?: string): string {
  return ctx.part({ id, name, role: 'buy', group, node, finish, ...(spec ? { spec } : {}) });
}

function wheelTf(x: number, side: 1 | -1, halfTrack: number, w: number, R: number): Tf {
  return side > 0 ? T().rot(-90, 0, 0).move(x, halfTrack - w / 2, R) : T().rot(90, 0, 0).move(x, -(halfTrack - w / 2), R);
}

/**
 * Wheel set (rim + tyre + hub + shaft collar) at x on both sides; axles are separate.
 * `dBore`: gearmotor shaft straight into a solid hub. `free`: idler wheels spinning on
 * their own bearings on a dead axle, whatever hub the driven wheels use.
 */
/**
 * The front or rear wheel set as built: the rear size if it differs; a driven wheel is locked to its axle,
 * so with bearing hubs chosen it takes a hex hub (a wheel on a bearing would spin on the driven axle).
 */
function builtWheels(c: Config, rear: boolean, driven: boolean): Config {
  const w = wheelsOf(c, rear);
  if (!driven || w.wheels.hub !== 'bearing') return w;
  const hex12: Config = { ...w, wheels: { ...w.wheels, hub: 'hex12' } };
  return hubNeed(hex12) <= wheelGeom(hex12).Rr - 4 && rimOpen(hex12) ? hex12 : { ...w, wheels: { ...w.wheels, hub: 'hex7' } };
}

function addWheels(ctx: Ctx, xs: number[], opts: { dBore?: ShaftBore; free?: boolean; boss?: number; driven?: { front: boolean; rear: boolean } } = {}): void {
  // rear wheels may differ in size (wheels.dRear / wRear) or hub (driven vs free): one part set each
  const front = xs.filter((x) => x >= 0);
  const rear = xs.filter((x) => x < 0);
  const lock = !opts.dBore && !opts.free;
  const fc = builtWheels(ctx.cfg, false, lock && !!opts.driven?.front);
  const rc = builtWheels(ctx.cfg, true, lock && !!opts.driven?.rear);
  if ((front.length && fc.wheels.hub !== ctx.cfg.wheels.hub) || (rear.length && rc.wheels.hub !== ctx.cfg.wheels.hub)) {
    ctx.warn('info', `Ведущие колёса сидят на оси жёстко (хаб-шестигранник ${fc.wheels.hub === 'hex7' || rc.wheels.hub === 'hex7' ? 7 : 12} мм${hubPinned(ctx.cfg) ? ', штифт через ось' : ', на лыске оси'}): на подшипнике колесо крутилось бы вокруг ведущей оси. Подшипники — только в свободных колёсах`, 'wheels.hub');
  }
  const same = (a: Config, b: Config) => JSON.stringify(a.wheels) === JSON.stringify(b.wheels);
  if (!rear.length) return addWheelSet(ctx, fc, front, opts, '');
  if (!front.length) return addWheelSet(ctx, rc, rear, opts, same(rc, ctx.cfg) ? '' : '-r');
  if (same(fc, rc)) return addWheelSet(ctx, fc, xs, opts, '');
  addWheelSet(ctx, fc, front, opts, '');
  addWheelSet(ctx, rc, rear, opts, '-r');
}

/** Wheel-frame z of the shaft collar's inner face: in a recess in a hex hub's show face, else past the face. */
function collarZ(c: Config): number {
  const g = wheelGeom(c);
  const hexed = c.wheels.hub === 'hex12' || c.wheels.hub === 'hex7';
  return hexed ? g.w - collarSeatDepth(c) : g.w + (c.wheels.rim === 'beadlock' ? 2.2 : 0) + 0.5;
}

/** How far past the wheel's outer face its axle runs: through the collar, 0.5 mm short of the collar's face. */
function axleReach(c: Config): number {
  return collarZ(c) + collarSize(c.drive.axleD).w - 0.5 - wheelGeom(c).w;
}

function addWheelSet(ctx: Ctx, base: Config, xs: number[], opts: { dBore?: ShaftBore; free?: boolean; boss?: number }, sfx: string): void {
  const c: Config = opts.free ? { ...base, wheels: { ...base.wheels, hub: 'bearing' } } : base;
  const g = wheelGeom(c);
  const freeRim = opts.free && base.wheels.hub !== 'bearing';
  const sideTag = sfx ? ' (задний)' : '';
  const boss = opts.dBore && opts.boss && opts.boss > 0.2 ? Math.round(opts.boss * 10) / 10 : 0;
  // rimPrint flips about the show face: a boss below the inner face becomes the top of the print
  const rp = rimPrint(rim(c, { dBore: opts.dBore, boss }), c);
  const rimId = printPart(ctx, (freeRim ? 'rim-free' : opts.dBore ? `rim-d${boss ? `-b${Math.round(boss)}` : ''}` : 'rim') + sfx, (freeRim ? 'Диск свободного колеса (на подшипниках)' : 'Диск колеса') + sideTag, 'wheels', rp.node, {
    finish: 'accent',
    note: `Печать лицевой стороной на стол: спицы на столе, ступица и обод растут вверх; 3–4 периметра${boss ? `. Бобышка ступицы ${boss.toFixed(0)} мм тянется к валу мотора` : ''}`,
  });
  const tyre = tire(c);
  const tyreId = c.make.tires === 'print'
    ? printPart(ctx, 'tyre' + sfx, 'Шина (TPU)' + sideTag, 'wheels', tyre, { finish: 'tpu', material: 'TPU', note: 'TPU 95A, лёжа на внутренней стороне; поддержки не нужны (все выступы под 45°). 2 периметра, gyroid 15–20 %. Растянуть и надеть на диск: середина садится между бортиками; чтобы не проворачивалась — капля клея' })
    : buyPart(ctx, 'tyre' + sfx, 'Шина' + sideTag, 'wheels', tyre, 'rubber', `Ø${c.wheels.d}×${c.wheels.w} мм`);
  if (c.make.tires === 'buy') ctx.buy('drivetrain', 'Шины', `Ø${c.wheels.d}×${c.wheels.w} мм, посадка Ø${Math.round(2 * g.Rr)} мм`, xs.length * 2);
  if (opts.dBore) ctx.allow(rimId, 'motor'); // the shaft sits in the D bore
  const hexed = !opts.dBore && (c.wheels.hub === 'hex12' || c.wheels.hub === 'hex7');
  const hub = hexed ? printPart(ctx, 'hex-hub' + sfx, `Хаб-шестигранник ${c.wheels.hub === 'hex12' ? 12 : 7} мм`, 'wheels', hexHub(c), { finish: 'accent', note: hubPinned(c) ? 'Штифт Ø1.8 через ось' : `D-отверстие: сточите на оси лыску до ${hubFlat(c).toFixed(1)} мм по длине хаба` }) : null;
  if (!opts.dBore && hubNeed(c) > g.Rr - 4 + 0.01) ctx.warn('error', `Ступица (${c.wheels.hub === 'bearing' ? 'подшипник ' + bearingLabel(wheelBearing(c)) : 'шестигранник'}) не помещается в диск Ø${Math.round(2 * g.Rr)} — увеличьте колесо или долю диска`, 'wheels.rimRatio');
  else if (!opts.dBore && !rimOpen(c)) ctx.warn('info', `Диск Ø${Math.round(2 * g.Rr)} глухой: между ступицей и ободом нет места для ${c.wheels.rim === 'spoke5' || c.wheels.rim === 'beadlock' ? 'спиц' : 'отверстий'}${c.wheels.hub === 'hex12' ? '. Со ступицей «Шестигр. 7» поместятся' : ''}`, 'wheels.hub', 'wheels.rimRatio', 'wheels.d');
  const bead = c.wheels.rim === 'beadlock' ? beadlockRing(c) : null;
  const beadId = bead ? printPart(ctx, 'beadlock-ring' + sfx, 'Кольцо бедлока' + sideTag, 'wheels', bead.node, { finish: 'dark', note: `Прижимает борт шины к диску, ${bead.at.length} винтов M2` }) : null;
  // the axle is a plain rod: every wheel is clamped on it with a set-screw shaft collar
  const d = c.drive.axleD;
  const collarId = opts.dBore ? null : buyPart(ctx, `collar-${d}`, `Стопорное кольцо Ø${d}`, 'wheels', collarMock(d), 'steel', `Ø${d} мм, наружн. Ø${collarSize(d).od} мм`);
  // hex hubs take the collar in a recess in the show face; bearing hubs get it past the face
  const zc = collarZ(c);
  // the hex sits in the rim pocket
  if (hub) ctx.allow(hub, rimId);
  let nCollar = 0;
  for (const x of xs) {
    for (const side of [1, -1] as const) {
      const tf = wheelTf(x, side, trackOf(c, x < 0) / 2, g.w, g.R);
      const idx = [ctx.place(rimId, rp.toWheel.then(tf), [0, side * 1.6, 0]), ctx.place(tyreId, tf, [0, side * 1.9, 0])];
      if (hub) idx.push(ctx.place(hub, T().move(0, 0, g.hubInnerZ - 2).then(tf), [0, side * 1.2, 0]));
      if (bead && beadId) {
        idx.push(ctx.place(beadId, T().move(0, 0, g.w).then(tf), [0, side * 2.2, 0]));
        for (const [bx, by] of bead.at) ctx.bolt(tf.point([bx, by, g.w - bead.depth]), tf.point([bx, by, g.w + BEAD_RING_T]), 2, 'кольцо бедлока');
      }
      // into the end of the motor's shaft, on a washer: its head would drop into the shaft's bore
      if (opts.dBore) ctx.bolt(tf.point([0, 0, g.w - 2 + 0.3 - 8]), tf.point([0, 0, g.w - 2 + 0.3]), 2, 'диск к валу мотора', { len: 8, washer: 5, into: ['motor'], note: 'саморез в торец вала мотора' });
      if (collarId) {
        idx.push(ctx.place(collarId, T().move(0, 0, zc).then(tf), [0, side * 2.4, 0]));
        nCollar++;
      }
      ctx.steer.find((sg) => Math.abs(sg.wheelAt.x - x) < 0.01 && sg.wheelAt.side === side)?.members.push(...idx);
    }
  }
  if (c.wheels.hub === 'bearing' && !opts.dBore) {
    ctx.buy('hardware', 'Подшипник', bearingLabel(wheelBearing(c)), xs.length * 4, undefined, 'в ступицы колёс');
  }
  // the flat a thin axle gets by hand under the hub's D bore is not drawn on the rod
  if (hub && !hubPinned(c)) ctx.allow(hub, 'axle-rear', 'axle-front', 'stub-axle', 'axle-stub-front');
  if (hub && hubPinned(c)) ctx.buy('hardware', 'Штифт стальной', `Ø1.8×${c.wheels.hub === 'hex12' ? 14 : 9}`, xs.length * 2);
  if (collarId) {
    const cs = collarSize(d);
    ctx.buy('hardware', 'Стопорное кольцо с винтом', `Ø${d}, наружн. Ø${cs.od}×${cs.w}`, nCollar);
    if (c.wheels.hub === 'bearing') ctx.buy('hardware', 'Шайба', `M${d}`, nCollar);
  }
  if (opts.dBore) ctx.buy('hardware', 'Шайба M2 (DIN 125)', '2,2×5×0,3', xs.length * 2, undefined, 'под головки винтов в торцах валов моторов');
}

/** Battery holder + electronics deck in region x ∈ [x0, x1] on a surface at height z. */
/**
 * Battery holder + electronics deck between x0 and x1 (`anchor` 'end': packed against x1 instead of
 * centred in the span, e.g. the tank's free front end).
 */
/** Shortest free span (between neighbours, as `addPayload` takes it) the battery holder needs. */
function batterySpanNeed(c: Config, maxW: number): number {
  const pl = packLayout(c.battery);
  const L = pl.l + 2 * c.print.tol + 4.8;
  const W = pl.w + 2 * c.print.tol + 4.8;
  return Math.min(L - 8, L <= maxW ? W : Infinity);
}

/**
 * Where the battery and the electronics may be put by hand: by default the automatic layout's own room; `x0` … `y1`
 * open more of the plate, `rim`: strips along its sides to keep free if they can be, `feet`: no screws there.
 * On a ladder frame, `rail`: the flanges under the plate reach in to |y| = `y0`; posts that would stand over them stand on
 * the flanges' bolt line `at` instead, on one long screw each from the deck to a nut under the flange (`thick`: down to
 * there from the plate's top): `hole` drills the rail, `clear` tells where nothing is in the way there.
 * `shaft`: half the width along y = 0 that the battery holder's screws keep off (a driveshaft turns right under them).
 */
interface HandSite extends Partial<Area> { rim?: number; feet?: Area[]; rail?: { y0: number; at: number; thick: number; hole: (x: number) => void; clear: (x: number) => boolean }; shaft?: number }

/** What stands in the vehicle so far, as boxes: the steering in poses to both locks, the suspension through its travel. */
function solidsOf(ctx: Ctx): Solid[] {
  const { steering, body } = ctx.cfg;
  const poses: Map<number, Mat4>[] = ctx.poses.map((p) => new Map(p.moves));
  if (ctx.steer.length) for (const k of [-1, -0.5, 0.5, 1]) poses.push(steerPose(ctx, k * steering.maxAngle, { wheelbase: body.wheelbase, ackermann: steering.ackermann }));
  return ctx.instances.flatMap((inst, k) => {
    const node = ctx.parts.get(inst.part)!.node;
    const moves = poses.map((p) => p.get(k)).filter((m) => m !== undefined);
    return [inst.m, ...moves.map((m) => mul(m, inst.m))].flatMap((m) => boxesOf(node, m)).map(({ lo, hi }) => ({ x0: lo[0], x1: hi[0], y0: lo[1], y1: hi[1], z0: lo[2], z1: hi[2] }));
  });
}

/** Battery and electronics. False: one of them found no room and is not built (an error says so). */
function addPayload(ctx: Ctx, s: Surface, x0: number, x1: number, z: number, maxW: number, anchor: 'centre' | 'end' = 'centre', over?: { x0: number; x1: number; top: number }, walls = false, byHand: HandSite = {}): boolean {
  const c = ctx.cfg;
  const b = c.battery;
  const offY = byHand.shaft ? byHand.shaft + screwSpec(c.print.screw).nutAF / Math.sqrt(3) + 0.5 : 0;
  const bh = batteryHolder(b, { tol: c.print.tol, screw: c.print.screw, offY });
  const pl = packLayout(b);
  const holderL = pl.l + 2 * c.print.tol + 4.8;
  const holderW = pl.w + 2 * c.print.tol + 4.8;
  const span = x1 - x0;
  const postHead = Math.max(screwSpec(c.print.screw).headD, screwHead(c.print.screw, c.print.screwHead).d) / 2 + 0.6;
  const overRail = (w: number) => !!byHand.rail && w / 2 + postHead > byHand.rail.y0;
  // lengthwise if it fits, else across the chassis if that fits
  const across = (holderL > span && holderW <= span && holderL <= maxW) !== (b.rot === 90);
  const lx = across ? holderW : holderL;
  const ly = across ? holderL : holderW;
  // the deck over the battery or beside it; if the boards' usual layout (long side along X) does not fit,
  // the same boards turned across
  const plan = (boards: Config['boards']) => {
    const packed = packBoards(boards, Math.max(30, maxW - 8), 4, c.print.screw);
    const deck = { ...packed, ...deckRoom(packed.slots, packed.l, packed.w, c.print.screw, maxW - 8) };
    const deckL = Math.max(deck.l + 8, 40);
    const deckW = Math.max(deck.w + 8, 30);
    // super-compact (body.compact, `over` = the drive stage behind x0): the deck rides on four corner columns
    // of the battery holder, its bottom 3 mm over the pack; only when it is longer than the room up to the
    // stage does it reach over the motor/gears toward over.x0 (cantilever) and rise over them; nothing else
    // stands on the plate, so only the battery needs the span
    // `overDrive` false: the same columns as a fallback, the deck kept within the span (just over the pack)
    const onTowers = (overDrive: boolean): { towersH: number; dx: number; dl: number; dw: number; overGears: boolean } | null => {
      const dlC = Math.max(packed.l, lx + 2);
      const dwC = Math.max(packed.w, ly + 2);
      const bxC = (x0 + x1) / 2;
      const half = overDrive ? (dlC + 8) / 2 : Math.max(dlC + 8, 40) / 2;
      // a low deck may come to 1 mm of the stage's footprint (over.x1 keeps 3 mm round it)
      const lowRear = over ? Math.min(x0 - 2, over.x1 - 2) : x0 - 2;
      // over the pack, slid forward (still over the holder's rear columns) to keep off the stage if it can
      let dxC = Math.min(bxC, x1 + 2 - half);
      if (dxC - half < lowRear) dxC = Math.min(x1 + 2 - half, lowRear + half, bxC - lx / 2 - 4.5 + half);
      const rear = overDrive && over ? over.x0 - 2 : lowRear;
      const fits = lx + 9 <= span + 8 && dxC - half >= rear && dwC + 8 <= maxW + (walls ? 0.5 : 10) && dxC + half >= bxC + lx / 2 + 4.5 && dxC - half <= bxC - lx / 2 - 4.5;
      if (!fits) return null;
      const overGears = !!over && dxC - half < lowRear - 0.01;
      const towersH = Math.ceil(Math.max(pl.h + bh.floor + 3, overGears ? over.top + 3 - z : 0));
      return { towersH, dx: dxC, dl: dlC, dw: dwC, overGears };
    };
    let comp: { towersH: number; dx: number; dl: number; dw: number; overGears: boolean } | null = null;
    let towersFallback = false;
    if (c.body.compact && over && c.boards.length) comp = onTowers(true);
    const sideBySide = !comp && lx + deckL + 8 <= span;
    // stacked over the battery: the deck overhangs the holder so the posts stand clear of it
    let { l: dl, w: dw } = sideBySide ? deck : packed;
    if (!sideBySide) {
      // straddle the holder along whichever side adds less deck: depends on the battery and boards only,
      // so the deck does not jump when the wheelbase changes
      // (unless a lengthwise deck would overhang the span onto the neighbours: then across, if it fits)
      const growL = (Math.max(dl, lx + 12) - dl) * dw;
      const growW = (Math.max(dw, ly + 12) - dw) * dl;
      const overflows = Math.max(dl, lx + 12) + 8 > span && Math.max(dl + 8, 40) <= span;
      if (maxW < ly + 20 || (growL <= growW && !overflows)) dl = Math.max(dl, lx + 12);
      else dw = Math.max(dw, ly + 12);
      // a deck that long would stand its posts on the neighbours: carry it on the holder's corner columns
      // instead (no posts around the holder, so only as long as the holder)
      if (!comp && c.boards.length && Math.max(dl + 8, 40) > span + 8) {
        comp = onTowers(false);
        towersFallback = !!comp;
      }
    }
    if (comp) {
      dl = comp.dl;
      dw = comp.dw;
    } else if (!sideBySide) ({ l: dl, w: dw } = deckRoom(packed.slots, dl, dw, c.print.screw, maxW - 8));
    // posts over the rails' flanges stand on their bolt line
    const onRail = !comp && overRail(Math.max(dw + 8, 30) - 8);
    if (onRail) dw = 2 * byHand.rail!.at;
    const pL = Math.max(dl + 8, 40);
    const pW = Math.max(dw + 8, 30);
    return { deck, deckL, deckW: onRail && sideBySide ? pW : deckW, onRail, comp, towersFallback, sideBySide, dl, dw, pL, pW, fits: !c.boards.length || !!comp || sideBySide || pL <= span + 8 };
  };
  let P = plan(c.boards);
  if (!P.fits) {
    const turned = plan(c.boards.map((bd) => ({ ...bd, rot: bd.rot === 90 ? 0 : 90 })));
    if (turned.fits) {
      P = turned;
      ctx.warn('info', `Платы на площадке электроники повёрнуты на 90°: так площадка встаёт ${P.sideBySide ? 'рядом с аккумулятором' : 'над аккумулятором'}`);
    } else if (turned.pL < P.pL) P = turned; // the error then names the shorter of the two
  }
  const { deck, deckL, deckW, onRail, comp, towersFallback, sideBySide, dl, dw, pW } = P;
  let { pL } = P;
  // a deck that does not fit is reported below and not built: the battery keeps to its own room
  const stackL = !sideBySide && c.boards.length && P.fits ? pL : 0;
  // longer than the span (the few mm it may be): over both ends alike, not all of it on the neighbour behind
  const spill = Math.max(0, Math.min(8, Math.max(lx, stackL) - span)) / 2;
  const bx = comp ? (x0 + x1) / 2 : anchor === 'end'
    ? sideBySide ? x1 - lx / 2 : x1 - Math.max(lx, stackL) / 2 + spill
    : sideBySide ? x0 + lx / 2 : (x0 + x1) / 2;
  // set by hand: the nearest room round what stands on the plate already
  const half = Math.max(maxW / 2 - (byHand.rim ?? 0), Math.min(maxW, Math.max(ly, c.boards.length ? deck.w + 8 : 0)) / 2);
  const area: Area = { x0: byHand.x0 ?? x0 - 4, x1: byHand.x1 ?? x1 + 4, y0: byHand.y0 ?? -half, y1: byHand.y1 ?? half };
  const by0 = c.place.battery;
  const dk0 = c.place.deck;
  const packH = pl.h + bh.floor;
  const base = { l: Math.max(deck.l + 8, 40), w: Math.max(deck.w + 8, 30) };
  const screwsAt: [number, number][] = bh.baseHoles.map(([hx, hy]) => (across ? [-hy, hx] : [hx, hy]));
  const areaOf = (k: { x: number; y: number; w: number; h: number }): Area => ({ x0: k.x - k.w / 2, x1: k.x + k.w / 2, y0: k.y - k.h / 2, y1: k.y + k.h / 2 });
  const spots = (hs: MountHole[]) => hs.map((h) => areaOf({ x: h.x, y: h.y, w: 8, h: 8 }));
  const hand = by0.on || (dk0.on && c.boards.length > 0)
    ? placeByHand(
      { area, z, solids: solidsOf(ctx), feet: [...s.keepouts.map(areaOf), ...spots(s.holes), ...(byHand.feet ?? [])], heads: spots(s.holes.filter((h) => !h.up && !h.csk)) },
      { battery: { l: lx, w: ly, h: packH, screws: screwsAt, want: by0.on ? [by0.x, by0.y] : null, auto: [bx, 0] }, deck: c.boards.length ? { ...base, want: dk0.on ? [dk0.x, dk0.y] : null } : null, maxL: Math.max(c.print.bedX, c.print.bedY) - 6 },
    )
    : null;
  if ((by0.on || (dk0.on && c.boards.length > 0)) && !hand) ctx.warn('warn', 'Закреплённые вручную места аккумулятора и электроники не подходят: свободной плиты под них нет. Раскладка автоматическая', by0.on ? 'place.battery.on' : 'place.deck.on');
  const batteryPaths = ['battery', b.kind === 'cyl' ? 'battery.series' : 'battery.l'];
  // ly / lx: x0/x1 already keep a few mm from the neighbours, allow that much overhang
  const noRoom = ly > maxW + 0.5
    ? `Аккумулятор (${Math.round(ly)} мм) шире посадочного места (${Math.round(maxW)} мм) — расширьте шасси или возьмите другой аккумулятор`
    : lx > span + 8
      ? `Аккумулятор (${Math.round(Math.min(holderL, holderW))}×${Math.round(Math.max(holderL, holderW))} мм) не помещается между узлами (${Math.round(span)} мм свободно) — увеличьте базу/длину или возьмите другой аккумулятор`
      : null;
  if (noRoom && !hand) {
    // one error that names the settings, instead of a holder and a deck pushed into the neighbours
    ctx.warn('error', b.rot === 90 || b.up ? `${noRoom} (или верните его положение: он повёрнут)` : noRoom, ...(ly > maxW + 0.5 ? ['body.width', 'body.track'] : ['body.wheelbase', 'body.length']), ...batteryPaths);
    ctx.buy('electronics', 'Аккумулятор', b.name, 1);
    return false;
  }
  const towers = hand ? null : comp;
  const holderNode = towers ? batteryHolder(b, { tol: c.print.tol, screw: c.print.screw, offY, towers: towers.towersH }).node : bh.node;
  const hid = printPart(ctx, 'battery-holder', b.kind === 'flat' ? 'Ложемент аккумулятора' : `Держатель ${b.series * b.parallel}× ${b.name}`, 'mounts', holderNode, { note: towers ? 'Крепление стяжкой-липучкой через прорези; угловые колонны несут площадку электроники' : 'Крепление стяжкой-липучкой через прорези' });
  const turn = across ? 90 : 0;
  const [hbx, hby] = hand ? hand.battery : [bx, 0];
  const block: number[] = [ctx.place(hid, T().rot(0, 0, turn).move(hbx, hby, z), [0, 0, 1])];
  for (const [hx, hy] of screwsAt) s.holes.push({ x: hbx + hx, y: hby + hy, m: c.print.screw, seat: bh.floor, csk: true, note: 'держатель аккумулятора: головки заподлицо с полом' });
  s.keepouts.push({ x: hbx, y: hby, w: lx, h: ly });
  const bm = buyPart(ctx, 'battery', b.kind === 'flat' ? b.name : `${b.series}S${b.parallel}P ${b.name}`, 'electronics', batteryMock(b), 'battery');
  block.push(ctx.place(bm, T().rot(0, 0, turn).move(hbx, hby, z + bh.floor + (b.kind === 'cyl' ? 0.2 : 0)), [0, 0, 1.6]));
  ctx.block('battery', block, [hbx, hby], centreRange(area, lx, ly), by0.on);
  const volts = b.kind === 'cyl' ? b.series * b.voltage : b.voltage;
  const cap = b.kind === 'cyl' ? b.parallel * b.capacity : b.capacity;
  ctx.buy('electronics', 'Аккумулятор', b.kind === 'cyl' ? `${b.series}S${b.parallel}P ${b.name} (${volts.toFixed(1)} В, ${cap} мА·ч)` : `${b.name} (${volts.toFixed(1)} В)`, b.kind === 'cyl' ? b.series * b.parallel : 1, b.kind === 'cyl' ? 'шт. ячеек' : undefined);
  if (b.kind === 'cyl') ctx.buy('electronics', 'Контакты/пружины для ячеек', b.name, 2 * b.parallel);
  ctx.buy('material', 'Ремешок-липучка', '10×200 мм', 1);

  if (c.boards.length === 0) return true;
  // a stacked deck longer than the free span would stand its posts on the neighbours (motor mounts, cradles)
  if (!hand && !towers && !sideBySide && pL > span + 8) {
    ctx.warn('error', `Площадка электроники (${Math.round(pL)} мм с платами ${c.boards.map((x) => x.name).join(', ')}) длиннее свободного места над аккумулятором (${Math.round(span)} мм) — увеличьте базу/длину, уберите или замените плату`, 'body.wheelbase', 'body.length', 'boards');
    for (const bd of c.boards) ctx.buy('electronics', bd.name, `${bd.l}×${bd.w}×${bd.h} мм`, 1);
    return false;
  }
  // the holder's corner columns (vehicle frame, the holder may lie across) under the deck holes
  const towersV: [number, number][] = towers ? [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => [bx + sx * (lx / 2 + 1), sy * (ly / 2 + 1)]) : [];
  const dxAuto = !sideBySide ? bx : anchor === 'end' ? bx - lx / 2 - 8 - deckL / 2 : x0 + lx + 8 + deckL / 2;
  // posts on the rails keep off the screws and cross members there: in from the deck's corners as far as that takes,
  // or out, the deck so much longer
  const onRailX = (sx: number, l: number): number | undefined => {
    const x = sx * (l / 2 - 4);
    return steps(20, 0, 0.5).reverse().map((k) => x - sx * k)
      .find((q) => byHand.rail!.clear(dxAuto + q) && [1, -1].every((sy) => postClear(deck.slots, c.print.screw, q, sy * (pW / 2 - 4))));
  };
  let [px0, px1] = [-pL / 2 + 4, pL / 2 - 4];
  if (onRail && !hand && !towers) {
    const grown = steps(Math.min(sideBySide ? 6 : 16, Math.max(0, span + 8 - pL)), 0, 0.5).reverse().find((g) => [-1, 1].every((sx) => onRailX(sx, pL + g) !== undefined)) ?? 0;
    pL += grown;
    [px0, px1] = [onRailX(-1, pL) ?? px0, onRailX(1, pL) ?? px1];
  }
  const posts: [number, number][] = towers
    ? towersV.map(([x, y]) => [x - towers.dx, y])
    : [[px0, -pW / 2 + 4], [px1, -pW / 2 + 4], [px1, pW / 2 - 4], [px0, pW / 2 - 4]];
  const spot = hand?.deck ?? null;
  // (the boards stay where they were put: a plate grown to one side for its posts is not centred under them)
  const mid: [number, number] = spot ? [(spot.plate.x0 + spot.plate.x1) / 2, (spot.plate.y0 + spot.plate.y1) / 2] : [0, 0];
  const slots = spot ? shiftSlots(deck.slots, spot.x - mid[0], spot.y - mid[1]) : deck.slots;
  const deckPosts: [number, number][] = spot ? spot.posts.map(([x, y]) => [x - mid[0], y - mid[1]]) : posts;
  const deckNode = electronicsDeck(slots, { l: spot ? spot.plate.x1 - spot.plate.x0 - 8 : Math.max(dl, pL - 8), w: spot ? spot.plate.y1 - spot.plate.y0 - 8 : dw, tol: c.print.tol, screw: c.print.screw, posts: deckPosts });
  const did = printPart(ctx, 'electronics-deck', 'Площадка электроники', 'electronics', deckNode, { note: 'Платы на стойках/клипсах, кабели через прорези' });
  let dx: number;
  let dz: number;
  let postH: number;
  const dy = mid[1];
  if (spot) {
    dx = mid[0];
    postH = spot.postH;
  } else if (towers) {
    dx = towers.dx;
    postH = towers.towersH;
    const cant = towers.overGears && over ? Math.max(0, over.x1 - 3 - (dx - pL / 2)) : 0; // over the drive stage
    // room the wheelbase may still give up: the deck then reaches over the motor; the span needs only the holder
    // and the deck's front rim past its front columns (to x1 + 2)
    const spare = Math.floor(span - lx - 5.5);
    ctx.warn('info', towersFallback
      ? `Площадка электроники на колоннах держателя аккумулятора, ${postH} мм над плитой: на стойках вокруг держателя она не помещается между узлами (${Math.round(span)} мм). Аккумулятор меняется после снятия площадки (4 винта)`
      : `Суперкомпакт: площадка электроники на колоннах держателя аккумулятора, ${postH} мм над плитой${cant > 1 ? `, ${Math.round(cant)} мм консолью над мотором` : spare >= 3 ? ` — базу можно уменьшить ещё на ≈${spare} мм (площадка тогда уйдёт консолью над мотором)` : ''}. Аккумулятор меняется после снятия площадки (4 винта)`, ...(cant <= 1 && spare >= 3 ? ['body.wheelbase'] : []));
  } else if (sideBySide) {
    dx = dxAuto;
    postH = 6;
  } else {
    dx = bx;
    postH = Math.ceil(pl.h + bh.floor + 4);
  }
  dz = z + postH;
  const onIt: number[] = [ctx.place(did, T().move(dx, dy, dz), [0, 0, 2.4])];
  const deckT = 2.4;
  if (towers) for (const [px, py] of deckPosts) ctx.bolt([dx + px, dy + py, dz - 8], [dx + px, dy + py, dz + deckT], c.print.screw, 'площадка электроники к колоннам держателя', { csk: true });
  else {
    const rail = !spot && onRail ? byHand.rail! : null;
    const pid = rail
      ? printPart(ctx, `deck-post-${postH}`, `Стойка ${postH} мм (сквозная)`, 'electronics', deckPost(postH, c.print.screw, { tol: c.print.tol }), { note: 'Длинный винт сверху насквозь, гайка под полкой лонжерона' })
      : printPart(ctx, `deck-post-${postH}`, `Стойка ${postH} мм`, 'electronics', deckPost(postH, c.print.screw), { note: 'Саморез/винт с двух сторон' });
    for (const [px, py] of deckPosts) {
      const [x, y] = [dx + px, dy + py];
      onIt.push(ctx.place(pid, T().move(x, y, z), [0, 0, 1.2]));
      if (rail) {
        if (py > 0) rail.hole(x);
        s.holes.push({ x, y, m: c.print.screw, elsewhere: true });
        ctx.bolt([x, y, z - rail.thick], [x, y, dz + deckT], c.print.screw, 'площадка электроники к лонжеронам', { csk: true, nut: 'lock', rest: true, note: 'площадка электроники сквозь стойки к лонжеронам' });
        continue;
      }
      // a screw from each end of the post: in a short one they share its height
      const reach = Math.min(6, postH / 2 - 0.3);
      s.holes.push({ x, y, m: c.print.screw, up: true, seat: reach, note: 'стойки площадки электроники снизу через плиту' });
      ctx.bolt([x, y, dz - reach], [x, y, dz + deckT], c.print.screw, 'площадка электроники к стойкам', { csk: true });
    }
  }
  if (spot ? postH === POST_LOW : sideBySide) s.keepouts.push(spot ? { x: dx, y: dy, w: spot.plate.x1 - spot.plate.x0, h: spot.plate.y1 - spot.plate.y0 } : { x: dx, y: 0, w: deckL, h: deckW });
  if (c.battery.kind === 'flat' && c.battery.id !== 'custom') ctx.warn('info', `${c.battery.name}: у каждого производителя свои размеры, здесь ${c.battery.l}×${c.battery.w}×${c.battery.h} мм. Промерьте свой до печати держателя`, 'battery');
  const guess = c.boards.filter((bd) => bd.approx && bd.holes.length);
  if (guess.length) ctx.warn('warn', `${[...new Set(guess.map((bd) => bd.name))].join(', ')}: чертежа производителя нет, отверстия примерные. До печати промерьте свою плату и поправьте её размеры (карандаш в списке плат)`, 'boards');
  const pins = c.boards.filter((bd) => bd.pins && !bd.under);
  if (pins.length) ctx.warn('info', `${[...new Set(pins.map((bd) => bd.name))].join(', ')}: место считано без ножек снизу. Гребёнка припаяна вниз — укажите её высоту в правке платы («Снизу»): голые ножки около 9 мм, с надетыми проводами около 17`, 'boards');
  const onDeck = T().move(dx, dy, dz + 2.4); // deck frame (z = 0 at its top) to the vehicle
  for (const slot of slots) {
    const bd = slot.board;
    const id = buyPart(ctx, `board-${bd.id}`, bd.name, 'electronics', boardMock(bd), 'pcb');
    onIt.push(ctx.place(id, new Tf(slot.tf).then(onDeck), [0, 0, 3.2]));
    ctx.buy('electronics', bd.name, `${bd.l}×${bd.w}×${bd.h} мм`, 1);
    if (slot.stand) {
      const sid = printPart(ctx, `board-stand-${bd.id}`, `Стойка платы ${bd.name}`, 'electronics', boardStand(bd, slot.stand, { tol: c.print.tol, screw: c.print.screw }), { note: 'Печать основанием на стол; плата на ребре, винтами в стойки' + (bd.holes.length ? '' : ' (без отверстий — стяжками)') });
      onIt.push(ctx.place(sid, new Tf(slot.stand.tf).then(onDeck), [0, 0, 2.4]));
      // through the flange (3 mm, on 4 mm deck bosses) into the tapped boss and deck
      for (const [sx, sy] of slot.stand.screws) ctx.bolt(onDeck.point([sx, sy, -1]), onDeck.point([sx, sy, 7]), c.print.screw, 'стойка платы к площадке');
    }
    if (!bd.holes.length) ctx.buy('material', 'Стяжка нейлоновая', '2,5×100 мм', slot.stand ? 2 : 1);
    else {
      const at = new Tf(slot.tf).then(onDeck);
      for (const h of bd.holes) {
        const [hx, hy] = [h.x - bd.l / 2, h.y - bd.w / 2];
        ctx.bolt(at.point([hx, hy, 1.6 - 6]), at.point([hx, hy, 1.6]), boardScrewM(bd.holeD), slot.stand ? 'плата к стойке' : 'плата к стойкам площадки');
      }
    }
  }
  ctx.block('deck', onIt, spot ? [spot.x, spot.y] : [dx, 0], centreRange(area, base.l, base.w), dk0.on);
  return true;
}

/** Steel axle (or printed) along Y centred at (x, 0, z). */
/** Steel (or printed) shaft centred at (x, y0, z), along Y by default or along X. */
function addAxleRod(ctx: Ctx, idSuffix: string, x: number, z: number, len: number, d: number, y0 = 0, axis: 'x' | 'y' = 'y'): number {
  const c = ctx.cfg;
  const tf = axis === 'y' ? T().rot(-90, 0, 0).move(x, y0 - len / 2, z) : T().rot(0, 90, 0).move(x - len / 2, y0, z);
  if (c.make.axles === 'print') {
    const id = printPart(ctx, `axle-${idSuffix}`, `Ось Ø${d} печатная (${Math.round(len)} мм)`, 'drive', cyl(d / 2, len), { note: 'Печать стоя, 100 % заполнение; надёжнее стальной пруток' });
    return ctx.place(id, tf);
  }
  const id = buyPart(ctx, `axle-${idSuffix}`, `Ось стальная Ø${d}`, 'drive', rodMock(d, len), 'steel');
  ctx.buy('drivetrain', 'Пруток стальной (серебрянка)', `Ø${d}×${Math.ceil(len)} мм`, 1);
  return ctx.place(id, tf);
}

/** Gear tooth width for a BOM line: the typed/auto size, without float noise. */
const widthText = (w: number): string => `${Math.round(w * 10) / 10} мм`;

function motorSpecLine(c: Config): string {
  const m = c.motor;
  const extra = m.kv ? `${m.kv} kv` : m.rpm ? `${m.rpm} об/мин` : '';
  return `${m.name}: Ø${m.d}${m.flat ? `, срез ${m.flat}` : ''} × ${m.len} мм, вал ${m.shaftD} мм, ${m.voltage}${extra ? ', ' + extra : ''}`;
}

/** Effective motor rpm at the battery voltage. */
function motorRpm(c: Config): number {
  const v = batteryVolts(c);
  if (c.motor.kv) return c.motor.kv * v;
  return c.motor.rpm ?? 10000;
}

/** Pack voltage (nominal), V. */
const batteryVolts = (c: Config): number => (c.battery.kind === 'cyl' ? c.battery.series * c.battery.voltage : c.battery.voltage);

/** Highest rated voltage of a motor's spec line ("3–6 V" → 6, "2–3S" → 11.1); null if it gives none. */
export function motorMaxVolts(v: string): number | null {
  const n = (v.match(/\d+(?:[.,]\d+)?/g) ?? []).map((x) => Number(x.replace(',', '.')));
  if (!n.length) return null;
  return /s\b/i.test(v) ? Math.max(...n) * 3.7 : Math.max(...n);
}

/**
 * Do motor, battery and boards go together: a brushed motor needs a brushed driver (and the other way round),
 * a pack well over the motor's rating burns it, a receiver-driver has its own supply range.
 */
function checkElectrics(ctx: Ctx): void {
  const c = ctx.cfg;
  const m = c.motor;
  const v = batteryVolts(c);
  const vs = (x: number) => `${Math.round(x * 10) / 10}`.replace('.', ',');
  const max = motorMaxVolts(m.voltage);
  if (max !== null && v > max * 1.25) {
    ctx.warnKeyed('motor-volts', 'warn', `${m.name} рассчитан на ${m.voltage}, аккумулятор даёт ${vs(v)} В: мотор перегреется и быстро сгорит щётками — возьмите аккумулятор на ${vs(max)} В (1S — 3,7 В) или ограничьте газ в регуляторе до ≈${Math.floor((max / v) * 100)} %`, 'battery', 'motor');
  }
  const bl = (id: string) => id.startsWith('esc-bl');
  const drives = c.boards.filter((b) => b.role === 'driver' || b.role === 'esc' || (b.motorOut ?? 0) > 0);
  if (drives.length) {
    if (m.kind === 'brushless' && !drives.some((b) => bl(b.id))) {
      ctx.warnKeyed('motor-driver', 'warn', `${m.name} бесколлекторный: ${drives.map((b) => b.name).join(', ')} его не крутит — нужен бесколлекторный регулятор`, 'boards', 'motor');
    } else if (m.kind !== 'brushless' && drives.every((b) => bl(b.id))) {
      ctx.warnKeyed('motor-driver', 'warn', `${drives.map((b) => b.name).join(', ')} — для бесколлекторных моторов, ${m.name} коллекторный: нужен коллекторный регулятор, драйвер (TB6612, DRV8833) или приёмник-драйвер`, 'boards', 'motor');
    }
  }
  for (const b of c.boards) {
    if (!b.vin) continue;
    if (v > b.vin[1] + 0.05) ctx.warnKeyed(`board-vin-${b.id}`, 'warn', `${b.name} питается от ${vs(b.vin[0])}–${vs(b.vin[1])} В, аккумулятор даёт ${vs(v)} В: плата сгорит — возьмите аккумулятор поменьше или плату на это напряжение`, 'battery', 'boards');
    else if (v < b.vin[0] - 0.05) ctx.warnKeyed(`board-vin-${b.id}`, 'warn', `${b.name} питается от ${vs(b.vin[0])}–${vs(b.vin[1])} В, аккумулятора ${vs(v)} В ей мало`, 'battery', 'boards');
  }
}

/** Skid/tank steering needs a two-channel driver with throttle/steer mixing. */
function addMixingDriver(ctx: Ctx, motors: number, note: string): void {
  // a receiver with motor drivers on board (toy-car kits) drives both sides itself
  const rxDriver = ctx.cfg.boards.find((b) => b.role !== 'driver' && b.role !== 'esc' && (b.motorOut ?? 0) >= 2);
  if (rxDriver && !ctx.cfg.boards.some((b) => b.role === 'driver' || b.role === 'esc')) {
    ctx.warn('info', `Борта — на два моторных выхода «${rxDriver.name}». ${note}: если пульт не смешивает газ и руль (tank mix), каждый борт управляется своим каналом`);
    return;
  }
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
/** Width along the axle of an `addSideDrive` stage: motor tail (or mount cradle) to the spur hub. */
function sideDriveWidth(c: Config): number {
  const m = c.motor;
  const b = axleBearing(c);
  if (sideShaftMotor(c)) return SIDE_MOUNT.wall + m.gearbox!.h + m.shaftLen + 1 + 1.2 + gearSizes(c).spurW + 6 + 1;
  const wall = c.drive.mountWall > 0 ? Math.max(c.drive.mountWall, b.B + 0.8) : Math.max(4, b.B + 1.5);
  const back = wall + Math.max(motorOutput(m).p[2] - m.bossH + 4, Math.max(m.len + 4, Math.min(m.len * 0.75, 40) + 8));
  return back + 1.2 + gearSizes(c).spurW + 6 + 1;
}

/**
 * Motor + pinion/spur stage driving the axle at (ax, az). `yFace`: outer face of the mount's face plate
 * (gears outboard of it, the motor inboard). `fitBetween` [lo, hi]: slide yFace (as little as possible)
 * so the whole stage — motor tail to spur hub — lies within lo…hi, e.g. between two bearing blocks.
 */
function addSideDrive(ctx: Ctx, s: Surface, o: { ax: number; az: number; baseZ: number; side: 1 | -1; yFace: number; tag: string; forward: 1 | -1; fitBetween?: [number, number]; plateX?: [number, number] }): { x0: number; x1: number; yMin: number; yMax: number; ratio: number; stageW: number; yFace: number; top: number } {
  const c = ctx.cfg;
  const m = c.motor;
  const d = c.drive;
  const tol = c.print.tol;
  const b = axleBearing(c);
  const C = gearCenterDistance(d.module, d.pinion, d.spur);
  const r = m.d / 2;
  const gw = gearSizes(c).spurW;
  // the face plate carries the axle bearing: never thinner than the bearing plus a lip
  // (a TT's shaft leaves the side of its gearbox: its own mount, no bearing in it)
  const side = sideShaftMotor(c) ? sideShaftReach(m, d.motorTurn, tol) : null;
  if (side && d.motorTurn === 'back') o = { ...o, forward: o.forward > 0 ? -1 : 1 };
  const wall = side ? SIDE_MOUNT.wall : d.mountWall > 0 ? Math.max(d.mountWall, b.B + 0.8) : Math.max(4, b.B + 1.5);
  // inboard: wall + motor (can + gearbox + terminals) or the mount's cradle; outboard: gap + gear + 6 mm hub + 1
  const farExt = 1.2 + gw + 6 + 1;
  const back = sideDriveWidth(c) - farExt;
  if (o.fitBetween) {
    const [lo, hi] = o.fitBetween;
    // side +1: motor toward -Y (near = yFace - back), gears toward +Y; side -1 mirrored
    const yMinF = o.side > 0 ? lo + back : lo + farExt;
    const yMaxF = o.side > 0 ? hi - farExt : hi - back;
    if (yMinF <= yMaxF) o = { ...o, yFace: Math.max(yMinF, Math.min(yMaxF, o.yFace)) };
  }
  // motor centre height: above the base with clearance, as close to the axle height as possible
  const minZ = o.baseZ + (side ? side.low + SIDE_MOUNT.under : r + 2.5);
  let dz = Math.max(0, minZ - o.az);
  if (side) {
    const need = sideShaftGears(m, { turn: d.motorTurn, tol, axleD: d.axleD, module: d.module, axleZ: o.az, baseZ: o.baseZ });
    if (C < need.C - 0.01) {
      ctx.warn('error', `${m.name} задевает ось: между осями шестерён ${C.toFixed(1)} мм, нужно от ${need.C.toFixed(1)} — пиньон и ведомая вместе от ${need.teeth} зубьев или модуль крупнее`, 'drive.spur', 'drive.pinion', 'drive.module', 'drive.motorTurn');
      dz = Math.min(dz, C * 0.95);
    }
  } else if (dz > C * 0.95) {
    ctx.warn('warn', `Мотор не помещается над плитой при межосевом ${C.toFixed(1)} мм — увеличьте модуль/число зубьев или уменьшите клиренс`);
    dz = C * 0.95;
  }
  const dxm = Math.sqrt(Math.max(0, C * C - dz * dz));
  const mx = o.ax + o.forward * dxm;
  const mz = o.az + dz;
  const axisZ = mz - o.baseZ;
  // local mount frame: motor axis +Y (face at y=0, gears at y>wall), motor at local x=0
  // local x points to vehicle -forward*side... we pick rotation so local +Y -> vehicle side*Y (outboard)
  const bearingLocalX = -o.forward * dxm * (o.side > 0 ? 1 : -1);
  const sm = side ? sideShaftMount(m, { axisZ, turn: d.motorTurn, tol, screw: c.print.screw }) : null;
  const mm = sm ?? motorMount(m, { axisZ, tol, wall, screw: c.print.screw, bearingD: b.D, bearingB: b.B, bearingAt: [bearingLocalX, o.az - o.baseZ], screwsX: o.plateX && (o.side > 0 ? [o.plateX[0] - mx, o.plateX[1] - mx] : [mx - o.plateX[1], mx - o.plateX[0]]) });
  const rotZ = o.side > 0 ? 0 : 180;
  const placeMount = T().rot(0, 0, rotZ).move(mx, o.yFace - o.side * wall, o.baseZ);
  const mid = printPart(ctx, `motor-mount-${o.tag}`, `Моторама ${m.name}${o.tag ? ' (' + o.tag + ')' : ''}`, 'mounts', mm.node, { note: sm ? 'Печать щекой вниз. Редуктор ложится между бортиками боком к щеке; два винта M3 с потайной головкой — сквозь щеку и родные отверстия редуктора, гайки с другой стороны. Прикрутить до шестерён' : 'Печать плитой вниз: нагрузка от оси и мотора вдоль слоёв. Межосевое задаётся этой деталью' });
  ctx.place(mid, mm.toMount.then(placeMount), [0, 0, 0.8]);
  for (const [hx, hy] of mm.baseHoles) {
    const p = placeMount.point([hx, hy, 0]);
    s.holes.push({ x: p[0], y: p[1], m: c.print.screw, seat: mm.baseT, note: 'моторама' });
  }
  s.keepouts.push(footKeepout(placeMount, mm.foot));
  if (!sm) ctx.buy('hardware', 'Подшипник', bearingLabel(b), 1, undefined, 'в мотораме');
  // motor: local +Z (shaft) -> vehicle side*Y; face at the mount face plane
  const out = motorOutput(m);
  const yMotorFace = o.yFace - o.side * wall;
  const motorTf = sm ? sm.motorTf.then(placeMount) : (o.side > 0 ? T().rot(-90, 0, 0) : T().rot(90, 0, 0)).move(mx, yMotorFace - o.side * (out.p[2] - m.bossH), mz);
  const tab = !sm || ttTabClear(m, d.motorTurn, C, dz, d.axleD);
  if (!tab) ctx.warn('info', `Ушко спереди у ${m.name} упирается в ось: откусите его (оно ничего не держит) — или шестерни крупнее`, 'drive.spur', 'drive.pinion', 'drive.module', 'drive.motorTurn');
  const mo = buyPart(ctx, `motor`, m.name, 'drive', motorMock(m, { tab }), 'motor', motorSpecLine(c));
  ctx.place(mo, motorTf, [0, -o.side * 1.4, 0.6]);
  if (sm) for (const [x, z] of sm.motorHoles) ttBolt(ctx, placeMount.point([x, -m.gearbox!.h, z]), placeMount.point([x, wall, z]), 'мотор к мотораме');
  else motorBolts(ctx, m, wall, o.az - o.baseZ + dz, placeMount);
  // gears: pinion on the motor shaft, spur on the axle, both just outboard of the face plate
  const gy = o.yFace + o.side * 1.2;
  // small gears: the pinion goes without a hub where it would meet the spur's
  const hubs = Math.max(m.shaftD + 6, 8) / 2 + grubHub(d.axleD + tol).hubD / 2;
  const pin = spurGear({ m: d.module, z: d.pinion, width: gw, bore: m.shaftD + tol * 0.5, hubLen: hubs + 0.5 <= C ? 4 : 0, hubD: Math.max(m.shaftD + 6, 8), ...(sm ? { flats: TT_FLATS + tol * 0.5 } : {}) });
  const spur = spurGear({ m: d.module, z: d.spur, width: gw, bore: d.axleD + tol, hubLen: 6, setScrew: true, lighten: true });
  // (the shaft's flats lie across the motor's body: the pinion turns with them)
  const flatsZ = sm && d.motorTurn !== 'up' ? 90 : 0;
  const pinTf = () => T().rot(0, 0, flatsZ).then(gearTf(mx, mz));
  const gearTf = (x: number, z: number) => (o.side > 0 ? T().rot(-90, 0, 0) : T().rot(90, 0, 0)).move(x, gy, z);
  ctx.allow(`pinion-${d.pinion}`, `spur-${d.spur}`);
  if (c.make.gears === 'print') {
    ctx.place(printPart(ctx, `pinion-${d.pinion}`, `Шестерня ${d.pinion}T m${d.module}`, 'drive', pin, { finish: 'accent', note: 'PETG/нейлон, 100 % заполнение' }), pinTf(), [0, o.side * 2.4, 0]);
    ctx.place(printPart(ctx, `spur-${d.spur}`, `Шестерня ${d.spur}T m${d.module}`, 'drive', spur, { finish: 'accent', note: 'Стопорный винт M3 с гайкой в ступице' }), gearTf(o.ax, o.az), [0, o.side * 2.4, 0]);
    spurGrub(ctx, d.axleD + tol, gw + 3, gearTf(o.ax, o.az), `spur-${d.spur}`);
  } else {
    // nobody sells a pinion for the TT's flat-sided shaft: that one is printed
    ctx.place(sm
      ? printPart(ctx, `pinion-${d.pinion}`, `Шестерня ${d.pinion}T m${d.module}`, 'drive', pin, { finish: 'accent', note: 'Под вал TT с лысками готовых нет. PETG/нейлон, 100 % заполнение' })
      : buyPart(ctx, `pinion-${d.pinion}`, `Шестерня ${d.pinion}T`, 'drive', pin, 'brass'), pinTf(), [0, o.side * 2.4, 0]);
    ctx.place(buyPart(ctx, `spur-${d.spur}`, `Шестерня ${d.spur}T`, 'drive', spur, 'dark'), gearTf(o.ax, o.az), [0, o.side * 2.4, 0]);
    if (!sm) ctx.buy('drivetrain', 'Шестерня (пиньон)', `m${d.module} ${d.pinion}T, вал ${m.shaftD}, ширина ${widthText(gw)}`, 1);
    ctx.buy('drivetrain', 'Шестерня ведомая', `m${d.module} ${d.spur}T, вал ${d.axleD}, ширина ${widthText(gw)}`, 1);
  }
  const ro = gearOuterR(d.module, d.spur);
  // the spur may dip through the plate: cut a slot there
  s.extraCuts.push(move(box(ro * 2 + 6, gw + 5, 400, 'xy'), o.ax, gy + (o.side * gw) / 2, -200));
  s.keepouts.push({ x: o.ax, y: gy + (o.side * gw) / 2, w: ro * 2 + 6, h: gw + 5 }); // no screw (of a bumper) there
  if (o.az - ro < 4) ctx.warn('error', `Ведомая шестерня (Ø${(2 * ro).toFixed(0)}) почти касается земли — уменьшите число зубьев/модуль или увеличьте колёса`);
  ctx.buy('electronics', 'Мотор', motorSpecLine(c), 1);
  // footprint of mount + motor + gears (payload planning, neighbouring parts)
  const half = Math.max(Math.max(m.d + 16, 30) / 2, r);
  const far = o.yFace + o.side * farExt;
  const near = o.yFace - o.side * back;
  const [rear, ahead] = !side ? [half, half] : o.forward > 0 ? [side.toAxle, side.far] : [side.far, side.toAxle];
  return {
    x0: Math.min(mx - rear, o.ax - ro) - 3,
    x1: Math.max(mx + ahead, o.ax + ro) + 3,
    yMin: Math.min(far, near),
    yMax: Math.max(far, near),
    ratio: d.spur / d.pinion,
    stageW: back + farExt,
    yFace: o.yFace,
    // highest point of the stage: spur, motor (+ mount strap) or the bearing boss
    top: Math.max(o.az + gearOuterR(d.module, d.spur), mz + (side ? side.high : Math.max(r, (m.gearbox?.h ?? 0) / 2, (m.gearbox?.w ?? 0) / 2)) + 3, o.az + b.D / 2 + 3),
  };
}

/** A motor's face screws through the plate of its mount (`motorMount`, its axis `axisZ` over the base): from the gears' side. */
function motorBolts(ctx: Ctx, m: MotorSpec, wall: number, axisZ: number, mount: Tf): void {
  for (const [x, z] of motorFaceHoles(m)) faceBolt(ctx, m, wall, (y) => mount.point([x, y, axisZ + z]), 'мотор к мотораме');
}

/** A screw into a motor's face through a wall `w` thick; `at`: the point `y` before the motor's face on its axis. */
function faceBolt(ctx: Ctx, m: MotorSpec, w: number, at: (y: number) => V3, what: string, note?: string): void {
  const { len, sink } = faceScrew(m, w);
  if (m.screw === 2.5) note = `${note ? `${note}; ` : ''}в моторе бывает и резьба M2.6 (шаг тот же)`;
  ctx.bolt(at(w - sink - len), at(w - sink), m.screw, what, { csk: true, len, into: ['motor'], ...(note ? { note } : {}) });
}

/** A screw through a TT's gearbox and what it stands on: from the head's face `b` to the gearbox's far face `a`, a lock nut there. */
function ttBolt(ctx: Ctx, a: V3, b: V3, what: string): void {
  ctx.bolt(a, b, TT_SCREW, what, { csk: true, nut: 'lock', note: 'сквозь родные отверстия мотор-редуктора TT' });
}

/**
 * A servo's screws through its ears into the part that carries it: `tf` places the servo, `depth` is how deep the
 * holes there are. They go in from the spline's side, with `below` from the other one.
 */
function earBolts(ctx: Ctx, sv: ServoSpec, tf: Tf, depth: number, what: string, below = false): void {
  const [seat, end] = below ? [sv.flangeZ, sv.flangeZ + sv.flangeT + depth] : [sv.flangeZ + sv.flangeT, sv.flangeZ - depth];
  for (const [x, y] of earHoles(sv)) ctx.bolt(tf.point([x, y, end]), tf.point([x, y, seat]), sv.holeD >= 2.4 ? 3 : 2, what);
}

/** The set screw of a printed yoke on its shaft (`tf` places the yoke). */
function yokeGrub(ctx: Ctx, u: ReturnType<typeof uJoint>, tf: Tf, id: string, note: string): void {
  // flush with the hub or under it: the outer yokes turn in the knuckles' journals
  const len = u.hubR - u.d / 2 >= 4 ? 4 : 3;
  ctx.bolt(tf.point([u.d / 2, 0, u.hubL / 2]), tf.point([u.d / 2 + len, 0, u.hubL / 2]), 3, 'вилка на валу', { grub: true, len, spins: id, note });
}

/** A printed spur's set screw, `z` along its axis: driven from outside through the nut in its hub onto the shaft. */
function spurGrub(ctx: Ctx, bore: number, z: number, tf: Tf, id: string): void {
  ctx.bolt(tf.point([bore / 2, 0, z]), tf.point([bore / 2 + 4, 0, z]), 3, 'шестерня на оси', { grub: true, nut: 'plain', trap: true, nutAt: 1.6, len: 4, spins: id });
}

/**
 * Gearmotor with a coaxial output (N20) driving its wheel directly: the motor
 * lies in a mount under the wheel axis and its D-shaft goes into the wheel hub.
 * `yFace`: outer face of the mount plate. Returns the footprint.
 */
function addCoaxDrive(ctx: Ctx, s: Surface, o: { ax: number; az: number; baseZ: number; side: 1 | -1; yFace: number }): { x0: number; x1: number; yNear: number } {
  const c = ctx.cfg;
  const m = c.motor;
  const wall = c.drive.mountWall > 0 ? c.drive.mountWall : 3;
  const mm = motorMount(m, { axisZ: o.az - o.baseZ, tol: c.print.tol, wall, screw: c.print.screw });
  const placeMount = T().rot(0, 0, o.side > 0 ? 0 : 180).move(o.ax, o.yFace - o.side * wall, o.baseZ);
  const mid = printPart(ctx, 'motor-mount', `Моторама ${m.name}`, 'mounts', mm.node, { note: 'Печать плитой вниз. Мотор — двумя винтами через стенку, вал проходит прямо в ступицу колеса' });
  ctx.place(mid, mm.toMount.then(placeMount), [0, 0, 0.8]);
  for (const [hx, hy] of mm.baseHoles) {
    const p = placeMount.point([hx, hy, 0]);
    s.holes.push({ x: p[0], y: p[1], m: c.print.screw, seat: mm.baseT, note: 'моторама' });
  }
  s.keepouts.push(footKeepout(placeMount, mm.foot));
  const out = motorOutput(m);
  const motorTf = (o.side > 0 ? T().rot(-90, 0, 0) : T().rot(90, 0, 0)).move(o.ax, o.yFace - o.side * wall - o.side * (out.p[2] - m.bossH), o.az);
  const mo = buyPart(ctx, 'motor', m.name, 'drive', motorMock(m), 'motor', motorSpecLine(c));
  ctx.place(mo, motorTf, [0, -o.side * 1.4, 0.6]);
  ctx.allow(mid, mo); // the shaft passes the plate, the gearbox sits in its pocket
  motorBolts(ctx, m, wall, o.az - o.baseZ, placeMount);
  ctx.buy('electronics', 'Мотор', motorSpecLine(c), 1);
  const back = wall + m.len + (m.gearbox?.len ?? 0) + 4;
  const depth = Math.min(m.len * 0.75, 40);
  const half = (mm.foot[2] - mm.foot[0]) / 2; // the mount is centred on the motor (no bearing)
  return { x0: o.ax - half - 2, x1: o.ax + half + 2, yNear: Math.abs(o.yFace) - Math.max(back, wall + depth + 8) - 1 };
}

/** Plan keep-out of a part's foot [x0, y0, x1, y1] placed by `tf` (turned by a multiple of 90° about Z). */
function footKeepout(tf: Tf, f: [number, number, number, number]): Keepout {
  const a = tf.point([f[0], f[1], 0]);
  const b = tf.point([f[2], f[3], 0]);
  return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) };
}

/** A TT cradle's walls: the outer one takes the screws' countersunk heads, the inner one the nuts, `floor` thick under them. */
const TT_WALL = { out: 2.4, in: 3.8, floor: 1.2, low: 6 };

/**
 * Cradle under a TT gearmotor placed with `mtf`, its body lying along the vehicle: a floor under the gearbox, low walls
 * round it and two posts at its through holes, with a screw through both posts and each hole, the nuts let into the inner
 * post. The posts end short of the strap's hooks behind and of the pin in front, so the motor drops in from above.
 * Returns the x-range taken by gearbox + can. `slim`: a can pointing forward keeps only its own width free, so that something may stand right beside it.
 * `wallY`: half the room between walls beside the cradle.
 */
function addTTCradle(ctx: Ctx, s: Surface, mtf: Tf, zTop: number, plateX?: [number, number], slim = false, wallY = Infinity): { x0: number; x1: number; yIn: number } {
  const c = ctx.cfg;
  const m = c.motor;
  const gb = m.gearbox!;
  const tol = c.print.tol;
  const corners = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => {
    const out: number[][] = [];
    for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) out.push(mtf.point([x, y, z]));
    return out;
  };
  const gbPts = corners(-gb.h / 2, gb.h / 2, -gb.w / 2, gb.w / 2, m.len, m.len + gb.len);
  const hookX = gb.h / 2 + TT.hook.out;
  const canPts = corners(-hookX, hookX, -gb.w / 2, gb.w / 2, 0, m.len);
  const allPts = [...gbPts, ...canPts];
  const ext = (pts: number[][], k: number) => [Math.min(...pts.map((p) => p[k])), Math.max(...pts.map((p) => p[k]))];
  const [gx0, gx1] = ext(gbPts, 0);
  const [gy0, gy1] = ext(gbPts, 1);
  const [gz0] = ext(gbPts, 2);
  const [ax0, ax1] = ext(allPts, 0);
  const [cx0, cx1] = ext(canPts, 0);
  const [cz0] = ext(canPts, 2);
  const L = gx1 - gx0;
  const Wc = gy1 - gy0;
  const side = gy0 + gy1 >= 0 ? 1 : -1; // the car's outside
  const halfO = Wc / 2 + tol + TT_WALL.out;
  const halfI = Wc / 2 + tol + TT_WALL.in;
  // floor under the gearbox if there is room, else the gearbox rests on the plate between the walls
  const cradleH = gz0 - zTop >= 2 ? gz0 - zTop : Math.max(0, gz0 - zTop - 0.3);
  const ox = gx0 - 5; // cradle start (vehicle x)
  // modelled with the can on the low-x end; turned 180° when the can points to +x
  const canPlus = cx0 + cx1 > gx0 + gx1;
  const toLocal = (x: number) => (canPlus ? ox + L + 10 - x : x - ox);
  const canL0 = Math.min(toLocal(cx0), toLocal(cx1));
  const cy = (gy0 + gy1) / 2;
  const toV = (hx: number, hy: number): [number, number] => (canPlus ? [ox + L + 10 - hx, cy - hy] : [ox + hx, cy + hy]);
  const onX = (hx: number) => !plateX || (toV(hx, 0)[0] >= plateX[0] + 5 && toV(hx, 0)[0] <= plateX[1] - 5);
  // flange screws, every head clear of the walls: one past the gearbox end; at the can end (the can
  // hangs right over the flange) one countersunk under the can, or two beside it if the flange is too
  // thin there for the head; with the can past the plate's end, two side by side past the gearbox end
  const sp = screwSpec(c.print.screw);
  const headR = sp.headD / 2 + 0.2;
  // past the body's sides a flange stretch goes round the screw
  const onPlate = (h: { x: number; y: number }) => onX(h.x) && Math.abs(toV(h.x, h.y)[1]) + headR + 2.2 <= wallY;
  // the pockets' floors under the sleeve and under the thinner can behind it, `sleeve0` where it begins
  const canCut = Math.max(-1, cz0 - zTop - 0.3);
  const canCut2 = canCut + Math.max(0, gb.w - m.d) / 2;
  const sleeve0 = 5 - TT.sleeve.l - 0.5;
  const canY = Math.max(m.flat || m.d, gb.h) / 2 + tol + 0.5 + headR + 0.5; // beside the sleeve, past the strap's hooks
  type Screw = { x: number; y: number; csk: boolean; top?: number }; // top: the countersink's face
  const gbX = L + 10 + headR + 0.5;
  const gb1: Screw = { x: gbX, y: 0, csk: false };
  const options: Screw[][] = [
    ...[[-0.6, canCut], [sleeve0 - 0.6, canCut2]].map(([x, z]) => ({ x: x - sp.cskD / 2, y: 0, csk: true, top: Math.min(3, z) })).filter((h) => h.top >= sp.cskH + 0.6).map((h) => [gb1, h]),
    [gb1, ...[-canY, canY].map((y) => ({ x: -headR - 0.5, y, csk: false }))],
    [-1, 1].map((sy) => ({ x: gbX, y: sy * (Math.min(halfO, halfI) - 3.1), csk: false })),
  ];
  // the gearbox's end at the plate's edge or past it: that screw goes under the gearbox, countersunk in the
  // cradle's floor, as far out as the plate reaches
  if (cradleH >= sp.cskH + 0.6) {
    let x = L + 5 - sp.cskD / 2 - 1.5;
    while (x > sp.cskD / 2 + 6.5 && !onX(x)) x -= 0.5;
    options.push(...options.slice(0, -1).map((o) => [{ x, y: 0, csk: true, top: cradleH }, ...o.slice(1)]));
    // where room is short, the other one under the gearbox too: no flange at all
    const near = 5 + sp.cskD / 2 + 1.5;
    if (slim && x - near > sp.cskD + 6) options.unshift([x, near].map((q) => ({ x: q, y: 0, csk: true, top: cradleH })));
  }
  const screws = options.find((o) => o.every(onPlate)) ?? options.map((o) => o.filter(onPlate)).reduce((a, o) => (o.length > a.length ? o : a));
  if (screws.length < 2) ctx.warn('warn', 'Ложемент мотор-редуктора не помещается на плите целиком: винтов меньше двух', 'body.length');
  const fl0 = Math.min(-0.01, ...screws.filter((h) => h.x < 0).map((h) => h.x - 5.5));
  const fl1 = screws.some((h) => h.x > L + 10) ? gbX + 5 : L + 10;
  // the car's outside in the cradle's frame, and its two halves in y
  const outY = canPlus ? -side : side;
  const [yLo, yHi] = outY > 0 ? [-halfI, halfO] : [-halfO, halfI];
  const slab = (x0: number, x1: number, h: number) => move(box(x1 - x0, yHi - yLo, h), x0, yLo, 0);
  // wings: a flange stretch past the body's sides round the screws beside it
  const wings = screws.filter((h) => Math.abs(h.y) + headR + 2 > (h.y > 0 ? yHi : -yLo)).map((h) => {
    const from = (h.y > 0 ? yHi : -yLo) - 1;
    return move(box(2 * headR + 7, Math.abs(h.y) + headR + 2 - from, 3, 'x'), h.x, h.y > 0 ? from : -(Math.abs(h.y) + headR + 2), 0);
  });
  // the shaft in the cradle's frame and the posts behind it
  const sh = mtf.point(motorOutput(m).p);
  const shX = toLocal(sh[0]);
  const shZ = sh[2] - zTop;
  const { back, apart } = ttHoles(m);
  const nut = screwSpec(TT_SCREW);
  const post = [shX - TT.hook.back + 0.6, shX - TT.pin.back - TT.pin.d / 2 - 0.4];
  const holeZs = [-1, 1].map((k) => shZ + (k * apart) / 2);
  const topZ = holeZs[1] + nut.nutAF / 2 + 1.8;
  const across = (n: S3) => rotate(n, outY > 0 ? -90 : 90, 0, 0); // drawn along +Z from the middle: to the outside
  const nutAt = -(Wc / 2 + tol + TT_WALL.floor); // the pockets' floor
  const pocket = (dx: number) => move(rotate(nutTrap(TT_SCREW, tol, 0, 20), 180, 0, 0), dx, 0, nutAt);
  const screwCut = across(union(
    cyl((nut.clearance + tol) / 2, 80, { center: true }),
    countersink(TT_SCREW, tol, halfO),
    pocket(-0.3), pocket(0.3), move(box(0.6, nut.nutAF + tol + 0.15, 20, 'xy'), 0, 0, nutAt - 20),
  ));
  const cradle = diff(
    union(
      slab(0, L + 10, cradleH + TT_WALL.low),
      slab(fl0, fl1, 3),
      slab(post[0], post[1], topZ),
      ...wings,
    ),
    move(box(L + 1, Wc + 2 * tol, 60, 'y'), 4.5, 0, cradleH >= 2 ? cradleH : -1),
    // the can hangs off one end of the gearbox, its strap's hooks wider than it
    move(box(5 - sleeve0, 60, 60, 'y'), sleeve0, 0, canCut),
    move(box(sleeve0 - canL0 + 0.6, 60, 60, 'y'), canL0 - 0.5, 0, canCut2),
    ...holeZs.map((z) => move(screwCut, shX - back, 0, z)),
    ...screws.map((h) => move(h.csk ? countersink(c.print.screw, tol, h.top!) : cyl((sp.clearance + tol) / 2, 20, { center: true }), h.x, h.y, 0)),
  );
  const cid = printPart(ctx, 'tt-cradle', 'Ложемент мотор-редуктора', 'mounts', cradle, { note: 'Печать лапой на стол. Гайки M3 — в пазы внутренней стойки, мотор вставить сверху; два винта M3 с потайной головкой — снаружи сквозь стойки и родные отверстия редуктора' });
  ctx.place(cid, canPlus ? T().rot(0, 0, 180).move(ox + L + 10, cy, zTop) : T().move(ox, cy, zTop), [0, 0, 0.6]);
  for (const h of screws) {
    const [x, y] = toV(h.x, h.y);
    s.holes.push({ x, y, m: c.print.screw, seat: h.csk ? h.top! : 3, csk: h.csk, note: 'ложемент мотор-редуктора' });
  }
  // footprint: body, flange, wings
  const ys = [yLo, yHi, ...screws.map((h) => h.y + Math.sign(h.y) * (headR + 2))];
  const [ly0, ly1] = [Math.min(...ys), Math.max(...ys)];
  const [e0, e1] = [toV(fl0, 0)[0], toV(fl1, 0)[0]];
  const [vy0, vy1] = [toV(0, ly0)[1], toV(0, ly1)[1]].sort((a, b) => a - b);
  const kx0 = Math.min(ax0 - 8, e0, e1);
  const kx1 = Math.max(ax1 + 8, e0, e1);
  const foot = slim ? Math.max(gx1 + 5, e0, e1) : kx1;
  s.keepouts.push({ x: (kx0 + foot) / 2, y: (vy0 + vy1) / 2, w: foot - kx0, h: vy1 - vy0 + 4 });
  if (foot < kx1) s.keepouts.push({ x: (foot + kx1) / 2, y: cy, w: kx1 - foot, h: m.d });
  for (const z of holeZs) {
    const at = (y: number): V3 => [toV(shX - back, 0)[0], cy + side * y, zTop + z];
    ctx.bolt(at(-halfI), at(halfO), TT_SCREW, 'мотор-редуктор в ложементе', { csk: true, nut: 'plain', trap: true, nutAt: 0.2, note: 'сквозь родные отверстия мотор-редуктора TT' });
  }
  return { x0: Math.min(ax0, e0, e1), x1: Math.max(ax1, e0, e1), yIn: Math.min(Math.abs(vy0), Math.abs(vy1)) };
}

// ------------------------------------------------------------------ buggy (plate, spool, servo)

function buildBuggy(ctx: Ctx): void {
  const c = ctx.cfg;
  const tol = c.print.tol;
  const g = wheelGeom(c);
  const R = g.R;
  // the rear wheels may be bigger / wider (wheels.dRear / wRear): the rear axle sits at their radius
  const gR = wheelGeom(wheelsOf(c, true));
  const RR = gR.R;
  const wb = c.body.wheelbase;
  const ht = c.body.track / 2;
  const t = c.body.thickness;
  const b = axleBearing(c);
  const kingR = Math.max(5, c.drive.axleD / 2 + 3.5);
  const gap = Math.max(14, 2 * kingR + 4);
  const tab = 4;
  // effective clearance: axle above the plate, beam above the plate
  // (wishbones: the arms' inner pins above the plate, at most `WISH_RISE` of the arm higher than the outer ones)
  const wish = wishboned(c);
  const kpY = ht - g.w / 2 - 7;
  const wishRise = Math.max(0, kpY - wishPinIn(kingR) - WISH_IN_Y) * WISH_RISE;
  const maxClear = Math.min(RR - t - b.D / 2 - 5, wish ? R - wishPinZ(gap) + wishRise - WISH_PIN_BASE - t : R - gap / 2 - tab - t - 2);
  let clear = c.body.clearance;
  if (clear > maxClear) {
    ctx.warn('warn', `Клиренс ${clear} мм недостижим с колёсами Ø${Math.round(2 * Math.min(R, RR))}: используется ${Math.max(3, Math.floor(maxClear))} мм (ось должна быть выше плиты)`);
    clear = Math.max(3, Math.floor(maxClear));
  }
  const zTop = clear + t;
  const s: Surface = { holes: [], keepouts: [], extraCuts: [] };
  const rearWings: { x: number; len: number; halfW: number }[] = [];
  const rearX = -wb / 2;
  const frontX = wb / 2;
  const plateW = c.body.width;
  const wi = ht - g.w / 2; // wheel inner face
  const htR = trackOf(c, true) / 2; const wiR = htR - gR.w / 2; // rear axle

  // ---- rear drive: motor + spur stage in the middle of the axle (gears inboard),
  // bearing blocks near both wheels
  const gwDrive = gearSizes(c).spurW;
  const bb = bearingBlock(b, { h: RR - zTop, tol, screw: c.print.screw });
  const bbT = bb.t;
  // the gear stage need not be mid-axle: it slides sideways so a bearing block fits next to each wheel;
  // on a plate too narrow for stage + two blocks, the plate grows wings at the axle to carry the blocks
  // out next to the wheels (2 mm from the tyres)
  const stageW = sideDriveWidth(c);
  const bbYPlate = Math.min(plateW / 2 - bbT / 2 - 1, wiR - bbT / 2 - 2);
  const bbYWing = wiR - bbT / 2 - 3;
  const fitsAt = (y: number) => 2 * (y - bbT / 2 - 2) >= stageW;
  const winged = !fitsAt(bbYPlate) && bbYWing > bbYPlate + 1 && fitsAt(bbYWing);
  const bbY = winged ? bbYWing : bbYPlate;
  if (winged) {
    const hx = Math.max(...bb.holes.map(([x]) => Math.abs(x)));
    rearWings.push({ x: rearX, len: 2 * (hx + 6), halfW: bbY + bbT / 2 + 1 });
    ctx.warn('info', `Плита у задней оси расширена до ${Math.round(2 * (bbY + bbT / 2 + 1))} мм: опоры подшипников стоят у колёс, мотор с шестернями (${Math.round(stageW)} мм) между ними`, 'body.width');
  }
  const fwd = addSideDrive(ctx, s, { ax: rearX, az: RR, baseZ: zTop, side: 1, yFace: -1.2 - gwDrive / 2, tag: '', forward: 1, fitBetween: [-bbY + bbT / 2 + 2, bbY - bbT / 2 - 2] });
  if (sideShaftMotor(c)) {
    const need = Math.ceil(-2 * (fwd.x0 + 2));
    if (c.drive.motorTurn === 'back' && need > c.body.length) ctx.warn('error', `Мотор за осью торчит из плиты: длина шасси от ${need} мм, либо поверните мотор вперёд или вверх`, 'body.length', 'drive.motorTurn');
    if (c.drive.spur > c.drive.pinion) ctx.warn('warn', `В редукторе ${c.motor.name} уже 1:${c.motor.gearbox!.ratio}, а пара ${c.drive.pinion}/${c.drive.spur} замедляет ещё в ${(c.drive.spur / c.drive.pinion).toFixed(1)} раза: машинка еле ползёт. Поставьте поровну зубьев или пиньон больше ведомой`, 'drive.pinion', 'drive.spur');
  }
  // a long motor's mount reaches past the plate's side beside the blocks: the plate follows its screws
  const outside = s.holes.filter((h) => Math.abs(h.y) > plateW / 2 - 4);
  if (outside.length) {
    const x1 = Math.max(...outside.map((h) => h.x)) + 7;
    const x0 = Math.min(rearX, ...outside.map((h) => h.x - 7));
    rearWings.push({ x: (x0 + x1) / 2, len: x1 - x0, halfW: Math.max(...outside.map((h) => Math.abs(h.y))) + 6 });
  }
  const bbId = printPart(ctx, 'bearing-block', 'Опора подшипника', 'drive', bb.node, { note: 'Печать на боку (профилем на стол): нагрузка от оси вдоль слоёв, без поддержек' });
  let blocks = 0;
  for (const sy of [1, -1] as const) {
    // the motor body sits on the right half: skip that block if it would land on the motor mount
    if (sy < 0 && -bbY + bbT / 2 + 2 > fwd.yMin) {
      // the whole stage (motor tail … spur hub) is wider than the room between the blocks
      const overhang = wiR - Math.abs(fwd.yFace);
      const wNeed = Math.ceil(fwd.stageW + 2 * bbT + 8);
      if (sideShaftMotor(c)) ctx.warn('error', `Правому заднему колесу не на что опереться: мотор с шестернями (${Math.round(fwd.stageW)} мм) не помещается между опорами оси — шасси шириной от ${wNeed} мм`, 'body.width', 'motor');
      else ctx.warn('warn', `Правое заднее колесо держится только на подшипнике моторамы (вылет оси ${Math.round(overhang)} мм): мотор с шестернями (${Math.round(fwd.stageW)} мм) не помещается между опорами — шасси шириной от ${wNeed} мм даст опору у колеса`, 'body.width', 'motor');
      continue;
    }
    ctx.place(bbId, bb.toBlock.then(T().rot(0, 0, sy > 0 ? 0 : 180).move(rearX, sy * bbY, zTop)), [0, sy * 0.5, 0.5]);
    for (const [hx, hy] of bb.holes) s.holes.push({ x: rearX + sy * hx, y: sy * bbY + sy * hy, m: c.print.screw, seat: bb.baseT, note: 'опоры подшипников' });
    blocks++;
  }
  ctx.buy('hardware', 'Подшипник', bearingLabel(b), blocks, undefined, 'в опорах оси');
  const axleLen = 2 * (htR + gR.w / 2 + axleReach(builtWheels(c, true, true)));
  addAxleRod(ctx, 'rear', rearX, RR, axleLen, c.drive.axleD);
  if (c.drive.axle === 'diff') ctx.warn('info', 'Для багги на плите используется сплошная ось (spool); дифференциал доступен в мостах трака/краулера');

  // ---- front steering: beam + knuckles + one-piece tie rod (bridge servo) or split links (plate servo)
  const kp = wi - 7;
  const stubLen = wi - kp - 1;
  const alpha = c.steering.ackermann ? Math.atan2(kp, wb) : 0;
  // linear actuator: the slider moves the tie rod centre by ±stroke/2, so the arm is sized to the stroke,
  // but never so short that the actuator pedestal under the tie rod reaches the beam
  const lin = c.steering.kind === 'linear' ? c.linear : null;
  const linHalfW = lin ? (lin.frameW + 4.8) / 2 : 0; // the pedestal's half width toward the beam
  const laLinMin = lin ? Math.max(11, (FRONT_BEAM_W / 2 + 0.5 + linHalfW) / Math.cos(alpha)) : 0;
  const bridge = !lin && c.steering.servoMount === 'bridge';
  const onPlate = !lin && !bridge;
  // a plate servo stands (spline up) or lies on its side behind the rod (one-piece rod only)
  const lying = onPlate && c.steering.servoOrient !== 'up';
  const standing = onPlate && !lying;
  // two links from the horn pin instead of a one-piece rod: stacked on the pin (left under right)
  const split = !lin && !lying && c.steering.linkage === 'split';
  // wishbones: the links tilt on their screws as the wheels travel, on washers that keep their eyes off
  // the knuckle arms and off each other
  // a lying servo under wishbones: both links on its horn pin side by side, standing eyes; the pin sinks as the
  // horn swings, so the links tilt that much more
  const lieSplit = lying && wish;
  const manualArm = c.steering.armLen > 0;
  const laAuto = manualArm ? c.steering.armLen : Math.max(14, Math.min(22, wb * 0.09));
  const sink = lieSplit ? laAuto * 0.36 : 0;
  const washers = wish ? Math.ceil((4.5 * Math.tan(Math.min(0.5, (0.65 * c.suspension.travel + sink) / kp)) + 0.1) / 0.5) : 0;
  const lw = 0.5 * washers;
  const stack = split ? 8 + 2 * lw : 4;
  // plate servo: standing behind the beam, its horn pointing forward at the rod centre; as long as the arm
  // (longer for locks past a servo's ±50°: it gears the angle up), and so long that its pin, swung, stays
  // ahead of the servo body (the links pass under the horn, beside the body's top)
  const servoThrow = 50;
  const gainP = Math.max(1, Math.sin((Math.min(c.steering.maxAngle, 80) * Math.PI) / 180) / Math.sin((servoThrow * Math.PI) / 180));
  const hornLenOf = (l: number) => Math.max(10, l * Math.cos(alpha) * gainP);
  const plateHorn = (l: number) => {
    let h = hornLenOf(l);
    const reach = l * Math.sin((Math.min(c.steering.maxAngle, 80) * Math.PI) / 180);
    while (split && h < 60 && h * Math.cos(Math.asin(Math.min(1, reach / h)) + (5 * Math.PI) / 180) < c.servo.shaftX + 4.5 + 1) h += 0.5;
    return h;
  };
  // lying servo with two links: the horn as long as the arm asks and up to 1 mm more, so that arm-tip spacers of
  // whole mm (≤ 10) bring the links level with its pin; on big wheels the servo is lifted instead
  const lieAt = (l: number): { horn: number; spacer: number; lift: number; over: number } => {
    const base = R + 2 + lw + HORN_LINK_R - (zTop + c.servo.bodyW / 2);
    const h = hornLenOf(l);
    const lift = h < base - 0.01 ? Math.max(3, base - h) : 0;
    const sp = Math.min(10, Math.ceil(h + lift - base - 0.01));
    const over = Math.max(0, h + lift - base - sp);
    return { horn: over > 0 ? h : base + sp - lift, spacer: sp, lift, over };
  };
  const eyeT = c.make.links === 'print' ? 4 : 6; // the links' eyes on that pin, and the washers between them
  const eyeGap = lieSplit ? 0.3 * Math.ceil((HORN_LINK_R * ((laAuto * (Math.cos(alpha) - Math.cos(Math.min(Math.PI / 2, alpha + (c.steering.maxAngle * Math.PI) / 180)))) / (kp - 12)) + 0.1) / 0.3) : 0;
  const swingOf = (l: number) => Math.min(kp - 6, knuckleReach(knuckleRadius(c.drive.axleD), l, alpha, c.steering.maxAngle) + 2.5);
  // the linkage as built for arm length l (linkage.ts solves it: arm length, slots, spacers, preview, sweep)
  const kinOf = (l: number): SteerKin => {
    const a: [number, number] = [-l * Math.cos(alpha), -l * Math.sin(alpha)];
    const base: SteerKin = { kL: [frontX, kp], aL: a, kR: [frontX, -kp], aR: [a[0], -a[1]] };
    const tx = frontX + a[0];
    if (lin) {
      const py = linearMid(lin); // the slider pin sits off the rod centre by the actuator's mid-stroke offset
      return { ...base, tie: { inst: [] }, slider: { inst: [], x: tx, y0: py, at: kp + a[1] + py } };
    }
    if (lieSplit) {
      const q = lieAt(l);
      const hx = (eyeT + eyeGap) / 2;
      const z = q.horn - q.over;
      return { ...base, horn: { inst: [], pivot: [tx, 0], pin: [tx, 0], aboutX: { z0: 0, pinZ: q.horn } }, links: [{ inst: -1, to: 1, z, hx: -hx }, { inst: -1, to: -1, z, hx }] };
    }
    // lying servo: its horn turns about X under the rod's middle (the top view needs no height)
    if (lying) return { ...base, tie: { inst: [] }, horn: { inst: [], pivot: [tx, 0], pin: [tx, 0], aboutX: { z0: 0, pinZ: hornLenOf(l) } }, hornAcross: kp + a[1] };
    const pivot: [number, number] = bridge ? [frontX, 0] : [tx - plateHorn(l), 0];
    if (split) return { ...base, horn: { inst: [], pivot, pin: [tx, 0] }, links: [{ inst: -1, to: 1 }, { inst: -1, to: -1 }] };
    if (bridge) return { ...base, tie: { inst: [] }, horn: { inst: [], pivot, pin: [tx, 0] }, hornOnRod: true };
    return { ...base, tie: { inst: [] }, horn: { inst: [], pivot, pin: [tx, 0] }, hornAcross: kp + a[1] };
  };
  // The linkage lies on the arm tips. If the solved sweep carries the rod or a link into the beam bar
  // (between the forks, |y| < kp − swing): a longer arm first (it keeps them further back); failing
  // that, they ride over the bar on a spacer on each arm tip. The spacer turns with the knuckle: it stays
  // behind the bar up to the lock where l·cos(α + θ) still clears the bar's back face.
  const linkageR = split || onPlate ? 4.5 : 6.5;
  const spacerH = Math.ceil(gap / 2 + tab + 0.6 - 2);
  // a plate servo standing on the plate (if its arm-tip spacers stay ≤ 10 mm, see below) holds the linkage
  // up at its horn: as high as the bar's spacer or higher, it passes over the bar whatever the arm
  const plateTop0 = zTop + c.servo.shaftTopZ + 2 - 0.3;
  const plateNeed = Math.ceil(plateTop0 - stack - lw - (R + 2) - 1e-6);
  const plateOverBar = standing && plateNeed + (split ? 4 : 0) <= 10 && plateNeed >= spacerH;
  // (wishbones leave no bar: the arms start ahead of whatever the links sweep, see `wishGeom`)
  const hitsBar = (l: number, deg = c.steering.maxAngle) => !wish && !plateOverBar && linkageFrontX(kinOf(l), deg, kp - swingOf(l), linkageR) > frontX - FRONT_BEAM_W / 2 - 0.5;
  const spacerLock = (l: number) => {
    const k = (FRONT_BEAM_W / 2 + LINK_SPACER_R + 0.5) / l;
    return k >= 1 ? 0 : Math.max(0, ((Math.acos(k) - alpha) * 180) / Math.PI);
  };
  let la = laAuto;
  let linAngle = c.steering.maxAngle;
  let linCause: 'stroke' | 'spacer' | 'both' | 'lever' = 'stroke';
  let lever: { r1: number; r2: number } | null = null;
  /** a lever would turn the wheels to `angle` but leaves the battery `mm` too little room */
  let leverShort: { mm: number; angle: number } | null = null;
  let spacer = 0;
  if (lin) {
    // linear actuator: the solved slider travel must fit the stroke (0.3 mm short of its ends); a longer
    // arm needs more of it, a shorter one carries the spacer into the bar sooner. Auto: the arm that
    // turns the wheels furthest without either (the longest of equals: more torque on the knuckles).
    const slideOf = (l: number, deg = c.steering.maxAngle) => sweepSteer(kinOf(l), deg).ext.slide;
    const room = linearTravel(lin) - 0.3;
    const strokeLock = (l: number) => {
      if (slideOf(l) <= room) return c.steering.maxAngle;
      let lo = 0;
      let hi = c.steering.maxAngle;
      for (let i = 0; i < 11; i++) {
        const mid = (lo + hi) / 2;
        if (slideOf(l, mid) > room) hi = mid;
        else lo = mid;
      }
      return lo;
    };
    const lockOf = (l: number) => {
      const s = strokeLock(l);
      const sp = hitsBar(l, s);
      const b = sp ? spacerLock(l) : Infinity;
      return { a: Math.min(s, b), s, b, sp };
    };
    if (manualArm) {
      if (la < laLinMin) ctx.warn('info', `Рычаг кулака ${la} мм удлинён до ${Math.ceil(laLinMin * 2) / 2} мм: короче подставка привода под тягой упирается в балку`, 'steering.armLen');
      la = Math.max(la, Math.ceil(laLinMin * 2) / 2);
    } else {
      // The longest arm whose stroke still reaches the full lock; if its spacer meets the bar sooner, a
      // longer arm: the stroke lock falls with the arm, the spacer's rises, the best is where they meet.
      const LMAX = 26;
      const bisect = (lo: number, hi: number, good: (l: number) => boolean) => {
        for (let i = 0; i < 14; i++) {
          const mid = (lo + hi) / 2;
          if (good(mid)) lo = mid;
          else hi = mid;
        }
        return lo;
      };
      const full = (l: number) => slideOf(l) <= room;
      const lS = !full(laLinMin) ? laLinMin : full(LMAX) ? LMAX : bisect(laLinMin, LMAX, full);
      const k0 = lockOf(lS);
      if (k0.a >= c.steering.maxAngle - 1e-6 || k0.s <= k0.b) la = lS;
      else {
        const spacerShort = (l: number) => { const k = lockOf(l); return k.s > k.b; };
        la = spacerShort(LMAX) ? LMAX : Math.min(LMAX, bisect(lS, LMAX, spacerShort) + 0.01);
      }
      la = Math.floor(la * 100) / 100;
    }
    const lk = lockOf(la);
    linAngle = lk.a;
    linCause = lk.s <= lk.a + 1e-6 ? (lk.sp && lk.b < lk.s + 0.5 ? 'both' : 'stroke') : 'spacer';
    if (lk.sp) spacer = spacerH;
    // Past what the slider turns directly: a lever between slider and rod amplifies the stroke (the
    // actuator moves back off the rod). Its arm: the shortest that keeps the rod (or its spacers) off the
    // beam bar over the whole lock, so it needs the least rod travel; the lever ratio is the least that
    // fits the travel into the stroke (more ratio, less force on the rod).
    if (linAngle < c.steering.maxAngle - 0.01) {
      const r1 = leverR1(linHalfW);
      // the lever post stands r2 behind the rod (the direct pedestal reached only `back` behind it): the
      // battery between it and the drive must still fit
      const podBack = linearCradle(lin, { h: 10, tol, screw: c.print.screw }).back;
      const spanWith = (l: number, r2: number) => Math.min(frontX - l * Math.cos(alpha) - r2 + r1 - podBack, frontX - l * Math.cos(alpha) - r2 - 4) - 4 - (fwd.x1 + 4);
      const spanNeed = batterySpanNeed(c, plateW - 6);
      const r2Max = Math.min(LEVER_R2_MAX, 3 * r1); // past 3:1 the rod gets too little force
      const slideL = (l: number, r2: number, deg = c.steering.maxAngle) => {
        const sw = sweepSteer(leverKin(kinOf(l), r1, r2), deg);
        return sw.ok ? sw.ext.slide : Infinity;
      };
      const clear = (l: number) => !hitsBar(l) || spacerLock(l) >= c.steering.maxAngle;
      let lL = manualArm ? la : 0;
      if (!manualArm) for (let l = 10; l <= 26 && !lL; l += 0.5) if (clear(l)) lL = l;
      // no arm keeps the spacer off the bar all the way: the longest, to as far as its spacer allows
      if (!lL) lL = 26;
      const target = clear(lL) ? c.steering.maxAngle : Math.min(c.steering.maxAngle, Math.floor(spacerLock(lL) * 2) / 2);
      if (target > linAngle + 0.01) {
        let r2 = r2Max;
        let ang = target;
        if (slideL(lL, r2Max, target) > room) {
          let lo = 0;
          let hi = target;
          for (let i = 0; i < 11; i++) {
            const mid = (lo + hi) / 2;
            if (slideL(lL, r2Max, mid) > room) hi = mid;
            else lo = mid;
          }
          ang = lo;
        } else {
          // the actuator (pedestal half width out from its pin) stays 5 mm behind the arm tips' line
          let lo = Math.min(r2Max, r1 + linHalfW + 5);
          let hi = r2Max;
          if (slideL(lL, lo, target) <= room) hi = lo;
          else for (let i = 0; i < 12; i++) {
            const mid = (lo + hi) / 2;
            if (slideL(lL, mid, target) <= room) hi = mid;
            else lo = mid;
          }
          r2 = Math.ceil(hi * 2) / 2;
        }
        const short = spanNeed - spanWith(lL, r2);
        if (short > 0) leverShort = { mm: Math.ceil(short), angle: Math.floor(ang) };
        else if (ang >= c.steering.maxAngle - 0.01 || ang > linAngle + 0.5) {
          lever = { r1, r2 };
          la = lL;
          linAngle = ang;
          linCause = ang < target - 0.01 ? 'lever' : 'spacer';
          spacer = hitsBar(lL, ang) ? spacerH : 0;
        }
      }
    }
  } else if (manualArm) {
    if (hitsBar(la)) spacer = spacerH;
  } else if (hitsBar(la)) {
    let longer = 0;
    for (let l = la + 0.5; l <= 26 && !longer; l += 0.5) if (!hitsBar(l)) longer = l;
    if (longer) la = longer;
    else {
      spacer = spacerH;
      if (spacerLock(la) < c.steering.maxAngle) for (let l = la; l <= 26; l += 0.5) if (spacerLock(l) >= c.steering.maxAngle) { la = l; break; }
    }
  }
  // the plate servo's arm-tip spacers turn with the knuckles: a longer arm keeps them behind the bar to full lock
  if (standing && !wish && plateNeed > 0 && !manualArm && spacerLock(la) < c.steering.maxAngle) {
    for (let l = la; l <= 26; l += 0.5) if (spacerLock(l) >= c.steering.maxAngle) { la = l; break; }
  }
  const arm: [number, number] = [-la * Math.cos(alpha), -la * Math.sin(alpha)];
  const kinBase = (): SteerKin => ({ kL: [frontX, kp], aL: [arm[0], arm[1]], kR: [frontX, -kp], aR: [arm[0], -arm[1]] });
  const kg = { gap, stubLen, arm, armZ: 0 };
  const sv = c.servo;
  // wheel wells first: the beam pad must stay on the plate between them
  const wellIn = addSteerWells(ctx, s, frontX, kp, wi, g.w, R);
  const padDown = R - gap / 2 - tab - zTop;
  const padL = Math.max(14, Math.min(26, c.body.length / 2 - frontX + 5 - 3));
  const padW = Math.max(16, Math.min(2 * kp * 0.55, 2 * (wellIn - 3), plateW - 2 * plateW * 0.16));
  // the fork clearance follows the knuckle arm through the whole steering sweep (big angles)
  const swing = swingOf(la);
  // plate servo standing on the plate (in its mount's window): the rod or links run 0.3 under its horn arm (a
  // stock horn's arm is 2..4 mm over the spline top), lifted there by the arm-tip spacers; the mount lifts
  // the servo the rest (whole mm of spacer). Only while those spacers stay short (≤ 10 mm): a taller servo
  // hangs upside down on a bridge over the plate instead, its horn right over the linkage
  let plateLift = 0;
  let plateStand = false;
  if (standing) {
    const need = Math.max(spacer, plateNeed);
    plateStand = need + (split ? 4 : 0) <= 10;
    if (plateStand) {
      spacer = need;
      plateLift = R + 2 + lw + spacer + stack - plateTop0;
    }
  }
  const lie = lieSplit ? lieAt(la) : null;
  if (lie) spacer = lie.spacer;
  const tieZ = R + 2 + lw + spacer; // tie rod / links on the knuckle arms (on spacers over the bar or up to the horn)
  const hornBot = tieZ + stack + 0.3;
  const splZb = hornBot + 4; // inverted stock horn: hub 4 mm, arm at its bottom
  const legY = sv.bodyW / 2 + 1 + 3;
  let frontBack = FRONT_BEAM_W / 2 + 1; // what holds the kingpins reaches this far behind them
  let wishTravel: ((linkZ: number, innerZ?: number) => void) | null = null;
  let nose = { x: -Infinity, z: Infinity };
  if (wish) {
    const w = addWishbones(ctx, s, { x: frontX, z: R, zTop, clear, kp, gap, r: kingR, la, alpha, linkFront: (y) => linkageFrontX(kinOf(la), c.steering.maxAngle, y, 4.7) - frontX });
    frontBack = w.back + 1;
    wishTravel = w.travel;
    nose = w.nose;
  } else {
    // the fork clearance follows the knuckle arm through the whole steering sweep (big angles)
    const beam = frontBeam({
      kp, gap, tab, r: kingR, padDown, padL, padW, tol, m: c.print.screw, kingpinM: 3, swing,
      // the notch takes the horn hub and its arm root as it swings over the bar
      ...(bridge ? { notch: { halfW: Math.max(sv.splineD / 2 + 2.2 + 1.5, sv.bodyW * 0.42 + 1.5, hornSweepHalfW(sv, la * Math.cos(alpha), sweepSteer(kinOf(la), c.steering.maxAngle).ext.horn, FRONT_BEAM_W + 1) + 0.6), top: hornBot - 0.5 - R }, topHoles: [-legY, legY], topM: c.print.screw } : {}),
    });
    const beamId = printPart(ctx, 'front-beam', 'Передняя балка (C-хабы)', 'steering', beam.node, { note: 'Печать задней гранью на стол: вилки и площадка растут вверх, поддержки не нужны' });
    ctx.place(beamId, beam.toVehicle.then(T().move(frontX, 0, R)), [0, 0, -0.4]);
    beam.holes.forEach(([hx, hy], i) => s.holes.push({ x: frontX + hx, y: hy, m: c.print.screw, seat: beam.tapped[i] || 4, note: 'передняя балка', ...(beam.tapped[i] ? { up: true } : {}) }));
    s.keepouts.push({ x: frontX - beam.barW / 2 + padL / 2, y: 0, w: padL + 4, h: padW + 10 });
  }
  const kl = knuckle(kg, { axleD: c.drive.axleD, tol, kingpinM: 3 });
  const kpl = knucklePrint(kl, kg);
  const kpr = knucklePrint(mirror(kl, 0, 1, 0), kg);
  const klId = printPart(ctx, 'knuckle-l', 'Поворотный кулак левый', 'steering', kpl.node, { note: 'Печать вверх ногами, рычагом на стол (ось шкворня по Z)' });
  const krId = printPart(ctx, 'knuckle-r', 'Поворотный кулак правый', 'steering', kpr.node, { note: 'Печать вверх ногами, рычагом на стол (ось шкворня по Z)' });
  const kli = ctx.place(klId, kpl.toVehicle.then(T().move(frontX, kp, R)), [0, 1, 0]);
  const kri = ctx.place(krId, kpr.toVehicle.then(T().move(frontX, -kp, R)), [0, -1, 0]);
  if (!wish) {
    for (const sy of [1, -1]) ctx.bolt([frontX, sy * kp, R - gap / 2 - tab], [frontX, sy * kp, R + gap / 2 + tab], 3, 'шкворень', { nut: 'lock' });
    // a low beam on a wide plate: the kingpins' nuts and the socket on them get a bay in its edge
    const pinR = screwSpec(3).nutAF / Math.sqrt(3) + 2.2;
    if (R - gap / 2 - tab - screwSpec(3).nutH - 3 < zTop && kp - pinR < plateW / 2) {
      for (const sy of [1, -1]) s.extraCuts.push(move(union(cyl(pinR, 400), move(box(2 * pinR, 200, 400, 'x'), 0, sy > 0 ? 0 : -200, 0)), frontX, sy * kp, 0));
    }
  }
  // stub axles: the stub starts past the kingpin hole (blind bore), so the kingpin screw goes straight through
  const stub0 = knuckleStubStart({ axleD: c.drive.axleD, tol, kingpinM: 3 });
  const stubL = stubLen + 1 + g.w + axleReach(c) - stub0; // to the collar on the wheel's outer face
  const stubId = buyPart(ctx, 'stub-axle', `Полуось Ø${c.drive.axleD}`, 'steering', rodMock(c.drive.axleD, stubL), 'steel');
  const sli = ctx.place(stubId, T().rot(-90, 0, 0).move(frontX, kp + stub0, R));
  const sri = ctx.place(stubId, T().rot(90, 0, 0).move(frontX, -kp - stub0, R));
  // spacers on the arm tips lift the linkage over the beam bar (they turn with the knuckles)
  const spL: number[] = [];
  const spR: number[] = [];
  // split links: the right one lies on the left one at the horn pin, so 4 mm higher on its arm too
  const spRH = spacer + (split ? 4 + 2 * lw : 0);
  for (const [h, sy, out] of [[spacer, 1, spL], [spRH, -1, spR]] as const) {
    if (h <= 0) continue;
    const spId = printPart(ctx, `link-spacer-${h}`, `Проставка тяги ${h} мм`, 'steering', diff(cyl(LINK_SPACER_R, h), holeZ(3.4)), { finish: 'accent', note: 'Втулка на винт рычага кулака под тягой' });
    out.push(ctx.place(spId, T().move(frontX + arm[0], sy * (kp + arm[1]), R + 2), [0, 0, 0.6]));
  }
  if (spacer > 0) {
    ctx.warn('info', plateStand || lieSplit
      ? `${split || lieSplit ? 'Рулевые тяги подняты' : 'Рулевая тяга поднята'} к качалке серво на проставках ${spacer}${split ? `/${spRH}` : ''} мм`
      : `${split ? 'Рулевые тяги подняты' : 'Рулевая тяга поднята'} над балкой на проставках ${spacer}${split ? `/${spRH}` : ''} мм: на полном повороте ${split ? 'они иначе упираются' : 'она иначе упирается'} в неё`);
  }
  ctx.steer.push({ label: 'левое', pivot: [frontX, kp, R], axis: [0, 0, 1], members: [kli, sli, ...spL], wheelAt: { x: frontX, side: 1 }, tip: [frontX + arm[0], kp + arm[1], tieZ] });
  ctx.steer.push({ label: 'правое', pivot: [frontX, -kp, R], axis: [0, 0, 1], members: [kri, sri, ...spR], wheelAt: { x: frontX, side: -1 }, tip: [frontX + arm[0], -kp - arm[1], tieZ] });
  ctx.buy('drivetrain', 'Пруток стальной (полуоси)', `Ø${c.drive.axleD}×${Math.ceil(stubL)} мм`, 2);
  const tipX = frontX + arm[0];
  ctx.dim('Рычаг кулака', [frontX, kp, R + 12], [tipX, kp + arm[1], R + 12]);

  // a link's screw through its spacer into the knuckle's arm, which cuts its thread
  const armLow = R + Math.max(knuckleArm(kg).z0, knuckleArm(kg).top - 8);
  const armBolt = (sy: number, top: number, what: string) => ctx.bolt([tipX, sy * (kp + arm[1]), armLow], [tipX, sy * (kp + arm[1]), top], 3, what);

  let servoZone0: number;
  if (lin) {
    // One-piece tie rod on the arms; the actuator lies across the car, centred, on a pedestal under it
    // and a steel pin from its slider rides in a slot across the rod (the arms' arc moves the rod a
    // little fore and aft). The arm is the longest whose solved slider travel fits the stroke.
    if (linAngle < c.steering.maxAngle - 0.01) {
      const L = Math.round(la * 10) / 10;
      const via = lever ? ` (через рычаг-усилитель ${num(lever.r1)}:${num(lever.r2)} мм)` : '';
      const why = linCause === 'lever'
        ? `даже через рычаг-усилитель ${num(lever!.r1)}:${num(lever!.r2)} мм ход ${lin.stroke} мм кончается при рычаге кулака ${L} мм`
        : linCause === 'spacer'
        ? `дальше проставка тяги на рычаге кулака ${L} мм упирается в балку${via}`
        : `ход ${lin.stroke} мм кончается при рычаге кулака ${L} мм${linCause === 'both' ? ', а короче рычагу проставка тяги упирается в балку' : ''}`;
      // a longer actuator lies longer across the car, into the knuckles' swing: past ~30° the lever or the servo
      const room4lever = leverShort ? ` Рычаг-усилитель дал бы ±${leverShort.angle}°, но с ним не помещается аккумулятор: нужно ещё ${leverShort.mm} мм базы.` : '';
      ctx.warnKeyed('linear-lock', 'warn', `Линейный привод поворачивает колёса только на ±${Math.floor(linAngle)}°: ${why}.${room4lever} Уменьшите угол, возьмите привод с большим ходом (он длиннее и должен поместиться между кулаками) или поставьте серво над балкой — оно поворачивает до ±45°`, 'steering.maxAngle', ...(leverShort ? ['body.wheelbase'] : []), 'steering.kind', 'linear.stroke', 'steering.armLen');
    }
    const tie = alignX([tipX, -kp - arm[1], tieZ], [tipX, kp + arm[1], tieZ]);
    const TL = Math.round(tie.len);
    // direct: the slider pin in the rod's cross slot, the actuator centred under the rod (its pin off the
    // centre by the mid-stroke offset). Lever: the actuator r2 − r1 behind the rod, shifted so its pin rests
    // on the centre line under the lever slot; the lever's own pin rides in the rod's slot
    const pinY = lever ? 0 : linearMid(lin);
    const xs = lever ? tipX - lever.r2 + lever.r1 : tipX;
    const xp = lever ? tipX - lever.r2 : tipX;
    const yAct = lever ? -linearMid(lin) : 0;
    const kin0: SteerKin = { ...kinBase(), tie: { inst: [] }, slider: { inst: [], x: xs, y0: pinY, at: tie.len / 2 + pinY, travel: linearTravel(lin) - 0.3 } };
    const kin: SteerKin = lever ? { ...kin0, slider: { ...kin0.slider!, lever: { inst: [], pivot: [xp, 0], r2: lever.r2 } } } : kin0;
    if (linearTravel(lin) < lin.stroke / 2 - 0.05) {
      ctx.warn('warn', `Ход ${lin.stroke} мм не помещается в корпус актуатора (${lin.len} мм, из них мотор ${lin.motorL} мм): ползун упрётся в стенку на ±${linearTravel(lin).toFixed(1)} мм — сверьте размеры`, 'linear.len', 'linear.stroke');
    }
    // the arms' arcs carry the rod one way (forward) under the pin whichever way the wheels turn: the cross slot
    // runs from the pin's rest to its solved offset, 0.3 mm play each end, in a narrow rim instead of a disc
    const sw = sweepSteer(kin, c.steering.maxAngle);
    const lo = Math.floor((sw.ext.acrossLo - 0.3) * 10) / 10;
    const hi = Math.ceil((sw.ext.acrossHi + 0.3) * 10) / 10;
    const slot = Math.round((hi - lo) * 10) / 10;
    const pinD = lin.pinD;
    const rodPinD = lever ? 2 : pinD;
    const rimR = Math.max(3.5, (rodPinD + 0.3) / 2 + 2.2);
    const tieNode = link(tie.len, { eyeR: 4.5, hole: 3.4, t: 4, w: 7, mid: { r: rimR, hole: rodPinD + 0.3, slot, across: true, at: tie.len / 2 + pinY, off: (lo + hi) / 2, frame: true } });
    const tieId = printPart(ctx, `tie-rod-${TL}-x-s${slot}`, `Рулевая тяга ${TL} мм (цельная)`, 'steering', tieNode, { finish: 'accent', note: `Печать плашмя; поперечный паз под штифт ${lever ? 'рычага' : 'ползуна'}` });
    kin.tie!.inst.push(ctx.place(tieId, tie.tf, [0, 0, 1]));
    ctx.kin = kin;
    // the actuator lies along Y (rot Z 90: its X becomes vehicle Y, its +Y the vehicle -X), slider top 0.6 under
    // the rod (or the lever, itself 0.4 under the rod)
    const leverBot = tieZ - 0.4 - LEVER_T;
    const seat = (lever ? leverBot : tieZ) - 0.6 - lin.h;
    const cr = linearCradle(lin, { h: seat - zTop + 0.8, tol, screw: c.print.screw });
    const place = T().rot(0, 0, 90).move(xs, yAct, 0);
    if (seat - zTop < 2) {
      ctx.warn('error', `Линейный привод (высота ${lin.h} мм) не помещается между плитой и рулевой тягой — больше колёса или меньше клиренс`, 'wheels.d', 'body.clearance');
    } else {
      const crId = printPart(ctx, 'linear-cradle', `Подставка актуатора ${lin.name}`, 'steering', cr.node, { note: 'Печать как стоит; актуатор на двух саморезах в гнездо сверху' });
      ctx.place(crId, place.then(T().move(0, 0, zTop)), [0, 0, 1]);
      for (const [hx, hy] of cr.holes) s.holes.push({ x: xs - hy, y: yAct + hx, m: c.print.screw, seat: 3, note: 'подставка актуатора' });
    }
    const actId = buyPart(ctx, 'linear-actuator', lin.name, 'steering', linearMock(lin), 'servo', `ход ${lin.stroke} мм`);
    ctx.place(actId, place.then(T().move(0, 0, seat)), [0, 0, 2]);
    // the slider travels with its pin along the lead screw (posed by the linkage)
    const slId = buyPart(ctx, 'linear-slider', 'Ползун актуатора', 'steering', linearSliderMock(lin), 'dark', 'в комплекте актуатора');
    kin.slider!.inst.push(ctx.place(slId, place.then(T().move(0, 0, seat)), [0, 0, 2]));
    // through the rod's slot (0.5 over it), or up the lever's slot ending 0.2 under its top: the rod's rim
    // passes over it
    const pinL = lever ? Math.floor(leverBot + LEVER_T - 0.2 - (seat + lin.h - 2.5)) : Math.ceil(tieZ + 4.5 - (seat + lin.h - 2.5));
    const pinId = buyPart(ctx, `slider-pin-${pinL}`, `Штифт ползуна Ø${pinD}`, 'steering', rodMock(pinD, pinL), 'steel');
    kin.slider!.inst.push(ctx.place(pinId, T().move(xs, pinY, seat + lin.h - 2.5), [0, 0, 1.4]));
    let leverIds: string[] = [];
    if (lever) {
      // the slider pin slides out along the lever slot as it turns (r1/cos φ)
      const along = sw.ext.along;
      const lslot = Math.round((along + 0.6) * 10) / 10;
      const lv = link(lever.r2, { eyeR: 4, hole: 2.4, hole2: 1.9, t: LEVER_T, w: 6, mid: { r: Math.max(3, (pinD + 0.3) / 2 + 1.8), hole: pinD + 0.3, slot: lslot, at: lever.r1 + along / 2, frame: true } });
      const lvId = printPart(ctx, `steer-lever-${lever.r1}-${lever.r2}`, `Рычаг-усилитель руля ${num(lever.r1)}:${num(lever.r2)} мм`, 'steering', lv, { finish: 'accent', note: `Печать плашмя; ось — винт M2 в стойку, паз под штифт ползуна в ${lever.r1} мм от оси, штифт Ø2 в тягу в ${lever.r2} мм` });
      kin.slider!.lever!.inst.push(ctx.place(lvId, T().move(xp, 0, leverBot), [0, 0, 1.2]));
      const vpL = Math.ceil(LEVER_T + 0.4 + 4 + 0.5);
      const vpId = buyPart(ctx, `lever-pin-${vpL}`, 'Штифт рычага Ø2', 'steering', rodMock(2, vpL), 'steel');
      kin.slider!.lever!.inst.push(ctx.place(vpId, T().move(tipX, 0, leverBot), [0, 0, 1.4]));
      // the pivot: a post on the plate, an M2 screw through the lever eye into it
      const postH = Math.round((leverBot - 0.3 - zTop) * 10) / 10;
      const ppId = printPart(ctx, `lever-post-${postH}`, `Стойка рычага ${postH} мм`, 'steering', deckPost(postH, 2), { note: 'Снизу винт M2 через плиту, сверху винт M2 — ось рычага (с шайбой)' });
      ctx.place(ppId, T().move(xp, 0, zTop), [0, 0, 1]);
      s.holes.push({ x: xp, y: 0, m: 2, up: true, note: 'стойка рычага снизу через плиту' });
      s.keepouts.push({ x: xp, y: 0, w: 2 * LEVER_POST_R + 4, h: 2 * LEVER_POST_R + 4 });
      ctx.bolt([xp, 0, zTop + postH - 6], [xp, 0, leverBot + LEVER_T + 0.3], 2, 'ось рычага-усилителя', { note: 'ось рычага-усилителя, с шайбой' });
      ctx.buy('hardware', 'Штифт стальной', `Ø2×${vpL}`, 1, undefined, 'рычаг → тяга');
      leverIds = [lvId, vpId];
      ctx.warn('info', `Ход ползуна ${lin.stroke} мм усилен рычагом ${num(lever.r1)}:${num(lever.r2)} мм: тяга ходит в ${(lever.r2 / lever.r1).toFixed(1).replace('.', ',')} раза дальше ползуна, усилие на ней во столько же раз меньше`, 'steering.maxAngle');
    }
    ctx.buy('electronics', 'Линейный шаговый привод', `${lin.name}: ${lin.len}×${lin.frameW} мм, ${lin.voltage} В, ${lin.ohm} Ом, 2 фазы${lin.approx ? ' (размеры примерные — сверьте)' : ''}`, 1);
    ctx.buy('electronics', 'Драйвер шагового двигателя', 'DRV8833 или TB6612 (2 фазы, 5 В)', 1, undefined, 'для линейного привода руля');
    ctx.buy('hardware', 'Штифт стальной', `Ø${pinD}×${pinL}`, 1, undefined, 'ползун → тяга');
    ctx.buy('hardware', 'Саморез', `M${lin.holeD}×4`, 2, undefined, 'актуатор к подставке');
    for (const sy of [1, -1]) armBolt(sy, tieZ + 4, 'рулевая тяга к кулаку');
    ctx.linkage.push(tieId, pinId, slId, ...leverIds);
    s.keepouts.push({ x: xs - (cr.back - linHalfW) / 2, y: yAct, w: linHalfW + cr.back + 4, h: lin.len + 8 });
    servoZone0 = Math.min(xs - cr.back, lever ? xp - 4 : Infinity) - 4;
  } else {
    // Servo driven: over the beam it hangs upside down on a bridge with its spline on the kingpin line, the
    // horn (as long as the arm) pointing back like the arms; on the plate it stands behind the beam on a
    // mount, the horn pointing forward at the rod centre. The rod or links lie just under the horn arm.
    let hornLen = bridge ? la * Math.cos(alpha) : plateHorn(la);
    // a standing servo's mount keeps 1 mm behind the beam's back face: if it must, the horn grows (the servo
    // moves back). Its body reaches forward under a rod (the shortest footprint), back under split links
    const fwdBody = onPlate && plateStand && !split;
    if (onPlate && plateStand) {
      const off = sv.bodyL / 2 - sv.shaftX;
      const xMax = frontX - frontBack - (fwdBody ? off : -off) - servoMount(sv, { tol, screw: c.print.screw, lift: plateLift }).baseL / 2;
      hornLen = Math.max(hornLen, tipX - xMax);
    }
    const xh = bridge ? frontX : tipX - hornLen; // the spline
    let hornInst: number;
    let hornId: string;
    const servoFrom = ctx.instances.length; // what is placed from here to the horn moves with the servo
    // lying servo: the horn's turn about X, the rod's tab and the horn pin's length
    let hornAbout: { z0: number; pinZ: number } | undefined;
    let tabSpec: { top: number; z0: number; z1: number; slotW: number } | undefined;
    let pinLen = 10;
    let tabX = 0; // the front face of a lying servo's horn arm
    const svId = buyPart(ctx, 'servo', sv.name, 'steering', servoMock(sv), 'servo', `${sv.torque} кг·см`);
    ctx.buy('electronics', 'Сервопривод', `${sv.name}, ${sv.torque} кг·см, ${sv.bodyL}×${sv.bodyW} мм`, 1);
    if (bridge) {
      const svX = frontX - (sv.bodyL / 2 - sv.shaftX); // body behind the spline
      const earZ = splZb + sv.shaftTopZ - sv.flangeZ;
      const barTop = R + gap / 2 + tab;
      const br = servoBridge(sv, { tol, screw: c.print.screw, drop: earZ - barTop, legX: frontX - svX });
      const brId = printPart(ctx, 'servo-mount', `Мост серво ${sv.name}`, 'steering', br.node, { note: 'Печать крышей вниз; две ножки на винтах в балку' });
      ctx.place(brId, br.toVehicle.then(T().move(svX, 0, earZ)), [0, 0, 1.6]);
      for (const sy of [-1, 1]) ctx.bolt([frontX, sy * br.legY, barTop - 10], [frontX, sy * br.legY, earZ + 3], c.print.screw, 'мост серво к балке');
      earBolts(ctx, sv, T().rot(0, 180, 0).move(svX, 0, splZb + sv.shaftTopZ), 6, 'серво к мосту');
      ctx.place(svId, T().rot(0, 180, 0).move(svX, 0, splZb + sv.shaftTopZ), [0, 0, 2]);
      hornId = buyPart(ctx, 'servo-horn', 'Качалка серво', 'steering', hornMock(sv, hornLen), 'dark');
      hornInst = ctx.place(hornId, T().rot(0, 180, 0).move(frontX, 0, splZb), [0, 0, 1.4]);
      servoZone0 = svX - br.L / 2 - 4;
    } else if (lying) {
      // lying on its side behind the rod: spline forward on the centre line, the body across the car to the
      // left or right; the horn points up and swings across in a vertical plane. Its pin, an M2 screw along
      // the car (head behind the horn arm, a nut in front of it), rides in a vertical slot of a tab on the
      // rod's middle and slides along itself as the arms' arcs carry the rod back or forth
      // (on wishbones: two links hang on that pin instead, their eyes side by side in front of the horn arm)
      const side = c.steering.servoOrient === 'side-right' ? -1 : 1;
      if (lie) hornLen = lie.horn;
      const sw0 = sweepSteer(kinOf(la), c.steering.maxAngle);
      const thMax = (sw0.ext.horn * Math.PI) / 180;
      const travel = Math.max(-sw0.ext.acrossLo, sw0.ext.acrossHi, 0);
      const tabT = 7; // the rod's width: the pin's bearing length in the tab
      const pinR = 1;
      const xArm = lie ? tipX - eyeT - 1.5 * eyeGap : tipX - tabT / 2 - travel - 0.4 - screwSpec(2).nutH; // the horn arm's front face, the pin's nut on it
      const xSp = xArm - 4; // the spline top (the horn's hub is 4 mm, its arm face on top)
      const x0 = xSp - sv.shaftTopZ; // the servo's bottom face
      // at full lock the pin's slot keeps 1.2 mm of rod under it: the servo is lifted on a pad if it must
      const pinLow = (lift: number) => zTop + lift + sv.bodyW / 2 + hornLen * Math.cos(thMax);
      let lift = lie ? lie.lift : Math.max(0, tieZ + 1.2 + pinR + 0.3 - pinLow(0));
      if (lift > 0 && lift < 3) lift = 3;
      const cr = servoCradleSide(sv, { tol, screw: c.print.screw, lift });
      lift = cr.lift;
      const shaftZ = zTop + lift + sv.bodyW / 2;
      const yc = side * (sv.bodyL / 2 - sv.shaftX); // the body's centre: the spline on the car's centre line
      // servo length -> across (to the body's side), width -> up, spline -> forward
      const turn = side > 0 ? T().rot(90, 0, 0).rot(0, 0, 90) : T().rot(-90, 0, 0).rot(0, 0, -90);
      ctx.place(svId, turn.move(x0, yc, shaftZ), [0, 0, 2]);
      const crId = printPart(ctx, `servo-cradle${lift > 0 ? `-${Math.round(lift * 10) / 10}` : ''}`, `Ложемент серво ${sv.name} (на боку)`, 'steering', cr.node, { note: 'Печать основанием на стол; серво лежит на боку, уши на винтах в стойки' });
      ctx.place(crId, T().move(x0, yc, zTop), [0, 0, 1]);
      for (const [hx, hy] of cr.baseHoles) s.holes.push({ x: x0 + hx, y: yc + hy, m: c.print.screw, seat: 3, note: 'ложемент серво' });
      earBolts(ctx, sv, turn.move(x0, yc, shaftZ), 5, 'серво к ложементу');
      hornId = buyPart(ctx, 'servo-horn', 'Качалка серво', 'steering', hornMock(sv, hornLen), 'dark');
      // the stock horn's hub along +X, its arm up
      hornInst = ctx.place(hornId, T().rot(0, -90, 0).rot(0, 0, 180).move(xSp, 0, shaftZ), [1.4, 0, 0]);
      hornAbout = { z0: shaftZ, pinZ: shaftZ + hornLen };
      tabX = xArm;
      if (!lie) tabSpec = { top: shaftZ + hornLen + pinR + 0.3 + 2.6 - tieZ, z0: pinLow(lift) - tieZ, z1: shaftZ + hornLen - tieZ, slotW: 2 * pinR + 0.4 };
      pinLen = lie ? 2 + 2 * eyeT + 3 * eyeGap + 2 : tipX + tabT / 2 - xArm + 2 + travel + 1;
      servoZone0 = x0 + cr.x0 - 4;
      s.keepouts.push({ x: x0 + (cr.x0 + sv.shaftTopZ + 4) / 2, y: yc, w: sv.shaftTopZ + 4 - cr.x0 + 4, h: 2 * cr.halfW + 4 });
      ctx.warn('info', `Серво лежит на боку ${side > 0 ? 'корпусом влево' : 'корпусом вправо'}: ${Math.round(lift + sv.bodyW)} мм над плитой${lift > 0 ? ` (на подставке ${Math.round(lift)} мм — ${lie ? 'качалка вровень с рычагами кулаков' : 'штифт качалки остаётся над тягой'})` : ''}. Качалка ${Math.round(hornLen)} мм вверх, ${lie ? 'на её штифте две тяги к кулакам' : 'её штифт ходит в вертикальном пазу стойки на тяге'} (±${Math.round(sw0.ext.horn)}° серво)`);
    } else if (!plateStand) {
      // hanging upside down on a bridge over the plate, the spline at the body's front end: legs beside the
      // body behind the spline (clear of the horn's forward swing) and at its rear end
      const svX = xh - (sv.bodyL / 2 - sv.shaftX);
      const earZ = splZb + sv.shaftTopZ - sv.flangeZ;
      const L = sv.flangeL + 8;
      const legF = sv.bodyL / 2 - sv.shaftX - 6.5;
      const legR = -(L / 2 - 5);
      const legXs = legF - legR >= 11 ? [legF, legR] : [legR];
      const br = servoBridge(sv, { tol, screw: c.print.screw, drop: earZ - zTop, legX: legXs, legTap: true });
      const brId = printPart(ctx, 'servo-mount', `Мост серво ${sv.name}`, 'steering', br.node, { note: `Печать крышей вниз; ${legXs.length * 2} ножки на винтах снизу через плиту` });
      ctx.place(brId, br.toVehicle.then(T().move(svX, 0, earZ)), [0, 0, 1.6]);
      for (const lx of legXs) for (const sy of [-1, 1]) s.holes.push({ x: svX + lx, y: sy * br.legY, m: c.print.screw, up: true, note: 'мост серво снизу через плиту' });
      earBolts(ctx, sv, T().rot(0, 180, 0).move(svX, 0, splZb + sv.shaftTopZ), 6, 'серво к мосту');
      ctx.place(svId, T().rot(0, 180, 0).move(svX, 0, splZb + sv.shaftTopZ), [0, 0, 2]);
      hornId = buyPart(ctx, 'servo-horn', 'Качалка серво', 'steering', hornMock(sv, hornLen), 'dark');
      // the stock horn turned so its arm points forward, at the rod
      hornInst = ctx.place(hornId, T().rot(0, 180, 0).rot(0, 0, 180).move(xh, 0, splZb), [0, 0, 1.4]);
      servoZone0 = svX - L / 2 - 4;
      s.keepouts.push({ x: svX + (Math.min(...legXs) + Math.max(...legXs)) / 2, y: 0, w: Math.max(...legXs) - Math.min(...legXs) + 14, h: 2 * br.legY + 10 });
      ctx.warn('info', `Серво на плите висит качалкой вниз на мосту: стоя ${split ? 'тяги пришлось' : 'тягу пришлось'} бы поднимать к качалке на проставках больше 10 мм`);
    } else {
      // standing, bottom `plateLift` up. The rod passes over the body's top (1.9 mm): the body reaches
      // forward under it from the spline (servo as modelled: the spline at its rear end); the lower of two
      // split links would meet the top, so there the body goes back (turned 180° about Z) and the horn is
      // long enough to keep the links' pin ahead of it
      const svX = xh + (fwdBody ? 1 : -1) * (sv.bodyL / 2 - sv.shaftX);
      const svZ = zTop + plateLift;
      const turn = fwdBody ? T() : T().rot(0, 0, 180);
      ctx.place(svId, turn.move(svX, 0, svZ), [0, 0, 2]);
      const mnt = servoMount(sv, { tol, screw: c.print.screw, lift: plateLift });
      const mntId = printPart(ctx, `servo-stand-${Math.round(plateLift * 10) / 10}`, `Стойка серво ${sv.name}`, 'steering', mnt.node, { note: 'Печать основанием на стол; серво стоит между башнями, уши на винтах сверху' });
      ctx.place(mntId, (fwdBody ? T() : T().rot(0, 0, 180)).move(svX, 0, zTop), [0, 0, 1]);
      for (const [hx, hy] of mnt.baseHoles) s.holes.push({ x: svX + (fwdBody ? hx : -hx), y: fwdBody ? hy : -hy, m: c.print.screw, seat: 3, note: 'стойка серво' });
      earBolts(ctx, sv, turn.move(svX, 0, svZ), 8, 'серво к стойке');
      hornId = buyPart(ctx, 'servo-horn', 'Качалка серво', 'steering', hornMock(sv, hornLen), 'dark');
      hornInst = ctx.place(hornId, T().move(xh, 0, svZ + sv.shaftTopZ), [0, 0, 1.4]);
      servoZone0 = Math.min(svX - sv.bodyL / 2, svX - mnt.baseL / 2, xh - sv.splineD / 2 - 2.2) - 4;
      s.keepouts.push({ x: svX, y: 0, w: mnt.baseL + 4, h: mnt.baseW + 4 });
      if (hornLen > la * Math.cos(alpha) + 0.5) ctx.warn('info', `Качалка ${Math.round(hornLen)} мм длиннее рычага кулака ${Math.round(la)} мм: серво поворачивается меньше колёс${gainP > 1.01 ? ` (±${c.steering.maxAngle}° колёс при ≤ ±${servoThrow}° серво)` : ''}`);
    }
    {
      const inst = Array.from({ length: hornInst - servoFrom + 1 }, (_, k) => servoFrom + k);
      const m = ctx.instances[inst.find((k) => ctx.instances[k].part === svId)!].m;
      const at: [number, number] = [m[12], m[13]];
      if (bridge) ctx.block('servo', inst, at, { x0: at[0], x1: at[0], y0: at[1], y1: at[1] });
      else {
        // a longer arm takes the rod back and the servo with it; one ahead of the rod also grows its horn as much
        const perMm = -(lying ? 1 : 2) * Math.cos(alpha);
        const x = (len: number) => at[0] + (len - la) * perMm;
        ctx.block('servo', inst, at, { x0: x(ARM_DRAG.max), x1: x(ARM_DRAG.min), y0: lying ? -Math.abs(at[1]) : at[1], y1: lying ? Math.abs(at[1]) : at[1] }, c.steering.armLen > 0, { len: la, perMm });
      }
    }
    if (hornLen > 28) ctx.warn('warn', `Качалка серво ${Math.round(hornLen)} мм — длиннее стандартных: ${bridge ? 'укоротите рычаги кулаков (меньше база)' : 'уменьшите угол поворота или возьмите удлинитель качалки'}`, ...(bridge ? [] : ['steering.maxAngle']));
    const horn = hornAbout
      ? { inst: [hornInst], pivot: [tipX, 0] as [number, number], pin: [tipX, 0] as [number, number], aboutX: hornAbout }
      : { inst: [hornInst], pivot: [xh, 0] as [number, number], pin: [tipX, 0] as [number, number] };
    if (lie && hornAbout) {
      // two links from the horn pin to the arm tips, side by side along the pin, on spacers of one height
      const zPin = hornAbout.pinZ;
      const zEnd = tieZ + HORN_LINK_R;
      const hx = (eyeT + eyeGap) / 2;
      const kin: SteerKin = { ...kinBase(), horn, links: [] };
      for (const [to, dx] of [[1, -hx], [-1, hx]] as const) {
        const ln = alignX([tipX + dx, 0, zPin], [tipX, to * (kp + arm[1]), zEnd]);
        const L = Math.round(ln.len);
        const id = c.make.links === 'print'
          ? printPart(ctx, `horn-link-${L}`, `Рулевая тяга ${L} мм`, 'steering', hornLink(ln.len, { t: eyeT, pin: 2.4, screw: 3.4 }), { finish: 'accent', note: 'Печать плашмя; стоячий глазок — на винт M2 качалки, плоский — на винт M3 кулака' })
          : buyPart(ctx, `horn-link-${L}`, 'Рулевая тяга', 'steering', rodEndMock(ln.len, { t: 4, z0: -HORN_LINK_R, holes: [2.4, 3.4], stand: eyeT }), 'steel');
        if (c.make.links === 'buy') ctx.buy('drivetrain', 'Тяга M3 с шаровыми наконечниками', `${L} мм`, 1);
        kin.links!.push({ inst: ctx.place(id, ln.tf, [0, to * 0.4, 1]), to, z: zEnd, hx: dx });
        ctx.linkage.push(id);
      }
      if (washers) ctx.buy('hardware', 'Шайба M3 (DIN 125)', '3,2×7×0,5', 2 * washers, undefined, 'под глазки рулевых тяг на кулаках: они качаются вместе с подвеской');
      ctx.buy('hardware', 'Шайба M2 (DIN 125)', '2,2×5×0,3', 3 * Math.round(eyeGap / 0.3), undefined, 'между качалкой и глазками рулевых тяг');
      if (wishTravel) ctx.after.push(() => wishTravel(zEnd, zPin));
      ctx.kin = kin;
      const xBack = tipX - eyeT - 1.5 * eyeGap - 2; // the back of the horn's arm
      ctx.bolt([xBack + 2 + 2 * eyeT + 3 * eyeGap, 0, zPin], [xBack, 0, zPin], 2, 'ось тяг на качалке', { nut: 'lock', note: 'ось тяг на качалке: головка за качалкой, гайка спереди' });
      for (const sy of [1, -1]) armBolt(sy, tieZ + 4 + lw, 'рулевая тяга к кулаку');
      if (lie.over > 0.5) ctx.warn('warn', `Качалка лежащего серво на ${Math.round(lie.over)} мм выше рычагов кулаков (проставки уже 10 мм): тяги идут под уклон, и колёса сильнее подруливают на ходу подвески — колёса больше или клиренс меньше`, 'wheels.d', 'body.clearance');
    } else if (split) {
      // two links from the horn pin to the arm tips, flat, each on its own screw: the left one under the right
      const kin: SteerKin = { ...kinBase(), horn, links: [] };
      for (const [to, z] of [[1, tieZ], [-1, tieZ + 4 + 2 * lw]] as const) {
        const ln = alignX([tipX, 0, z], [tipX, to * (kp + arm[1]), z]);
        const L = Math.round(ln.len);
        const id = c.make.links === 'print'
          ? printPart(ctx, `steer-link-${L}`, `Рулевая тяга ${L} мм`, 'steering', link(ln.len, { eyeR: 4.5, hole: 2.4, hole2: 3.4, t: 4, w: 7, tilt: wish }), { finish: 'accent', note: 'Печать плашмя; у качалки — винт M2, у кулака — M3' })
          : buyPart(ctx, `steer-link-${L}`, 'Рулевая тяга', 'steering', rodEndMock(ln.len, { t: 4, z0: 0, holes: [2.4, 3.4] }), 'steel');
        if (c.make.links === 'buy') ctx.buy('drivetrain', 'Тяга M3 с шаровыми наконечниками', `${L} мм`, 1);
        kin.links!.push({ inst: ctx.place(id, ln.tf, [0, to * 0.4, 1]), to });
        ctx.linkage.push(id);
      }
      if (washers) ctx.buy('hardware', 'Шайба M3 (DIN 125)', '3,2×7×0,5', 4 * washers, undefined, 'под глазки рулевых тяг: они качаются вместе с подвеской');
      if (wishTravel) ctx.after.push(() => wishTravel(tieZ + 2));
      ctx.kin = kin;
      ctx.bolt([tipX, 0, tieZ], [tipX, 0, hornBot + 2], 2, 'ось тяг на качалке', { nut: 'lock', note: 'ось тяг на качалке, гайка снизу' });
      armBolt(1, tieZ + 4 + lw, 'левая тяга к кулаку');
      armBolt(-1, tieZ + 8 + 3 * lw, 'правая тяга к кулаку');
    } else {
      const tie = alignX([tipX, -kp - arm[1], tieZ], [tipX, kp + arm[1], tieZ]);
      const TL = Math.round(tie.len);
      let tieNode: S3;
      let tieName: string;
      let note: string;
      if (bridge) {
        // the horn pin's circle and the rod centre's path part with Ackermann: the slot along the rod takes the solved slide
        const kin0: SteerKin = { ...kinBase(), tie: { inst: [] }, horn, hornOnRod: true };
        const slot = Math.max(1.2, Math.round((2 * sweepSteer(kin0, c.steering.maxAngle).ext.along + 0.6) * 10) / 10);
        tieNode = link(tie.len, { eyeR: 4.5, hole: 3.4, t: 4, w: 7, mid: { r: Math.max(5, slot / 2 + 1.2 + 2), hole: 2.4, slot } });
        tieName = `tie-rod-${TL}${slot > 1.2 ? `-s${slot}` : ''}`;
        note = 'Печать плашмя; в центре паз под штифт качалки';
      } else if (tabSpec) {
        tieNode = link(tie.len, { eyeR: 4.5, hole: 3.4, t: 4, w: 7, tab: tabSpec });
        tieName = `tie-rod-${TL}-tab-${Math.round(tabSpec.top * 10) / 10}`;
        note = 'Печать плашмя; стойка посередине растёт вверх, в ней вертикальный паз под штифт качалки';
      } else {
        // the horn pin swings back as it turns, the rod centre comes forward: a slot across the rod takes both
        const kin0: SteerKin = { ...kinBase(), tie: { inst: [] }, horn, hornAcross: kp + arm[1] };
        const sw = sweepSteer(kin0, c.steering.maxAngle);
        const lo = Math.floor((sw.ext.acrossLo - 0.3) * 10) / 10;
        const hi = Math.ceil((sw.ext.acrossHi + 0.3) * 10) / 10;
        const slot = Math.round((hi - lo) * 10) / 10;
        tieNode = link(tie.len, { eyeR: 4.5, hole: 3.4, t: 4, w: 7, mid: { r: 3.5, hole: 2.4, slot, across: true, at: tie.len / 2, off: (lo + hi) / 2, frame: true } });
        tieName = `tie-rod-${TL}-x-s${slot}`;
        note = 'Печать плашмя; поперечный паз под штифт качалки';
      }
      // always printed: no bought rod has the slot for the horn's pin
      const tieId = printPart(ctx, tieName, `Рулевая тяга ${TL} мм (цельная)`, 'steering', tieNode, { finish: 'accent', note });
      const kin: SteerKin = { ...kinBase(), tie: { inst: [] }, horn, ...(bridge ? { hornOnRod: true } : { hornAcross: kp + arm[1] }) };
      kin.tie!.inst.push(ctx.place(tieId, tie.tf, [0, 0, 1]));
      ctx.kin = kin;
      ctx.linkage.push(tieId);
      if (tabSpec && hornAbout) {
        // clamped to the horn's arm by its nut, the end rides in the tab's slot
        const xFace = tabX;
        ctx.bolt([xFace, 0, hornAbout.pinZ], [xFace - 2, 0, hornAbout.pinZ], 2, 'штифт качалки', { pin: true, nut: 'plain', len: stockScrew(pinLen), note: 'штифт качалки: гайка на качалке, конец ходит в пазу стойки тяги' });
      } else ctx.bolt([tipX, 0, tieZ - 0.5], [tipX, 0, hornBot + 2], 2, 'штифт качалки', { pin: true, note: 'штифт качалки в паз тяги' });
      for (const sy of [1, -1]) armBolt(sy, tieZ + 4, 'рулевая тяга к кулаку');
    }
    ctx.linkage.push(hornId);
  }
  if (bridge && c.steering.maxAngle > 50) ctx.warn('warn', `Серво над балкой поворачивает колёса на свой угол (обычно ±50°), а задано ±${c.steering.maxAngle}°: поставьте серво на плиту — его качалка удлинится и даст больший угол`, 'steering.servoMount', 'steering.maxAngle');
  // the linkage must close all the way to full lock (a link or rod through dead centre jams)
  if (ctx.kin) {
    const sw = sweepSteer(ctx.kin, c.steering.maxAngle);
    if (!sw.ok) ctx.warn('error', `Рулевые тяги заклинивают на ${Math.floor(Math.min(sw.left, sw.right))}° из ±${c.steering.maxAngle}° (мёртвая точка рычагов): уменьшите угол поворота или выключите Аккерман`, 'steering.maxAngle', 'steering.ackermann');
  }
  // links and tie rods pull the arms through dead centre past ~90° minus the Ackermann toe
  const deadMargin = 90 - (alpha * 180) / Math.PI - c.steering.maxAngle;
  if (deadMargin < 15) ctx.warn('warn', `Рычаг кулака близко к мёртвой точке на ${c.steering.maxAngle}° (запас ${Math.round(deadMargin)}°): уменьшите угол или выключите Аккерман`, 'steering.maxAngle', 'steering.ackermann');

  // ---- payload between motor zone and servo zone
  // (by hand anywhere from the tail to the front tyres at full lock)
  addPayload(ctx, s, fwd.x1 + 4, servoZone0, zTop, plateW - 6, 'centre', { x0: fwd.x0, x1: fwd.x1, top: fwd.top }, false, { x0: -c.body.length / 2 + 6, x1: Math.max(servoZone0 + 4, frontX - R - 6) });

  // ---- bumpers (under the plate nose/tail) + plate; the front one stays inside the steered tyres' sweep
  if (c.body.bumpers) {
    const xb = c.body.length / 2 + 6;
    const room = (x0: number, x1: number) => steerSweepInnerY(x0, x1, frontX, kp, wi - kp + g.w / 2, R, g.w, c.steering.maxAngle + 2) - 3;
    addBumpers(ctx, c.body.length / 2, -c.body.length / 2, clear, plateW, true, s, undefined, room, clear + 8 > nose.z ? { f: nose.x + 1 - xb } : {});
  }
  const plate = diff(
    chassisPlate({ L: c.body.length, W: plateW, t, r: 8, pattern: c.body.lightening, holes: s.holes.map((h) => ({ ...h })), keepouts: s.keepouts, tol, noseTaper: plateW * 0.16, wings: rearWings }),
    ...s.extraCuts.map((cut) => move(cut, 0, 0, -clear)),
  );
  const axleZones: [number, number][] = [...[frontX, rearX].map((x): [number, number] => [x - 30, x + 30]), ...rearWings.map((w): [number, number] => [w.x - w.len / 2 - 1, w.x + w.len / 2 + 1])];
  const span = 2 * Math.max(0, ...rearWings.map((w) => w.halfW));
  for (const pid of printFlat(ctx, 'chassis-plate', 'Плита шасси', 'chassis', plate, { L: c.body.length, W: plateW, t, holesX: s.holes.map((h) => h.x), avoid: axleZones, span }, { note: 'Заполнение 30–40 %, 4 периметра' })) ctx.place(pid, T().move(0, 0, clear), [0, 0, -0.6]);
  ctx.boltPlate(s.holes, clear, t, 'плита шасси');
  ctx.dim('Колёсная база', [rearX, ht + g.w / 2 + 8, 0.5], [frontX, ht + g.w / 2 + 8, 0.5]);
  ctx.dim('Клиренс днища', [0, -plateW / 2 - 4, 0], [0, -plateW / 2 - 4, clear]);
  ctx.stats.gearRatio = fwd.ratio * (c.motor.gearbox?.ratio ?? 1);
}

/**
 * A pair of coil-overs `len` between the eyes extended, `ride` as it stands: one bought shock, or a printed
 * body and the bought rod with its spring. Each piece comes with its place from the lower eye, axis up.
 */
function shockParts(ctx: Ctx, len: number, ride: number, sp: SpringSpec, neck = 0): { id: string; tf: Tf }[] {
  const at = ride < len - 0.5 ? ` (под весом ${Math.round(ride)})` : '';
  if (ctx.cfg.make.shocks !== 'print') {
    ctx.buy('drivetrain', 'Амортизатор масляный', `${len} мм, пружина ${sp.name}`, 2);
    return [{ id: buyPart(ctx, `shock-${ride}`, `Амортизатор ${len} мм${at}`, 'suspension', shockMock(ride, sp, Math.max(sp.od - 2 * sp.wireD - 1, 7), neck), 'alu'), tf: T() }];
  }
  ctx.buy('drivetrain', 'Пружина', `${sp.name}: проволока ${sp.wireD}, Ø${sp.od}×${sp.freeLen}`, 2);
  ctx.buy('drivetrain', 'Шток амортизатора', `пруток Ø3×${Math.round(len * 0.8)} с ушком M3 и тарелкой пружины`, 2);
  return [
    { id: printPart(ctx, `shock-${len}`, `Амортизатор ${len} мм (корпус)`, 'suspension', printedShockBody(len, sp, neck), { note: 'Печать стоя на ушке, с полями (brim); пружина и шток M3 покупные' }), tf: T().move(0, 0, -SHOCK_FOOT) },
    { id: buyPart(ctx, `shock-rod-${ride}`, 'Шток амортизатора с пружиной', 'suspension', shockRodMock(ride, sp, neck), 'steel'), tf: T() },
  ];
}

/**
 * Independent front suspension in place of the front beam (see parts/wishbone.ts): bulkhead and shock
 * tower on the plate, two arms, a C-hub and a coil-over per side. `x`, `z`: the front axle. Returns how
 * far behind the axle it reaches, its foremost low point, and `travel` to record the suspension travel once the wheels are on.
 */
function addWishbones(ctx: Ctx, s: Surface, o: { x: number; z: number; zTop: number; clear: number; kp: number; gap: number; r: number; la: number; alpha: number; linkFront: (yMax: number) => number }): { back: number; nose: { x: number; z: number }; travel: (linkZ: number, innerZ?: number) => void } {
  const c = ctx.cfg;
  const tol = c.print.tol;
  const sp = c.suspension.spring;
  const g = wishGeom({ kp: o.kp, gap: o.gap, r: o.r, la: o.la, alpha: o.alpha, maxAngle: c.steering.maxAngle, linkFront: o.linkFront, baseZ: o.zTop - o.z, travel: c.suspension.travel, spring: sp });
  if (g.arm < WISH_MIN_ARM) {
    ctx.warn('error', `Нижний рычаг подвески ${Math.round(g.arm)} мм: короче ${WISH_MIN_ARM} мм подвеска не работает — расширьте колею хотя бы на ${Math.ceil(2 * (WISH_MIN_ARM - g.arm))} мм или возьмите шину уже`, 'body.track', 'wheels.w', 'suspension.front');
  }
  const at = T().move(o.x, 0, o.z);
  const sides = [1, -1] as const;
  const pair = (id: string, name: string, p: { node: S3; tf: Tf }, note: string, explode: [number, number, number]): number[] => sides.map((side) => {
    const q = side > 0 ? p : wishMirror(p);
    const pid = printPart(ctx, `${id}-${side > 0 ? 'l' : 'r'}`, `${name} ${side > 0 ? 'левый' : 'правый'}`, 'suspension', q.node, { note });
    return ctx.place(pid, q.tf.then(at), [explode[0], side * explode[1], explode[2]]);
  });
  const hubs = pair('wish-hub', 'C-хаб', wishHub(g, { tol, kingpinM: 3 }), 'Печать передней гранью на стол: слои вдоль нагрузки от шкворня, без поддержек', [0, 0.7, 0]);
  const lows = pair('wish-arm-low', 'Рычаг нижний', wishArm(g, 'low', { tol }), 'Печать плашмя, 4 периметра; ось в наружном конце режет резьбу в заднем ушке', [0, 0.4, -0.3]);
  const ups = pair('wish-arm-up', 'Рычаг верхний', wishArm(g, 'up', { tol }), 'Печать плашмя, 4 периметра', [0, 0.4, 0.5]);

  // ---- bulkhead and tower
  const bh = wishBulkhead(g, { tol, screw: c.print.screw });
  ctx.place(printPart(ctx, 'wish-bulkhead', 'Блок рычагов', 'suspension', bh.node, { note: 'Печать подошвой на стол, 4 периметра, заполнение 40 %; оси рычагов вкручиваются в заднюю стенку' }), bh.tf.then(at), [0, 0, 0.3]);
  for (const h of bh.holes) s.holes.push({ x: o.x + h.x, y: h.y, m: c.print.screw, seat: h.up ? 9 : 3.5, note: 'блок рычагов', ...(h.up ? { up: true } : {}) });
  s.keepouts.push({ x: o.x + (bh.foot.x0 + bh.foot.x1) / 2, y: 0, w: bh.foot.x1 - bh.foot.x0 + 2, h: 2 * bh.foot.halfW + 2 });
  const tw = wishTower(g, bh.bolts, { tol });
  // it stands right on the plate: no head of a bumper's screw under it
  s.keepouts.push({ x: o.x + g.towerX - TOWER_T / 2, y: 0, w: TOWER_T + 1, h: 2 * (g.lowIn[0] + 5.5) });
  ctx.place(printPart(ctx, 'wish-tower', 'Стойка амортизаторов', 'suspension', tw.node, { note: 'Печать плашмя, бобышками вверх' }), tw.tf.then(at), [0.8, 0, 0.3]);

  // ---- pins and screws: hinge pins of the arms, tower screws, kingpins
  const V = (x: number, y: number, z: number): [number, number, number] => [o.x + x, y, o.z + z];
  const pinIn = buyPart(ctx, 'wish-pin-in', `Ось рычага M3×${WISH_PIN_IN}`, 'suspension', rodMock(3, WISH_PIN_IN - 0.3), 'steel');
  const pinOut = buyPart(ctx, 'wish-pin-out', `Ось рычага M3×${WISH_PIN_OUT}`, 'suspension', rodMock(3, WISH_PIN_OUT - 0.3), 'steel');
  const outer: [number[], number[]] = [[], []];
  for (const side of sides) for (const [inn, out] of [[g.lowIn, g.lowOut], [g.upIn, g.upOut]] as const) {
    ctx.place(pinIn, T().rot(0, 90, 0).move(...V(g.towerX - WISH_PIN_IN, side * inn[0], inn[1])), [1.2, 0, 0]);
    ctx.bolt(V(g.towerX - WISH_PIN_IN, side * inn[0], inn[1]), V(g.towerX, side * inn[0], inn[1]), 3, 'ось рычага подвески', { csk: true, len: WISH_PIN_IN, drawn: [pinIn], note: 'оси рычагов у блока' });
    outer[side > 0 ? 0 : 1].push(ctx.place(pinOut, T().rot(0, 90, 0).move(...V(g.x1 - WISH_PIN_OUT, side * out[0], out[1])), [1.2, side * 0.4, 0]));
    ctx.bolt(V(g.x1 - WISH_PIN_OUT, side * out[0], out[1]), V(g.x1, side * out[0], out[1]), 3, 'ось C-хаба', { csk: true, len: WISH_PIN_OUT, drawn: [pinOut], note: 'оси рычагов у C-хабов' });
  }
  const threaded = ['wish-bulkhead', 'wish-arm-low-l', 'wish-arm-low-r', 'wish-arm-up-l', 'wish-arm-up-r'];
  ctx.allow(pinIn, ...threaded); // the thread cut in the rear wall / rear ear
  ctx.allow(pinOut, ...threaded);
  for (const z of bh.bolts) ctx.bolt(V(g.towerX - 14, 0, z), V(g.towerX, 0, z), 3, 'стойка к блоку', { csk: true, note: 'стойка амортизаторов к блоку' });
  const kpL = stockScrew(o.gap + 2 * WISH_TAB + screwSpec(3).nutH + lockNutExtra(3) + 0.5);
  const kpId = buyPart(ctx, 'wish-kingpin', `Шкворень M3×${kpL}`, 'suspension', screwMock(3, kpL), 'steel');
  const kpNut = buyPart(ctx, 'wish-kingpin-nut', 'Гайка шкворня M3', 'suspension', nutMock(3), 'steel');
  ctx.allow(kpId, kpNut);
  const kpTop = o.gap / 2 + WISH_TAB;
  sides.forEach((side, i) => {
    const y = side * o.kp;
    ctx.bolt(V(0, y, -kpTop), V(0, y, kpTop), 3, 'шкворень', { nut: 'lock', len: kpL, drawn: [kpId, kpNut] });
    outer[i].push(ctx.place(kpId, T().move(...V(0, y, kpTop - kpL)), [0, side * 0.7, 1]), ctx.place(kpNut, T().rot(180, 0, 0).move(...V(0, y, -kpTop)), [0, side * 0.7, -0.6]));
  });

  // ---- coil-overs in front of the tower
  const ride = Math.round(g.shock.ride * 10) / 10;
  const shock = shockParts(ctx, g.shock.len, ride, sp, SHOCK_NECK);
  const shocks = sides.map((side) => {
    // the eyes' bores run along the car, the rod leans in to the tower
    const lean = Math.atan2(g.shock.low[0] - g.shock.top[0], g.shock.top[1] - g.shock.low[1]);
    const tf = T().rot(0, 0, 90).then(T().rot((side * lean * 180) / Math.PI, 0, 0)).then(T().move(...V(g.shockX, side * g.shock.low[0], g.shock.low[1])));
    return shock.map((p) => ctx.place(p.id, p.tf.then(tf), [0.8, side * 0.3, 0.6]));
  });
  const shockScrew = buyPart(ctx, 'wish-shock-screw', 'Винт амортизатора M3×16', 'suspension', screwMock(3, 16), 'steel');
  ctx.allow(shockScrew, ...shock.map((p) => p.id), 'wish-tower', ...threaded);
  const xh = g.shockX + 2 + 0.2;
  const feet: [number[], number[]] = [[], []];
  sides.forEach((side, i) => {
    for (const [sy, sz] of [g.shock.top, g.shock.low]) ctx.bolt(V(xh - 16, side * sy, sz), V(xh, side * sy, sz), 3, 'амортизатор', { len: 16, drawn: [shockScrew] });
    ctx.place(shockScrew, T().move(0, 0, -16).rot(0, 90, 0).move(...V(xh, side * g.shock.top[0], g.shock.top[1])), [1.4, 0, 0.3]);
    feet[i].push(ctx.place(shockScrew, T().move(0, 0, -16).rot(0, 90, 0).move(...V(xh, side * g.shock.low[0], g.shock.low[1])), [1.4, side * 0.3, 0]));
  });

  // ---- the plate opens under the arms where they would touch it at full droop
  const dropAng = wishPose(g, -g.droop).low;
  const reach = c.body.width / 2;
  const free = (y: number) => o.z + g.lowIn[1] + (y - g.lowIn[0]) * Math.tan(dropAng) - 3.5 / Math.cos(dropAng) - 0.6 - o.zTop;
  let y0 = 0;
  for (let y = g.lowIn[0] - 5; y <= reach && !y0; y += 0.5) if (free(y) < 0) y0 = y;
  const xa = o.x + g.x0 - 1;
  const xb = o.x + g.shockX + sp.od / 2 + 1.5;
  // (and no screw goes in from above under them)
  for (const side of sides) {
    s.keepouts.push({ x: (xa + xb) / 2, y: side * (bh.foot.halfW + 100), w: xb - xa + 2, h: 200 });
    if (y0) s.extraCuts.push(move(box(xb - xa, 200, 400, 'z'), xa, side > 0 ? y0 : -y0 - 200, 0));
  }
  // the steering arms swing behind them and sink with the wheels
  if (o.z - o.gap / 2 - 1.15 * g.droop - 0.6 < o.zTop) {
    const yk = o.kp - o.la * Math.sin(Math.min(Math.PI / 2, o.alpha + (c.steering.maxAngle * Math.PI) / 180)) - 6;
    const x0 = o.x - o.la - 6;
    for (const side of sides) {
      s.extraCuts.push(move(box(xa - x0 + 0.01, 200, 400, 'z'), x0, side > 0 ? yk : -yk - 200, 0));
      s.keepouts.push({ x: (x0 + xa) / 2, y: side * (yk + 100), w: xa - x0 + 2, h: 202 });
    }
  }
  const over = o.x + bh.foot.x1 - c.body.length / 2;
  if (over > 0.01) ctx.warn('error', `Блок рычагов свисает с переднего края плиты на ${Math.ceil(over)} мм: длина шасси нужна хотя бы ${Math.ceil(c.body.length + 2 * over)} мм`, 'body.length', 'body.wheelbase');
  if (g.short > 0.5) ctx.warn('warn', `Ход подвески ${Math.floor(g.bump + g.droop)} мм вместо ${c.suspension.travel}: амортизатор ${g.shock.len} мм сжимается только на ${Math.round(shockStroke(sp))} мм — пружина длиннее или ход меньше`, 'suspension.travel', 'suspension.spring.freeLen');
  ctx.dim('Нижний рычаг', V(g.x1 + 2, g.lowIn[0], g.lowIn[1]), V(g.x1 + 2, g.lowOut[0], g.lowOut[1]));

  const travel = (linkZ: number, innerZ = linkZ) => {
    // full bump and full droop of both wheels: everything that moves with them
    for (const [dz, label] of [[g.bump, 'Подвеска сжата'], [-g.droop, 'Подвеска вывешена']] as const) {
      if (Math.abs(dz) < 0.5) continue;
      const moves: [number, Mat4][] = [];
      sides.forEach((side, i) => {
        const mv = wishMoves(g, dz, o.x, o.z, side);
        // the wheel end: knuckle, stub, spacers, wheel
        const wheelEnd = ctx.steer.filter((q) => Math.sign(q.pivot[1]) === side).flatMap((q) => q.members);
        moves.push([lows[i], mv.low], [feet[i][0], mv.low], [ups[i], mv.up]);
        for (const k of shocks[i]) moves.push([k, mv.shock]);
        for (const k of [hubs[i], ...outer[i], ...wheelEnd]) moves.push([k, mv.hub]);
        // the link tilts on the horn's pin after its knuckle's arm
        const tip = ctx.steer.find((q) => Math.sign(q.pivot[1]) === side)?.tip;
        const ln = ctx.kin?.links?.find((q) => q.to === side);
        if (tip && ln) {
          const to = apply(mv.hub, tip);
          const m = ctx.instances[ln.inst].m;
          moves.push([ln.inst, rotationAbout([m[12], m[13], m[14]], [1, 0, 0], (side * Math.atan2(to[2] - tip[2], Math.abs(to[1])) * 180) / Math.PI)]);
        }
      });
      ctx.poses.push({ label: `${label} (${dz > 0 ? '+' : '−'}${Math.round(Math.abs(dz))} мм)`, moves });
    }
    const link = { tipY: o.kp - o.la * Math.sin(o.alpha), linkZ: linkZ - o.z, innerZ: innerZ - o.z, armX: o.la * Math.cos(o.alpha) };
    const toe = Math.max(Math.abs(bumpSteer(g, g.bump, link)), Math.abs(bumpSteer(g, -g.droop, link)));
    const txt = `Подвеска на двойных рычагах: ход +${Math.round(g.bump)} / −${Math.round(g.droop)} мм, колёса подруливают на нём до ${toe.toFixed(1).replace('.', ',')}°`;
    if (toe > 4) ctx.warn('warn', `${txt} — уменьшите клиренс (рычаги лягут ровнее) или ход`, 'body.clearance', 'suspension.travel');
    else ctx.warn('info', txt);
  };
  // the shocks and their screws hang ahead of the plate: how far out, how low at full droop
  const nose = { x: o.x + Math.max(g.shockX + sp.od / 2 + 0.6, xh + 3.2), z: o.z + alongArm(g.lowIn, dropAng, g.shock.at)[1] - 4 };
  return { back: -bh.foot.x0, nose, travel };
}

/**
 * Front and rear bumpers. With `under` the tabs bolt to the underside of a
 * plate whose bottom is at zBase (holes go into `s`). With `frame` two upright lugs slide between the side
 * plates and bolt through them, or (ladder frame) two flat tongues go into the rail channels, their screws from
 * above through the top flange (`flange` thick) into nuts in the tongues; the bumper base is at zBase and its
 * back edge at xf / xr.
 * `frontRoom`: the half-width the steered tyres leave ahead between two X. `reach`: how far something low
 * under the nose / behind the tail stands past the bar's back edge (negative: short of it).
 * On springs (body.bumperMount) the same tabs or lugs belong to wave springs, the bar plugs onto their ends.
 */
function addBumpers(ctx: Ctx, xf: number, xr: number, zBase: number, W: number, under: boolean, s?: Surface, frame?: { lugs?: BumperLugs; tongue?: RailTongue; flange?: number }, frontRoom: (x0: number, x1: number) => number = () => Infinity, reach: { f?: number; r?: number } = {}): void {
  const c = ctx.cfg;
  const depth = 18;
  const m = c.print.screw;
  const { lugs, tongue } = frame ?? {};
  const off = frame ? 0 : 6;
  const raw = [reach.f ?? -Infinity, reach.r ?? -Infinity];
  const offF = off + Math.max(0, raw[0]);
  const offR = off + Math.max(0, raw[1]);
  const bw = Math.min(W * 0.9, 140);
  const z = under ? zBase - 3 : zBase;
  // a front bumper narrowed to stay clear of the steered tyres becomes its own part
  const narrow = (half: number) => Math.max(Math.min(bw, 2 * half), Math.min(bw, 40));
  const wave: Wave = { n: c.body.bumperWaves, t: c.body.bumperWaveT, a: 9 };
  let sprung = c.body.bumperMount === 'spring';
  if (sprung) {
    const reachOut = SPRING_WALL + waveLen(wave) + blockLen(m);
    /** Where a spring starts: 1 mm past the plate's end (a rail's), or past what stands out there. */
    const start = (k: 0 | 1) => (frame ? 0 : Math.max(1 - off, Math.min(0, raw[k])));
    const sf = start(0);
    // the bar as it stands and pushed in; beside the springs the tyres turn too
    const barX = xf + offF + sf + reachOut - depth / 2 - BUMPER_SKIN;
    const beside = frontRoom(xf + offF + sf, barX + 1);
    const bwF = narrow(frontRoom(barX - waveTravel(wave), barX + depth / 2 + BUMPER_SKIN + 1));
    const swing = Math.min(wave.a, (Math.min(beside, bwF / 2) - 0.5 - wave.t) / 2);
    if (swing < 5) {
      ctx.warn('warn', 'Пружинам переднего бампера нет места между колёсами: бамперы закреплены жёстко', 'body.bumperMount', 'steering.maxAngle', 'body.track');
      sprung = false;
    } else {
      wave.a = Math.floor(swing * 10) / 10;
      const outer = wave.a + wave.t / 2;
      const cheek = SPRING_W / 2 + SOCKET_WALL + 1;
      const made = new Map<string, string>();
      const part = (id: string, name: string, key: unknown, node: () => S3, note: string) => {
        const k = JSON.stringify(key);
        const old = made.get(k);
        if (old) return old;
        const got = printPart(ctx, id, name, 'chassis', node(), { finish: 'accent', note });
        made.set(k, got);
        return got;
      };
      let springs = 0;
      // the rear first: a front one of the same shape is the same part
      for (const end of [1, 0] as const) {
        const f = end === 0;
        const xe = f ? xf : xr;
        const sx = f ? 1 : -1;
        const o = f ? offF : offR;
        const w = frame ? Math.max(bw, 2 * ((lugs?.y ?? tongue!.holeY) + cheek)) : f ? bwF : bw;
        const holes = frame || !s ? null : bumperHoles(ctx, s, xe, sx, w, depth, o);
        const at0 = lugs ? lugs.y : tongue ? tongue.holeY : Math.abs(holes?.[0]?.[1] ?? Math.min(w * 0.5, W - 20) / 2);
        // the waves stand in line with the screws, unless they would meet in the middle or stand out past the bar
        const y = frame ? at0 : Math.max(outer + 0.4, Math.min(at0, w / 2 - cheek, (f ? beside : Infinity) - outer));
        const x0 = start(end);
        const plug = bumperSocket({ y, back: bumperBack(w, depth), skin: BUMPER_SKIN, m, tol: c.print.tol });
        const tail = f ? '-front' : '';
        const which = f ? ' передний' : '';
        const barId = part(`bumper${tail}`, f && w < bw - 0.5 ? 'Бампер передний (уже: колёса поворачиваются)' : `Бампер${which}`, ['bar', w, y],
          () => bumper({ W: w, depth, h: BUMPER_H, tabSpan: 0, m, tol: c.print.tol, sockets: y }), 'Печать верхом на стол, гнёздами вверх; держится на пружинах двумя винтами сверху');
        const tf = (x: number, yy: number, zz: number, flip = false) => (flip ? T().rot(180, 0, 0) : T()).move(x, yy, zz).then(f ? T() : T().rot(0, 0, 180)).move(xe + sx * o, 0, 0);
        ctx.place(barId, tf(x0 + reachOut - plug.front, 0, z + BUMPER_H, true), [sx, 0, 0]);
        if (holes && !holes.length) continue; // nothing to bolt to (said above)
        const note = `Сменная: винт в бампере и ${lugs ? 'винты борта' : tongue ? 'по два винта в лонжеронах' : 'винт под плитой'}. Печать плашмя, стенки сплошные; лучше PETG`;
        const single = !!lugs || (!tongue && holes!.length === 1 && Math.abs(y - at0) < 0.01);
        const foot = (ys: number[]): SpringFoot => (lugs ? { lug: lugs } : tongue ? { tongue } : { tabs: holes!.flatMap(([hx, hy]) => (single ? [[hx - x0, 0]] : hy ? ys.map((q) => [hx - x0, Math.sign(q) * hy]) : [[hx - x0, 0]]) as [number, number][]) });
        const at = single ? [0] : [-y, y];
        const spId = part(`bumper-spring${tail}`, single ? `Пружина бампера${f ? ' переднего' : ''}` : `Пружина бампера${f ? ' переднего' : ''}, двойная`, ['spring', at, foot(at), wave],
          () => bumperSpring({ wave, at, foot: foot(at), m, tol: c.print.tol }), note);
        for (const yy of single ? [-y, y] : [0]) ctx.place(spId, tf(x0, yy, z), [sx * 0.5, 0, 0]);
        const xs = x0 + reachOut - blockLen(m) / 2;
        for (const yy of [-y, y]) ctx.bolt([xe + sx * (o + xs), yy, z], [xe + sx * (o + xs), yy, z + BUMPER_H], m, 'бампер к пружине', { nut: 'plain', trap: true, len: SOCKET_SCREW, note: 'бамперы к пружинам: сверху, в гайку внутри пружины' });
        springs += 2;
      }
      if (springs) {
        const q = waveCalc(wave, c.print.material);
        const nm = (v: number, d = 1) => v.toFixed(d).replace('.', ',');
        ctx.warn('info', `Пружины бампера: волна ${nm(wave.t)} мм, жёсткость ≈${nm(2 * q.k)} Н/мм на бампер (две пружины), ход ≈${nm(q.travel)} мм, дальше витки смыкаются и удар идёт в раму`);
        if (q.strain > q.limit * 1.05) {
          // the strain at full travel does not depend on the number of waves: only on the wall and the plastic
          const petg = waveCalc(wave, 'PETG');
          const fix = [c.print.material !== 'PETG' && petg.strain <= petg.limit * 1.05 ? 'печатайте пружины из PETG' : '', wave.t > 1.2 ? 'сделайте волну тоньше' : ''].filter(Boolean).join(' или ');
          ctx.warn('warn', `Пружины бампера из ${c.print.material} могут треснуть при полном сжатии: стенка растягивается на ≈${nm(100 * q.strain)} %, пластик держит ≈${nm(100 * q.limit, 0)} % — ${fix}`, 'body.bumperWaveT', 'print.material');
        }
      }
    }
  }
  if (!sprung) {
    const bwF = narrow(frontRoom(xf + off - 1, xf + off + 16));
    // under a plate: where each bumper's tabs bolt on (bumper-local x, |y|), clear of what stands on the plate
    const holesF = under && s ? bumperHoles(ctx, s, xf, 1, bwF, depth, offF) : null;
    const holesR = under && s ? bumperHoles(ctx, s, xr, -1, bw, depth, offR) : null;
    const make = (bw: number, id: string, name: string, holes: [number, number][] | null) => {
      const tabSpan = Math.min(bw * 0.5, W - 20);
      const node = bumper({ W: bw, depth, h: BUMPER_H, tabSpan, m, tol: c.print.tol, ...(frame ? { lugs, tongue } : {}), ...(holes ? { holes } : {}) });
      return printPart(ctx, id, name, 'chassis', node, { finish: 'accent', note: lugs ? 'PETG/TPU; ушами между бортами, винты снаружи через борт' : tongue ? 'PETG/TPU; гайки вдавить в языки снизу, языки — в концы лонжеронов, винты сверху через полку' : 'PETG/TPU' });
    };
    const rear = make(bw, 'bumper', 'Бампер', holesR);
    const sameHoles = JSON.stringify(holesF) === JSON.stringify(holesR);
    const front = bwF < bw - 0.5
      ? make(Math.round(bwF), 'bumper-front', 'Бампер передний (уже: колёса поворачиваются)', holesF)
      : sameHoles ? rear : make(bw, 'bumper-front', 'Бампер передний', holesF);
    ctx.place(front, T().move(xf + offF, 0, z), [1, 0, 0]);
    ctx.place(rear, T().rot(0, 0, 180).move(xr - offR, 0, z), [-1, 0, 0]);
  }
  if (tongue) {
    const top = z + tongue.t + (frame!.flange ?? 0);
    for (const [xe, sx] of [[xf, 1], [xr, -1]] as const) for (const hx of tongue.holesX) for (const sy of [-1, 1]) {
      ctx.bolt([xe + sx * hx, sy * tongue.holeY, z], [xe + sx * hx, sy * tongue.holeY, top], m, 'бампер к лонжерону', { nut: 'plain', trap: true, note: 'бамперы к лонжеронам: сверху, в гайки в языках бампера' });
    }
  }
}

/**
 * Screw pair (bumper-local x, |y|) for the tabs of a bumper under the plate end at `xe` (`sx` = +1
 * front, −1 rear), and their holes in `s`. A spot is good on each side when a screw of a part on the
 * plate already goes through there (it then clamps the tab too: one screw for both) or nothing stands
 * over it; and the tab, from 5 mm past the hole into the bar, covers no other screw. Closest to the
 * end first, then the default spot 11 mm in.
 */
function bumperHoles(ctx: Ctx, s: Surface, xe: number, sx: 1 | -1, bw: number, depth: number, off = 6): [number, number][] {
  const c = ctx.cfg;
  const m = c.print.screw;
  const sp = screwSpec(m);
  const back = xe + sx * off; // the bar's back face
  const yMax = Math.min(bw / 2 - 6, Math.min(bw * 0.5, c.body.width - 20) / 2 + 12);
  // a screw already through the plate there (down into a nut, or up from below into a post) clamps the tab too
  const own = (x: number, y: number) => s.holes.find((h) => Math.hypot(h.x - x, h.y - y) < 0.3 && h.m === m && !h.below);
  const free = (x: number, y: number) =>
    s.holes.every((h) => Math.hypot(h.x - x, h.y - y) > sp.headD + 1) &&
    s.keepouts.every((k) => Math.abs(x - k.x) > k.w / 2 + sp.headD / 2 + 0.5 || Math.abs(y - k.y) > k.h / 2 + sp.headD / 2 + 0.5);
  const tabClear = (x: number, y: number) =>
    s.holes.every((h) => Math.hypot(h.x - x, h.y - y) < 0.3 || sx * (h.x - x) < -5 - sp.nutAF / 2 - 0.5 || sx * (h.x - back) > 0 || Math.abs(h.y - y) > 6 + sp.nutAF / 2 + 0.5);
  const sideOk = (x: number, y: number) => (!!own(x, y) || free(x, y)) && tabClear(x, y);
  const y0 = Math.min(bw * 0.5, c.body.width - 20) / 2;
  // within the bumper's depth first, then longer tabs reaching further under the plate (up to 12 mm more)
  const cands: [number, number][] = [];
  for (const [d0, d1] of [[5, depth], [depth + 0.01, depth + 12]] as const) {
    const shared: [number, number][] = [];
    for (const h of s.holes) {
      const inX = sx * (xe - h.x);
      if (h.m === m && !h.below && inX >= d0 && inX <= d1 && Math.abs(h.y) >= 6 && Math.abs(h.y) <= yMax) shared.push([h.x, Math.abs(h.y)]);
    }
    shared.sort((a, b) => sx * (b[0] - a[0]));
    cands.push(...shared);
    // the default spread first, then narrower, then wider (beside what stands in the middle of the plate)
    const ys: number[] = [];
    for (let y = y0; y >= 6; y -= 2) ys.push(y);
    for (let y = y0 + 2; y <= yMax; y += 2) ys.push(y);
    for (let d = Math.max(11, Math.ceil(d0)); d <= d1; d += 1) for (const y of ys) cands.push([xe - sx * d, y]);
  }
  const pick = cands.find(([x, y]) => sideOk(x, y) && sideOk(x, -y));
  // no room beside a part in the middle: one tab under the two screws that hold it from below
  const mid = s.holes.filter((h) => h.up && !h.below && h.m === m && Math.abs(h.y) < 0.1 && sx * (xe - h.x) >= 5 && sx * (xe - h.x) <= depth + 20);
  if (!pick && mid.length > 1) {
    for (const h of mid) {
      h.below = 3;
      h.note = `${h.note ? h.note + ' + ' : ''}бампер`;
    }
    return mid.map((h) => [sx * (h.x - back), 0]);
  }
  if (!pick) {
    // no tabs rather than tabs over another part's nut
    ctx.warn('warn', `${sx > 0 ? 'Передний' : 'Задний'} бампер: под концом плиты нет места для винтов — всё занято деталями на плите; бампер без крепления`, 'body.length', 'body.bumpers');
    return [];
  }
  const [x, y] = pick;
  for (const yy of [-y, y]) {
    const h = own(x, yy);
    if (h) {
      h.below = 3;
      h.note = `${h.note ? h.note + ' + ' : ''}бампер`;
    } else s.holes.push({ x, y: yy, m, seat: 0, below: 3, note: 'бамперы' });
  }
  return [[sx * (x - back), y]];
}

/**
 * Wheel wells: cut the plate where the steered tyre sweeps (± max angle + 4°
 * about its kingpin) so it can turn; keep the lightening pattern away.
 */
/**
 * Innermost |y| the plan footprint of a steered tyre (centre `cx` outboard of the kingpin at
 * (x, kp), diameter 2R, width w) reaches within x0…x1 while it turns ±maxA. Infinity if it never
 * enters that band.
 */
function steerSweepInnerY(x0: number, x1: number, x: number, kp: number, cx: number, R: number, w: number, maxA: number): number {
  let yIn = Infinity;
  const outline: [number, number][] = [];
  for (let u = -R; u <= R + 0.01; u += 1) outline.push([u, cx - w / 2], [u, cx + w / 2]);
  for (let v = cx - w / 2; v <= cx + w / 2 + 0.01; v += 1) outline.push([-R, v], [R, v]);
  for (let a = -maxA; a <= maxA + 0.01; a += 1) {
    const rad = (a * Math.PI) / 180;
    const ca = Math.cos(rad);
    const sa = Math.sin(rad);
    for (const [u, v] of outline) {
      const px = x + u * ca - v * sa;
      if (px >= x0 && px <= x1) yIn = Math.min(yIn, kp + u * sa + v * ca);
    }
  }
  return yIn;
}

function addSteerWells(ctx: Ctx, s: Surface, x: number, kp: number, wi: number, w: number, R: number): number {
  const maxA = ctx.cfg.steering.maxAngle + 4;
  const cx = wi - kp + w / 2; // tyre centre from the kingpin, along Y
  let yIn = Infinity;
  for (const side of [1, -1] as const) {
    const boxes: S3[] = [];
    for (let a = -maxA; a <= maxA + 0.01; a += 2) {
      boxes.push(move(rotate(move(box(2 * R + 6, w + 6, 400, true), 0, cx, 0), 0, 0, a), 0, 0, 0));
      const rad = (a * Math.PI) / 180;
      for (const [px, py] of [[-R - 3, cx - w / 2 - 3], [R + 3, cx - w / 2 - 3]]) yIn = Math.min(yIn, px * Math.sin(rad) * -1 + py * Math.cos(rad));
    }
    const well = union(...boxes);
    s.extraCuts.push(side > 0 ? move(well, x, kp, 0) : move(mirror(well, 0, 1, 0), x, -kp, 0));
  }
  const inner = kp + yIn; // innermost swept point, vehicle Y (left side)
  for (const side of [1, -1]) s.keepouts.push({ x, y: side * (inner + 200), w: 2 * R + 14, h: 400 + 12 });
  return inner;
}

// ------------------------------------------------------------------ solid-axle trucks (truck / crawler)

/**
 * Where the bumpers' screws go through the rails' top flanges, |x|: `end` is the rail's end. Holes that are there
 * already (a spring hanger's, drilled through both flanges) are used again; a new one keeps off them.
 */
function tongueScrews(end: number, holes: { x: number; m: number }[], m: number): number[] {
  const sp = screwSpec(m);
  const last = end - 1 - sp.clearance / 2 - 1.6;
  const there = holes.map((h) => ({ x: Math.abs(h.x), m: h.m }));
  // at both ends of the rail: the bumpers are alike
  const both = there.filter((h) => h.m >= m - 0.01 && h.m < m + 0.6 && h.x > end - 20.5 && h.x <= last + 0.5 && holes.filter((q) => Math.abs(Math.abs(q.x) - h.x) < 0.01).length > 1).map((h) => h.x);
  const own: number[] = [];
  for (let x = last; x > end - 21; x -= 0.5) if (there.every((h) => Math.abs(h.x - x) >= (sp.clearance + screwSpec(h.m).clearance) / 2 + 1.6)) own.push(x);
  const apart = Math.max(8, sp.headD + 2);
  let best: [number, number] | null = null;
  let score = -Infinity;
  const all = [...both, ...own];
  for (const a of all) for (const b of all) {
    if (b - a < apart) continue;
    // as few new holes as there can be, then a base of 9 mm or so near the end
    const v = 20 * (Number(both.includes(a)) + Number(both.includes(b))) - Math.abs(b - a - 9) - 0.5 * (last - b);
    if (v > score) [score, best] = [v, [a, b]];
  }
  return best ?? all.slice(0, 1);
}

function buildSolidAxle(ctx: Ctx): void {
  const c = ctx.cfg;
  const tol = c.print.tol;
  const g = wheelGeom(c);
  const R = g.R;
  const wb = c.body.wheelbase;
  const ht = c.body.track / 2;
  const d = c.drive;
  const b = axleBearing(c);
  const { bevelM, bevelFace } = gearSizes(c);
  const ringR = gearOuterR(bevelM, d.ring);
  const wi = ht - g.w / 2;
  const gwR = wheelGeom(wheelsOf(c, true)).w; // the rear tyres may be wider (wheels.wRear)
  const htR = trackOf(c, true) / 2; const wiR = htR - gwR / 2; // rear axle
  const t = c.body.thickness;
  const railT = 3;
  const railH = Math.max(16, Math.min(26, wb * 0.08));
  const W = c.body.width;
  const railY = W / 2 - railT / 2;
  const frontDriven = d.layout === 'awd' || d.layout === 'fwd';
  const rearDriven = d.layout !== 'fwd';
  // a driven steered axle turns its wheels through a joint on the kingpin axis
  // printed: a U-joint (yoke, block, yoke) whose stub yoke runs in the knuckle like a bushing journal
  const printJoint = frontDriven && c.make.driveshafts === 'print';
  const ujK = uJoint(d.axleD);
  // opt-in double cardan: a centre yoke on the kingpin between two crosses; the knuckle's chamber reaches
  // as far as the centre yoke, its height stays the crosses' own
  const cyK = printJoint && d.knuckleJoint === 'double' ? ujCentreYoke(ujK, tol, c.steering.maxAngle) : undefined;
  // kingpin to the bend pin on either shaft
  const ujS = cyK ? cyK.s : ujK.off / 2;
  const jointR = frontDriven ? (printJoint ? (cyK ? cyK.reach : ujK.rb) : jointRadius(d.axleD)) : 0;
  const jointH = cyK ? ujK.rb : jointR;
  const journal = printJoint ? { r: ujK.hubR + 0.25 + tol / 2, len: ujS + ujK.e + ujK.hubL - 0.5 } : undefined;
  // kingpin this far inboard of the wheel: the knuckle boss must end before the wheel's hub insert
  const kpIn = journal ? Math.max(7, journal.len - g.hubInnerZ + 2.5) : 7;
  // ... and the housing end clears the inner yoke's hub
  const kingOff = Math.max(9, knuckleRadius(d.axleD, jointR) + 1.5, journal ? ujS + ujK.e + ujK.hubL + 0.6 : 0);
  const pinSpec = { m: bevelM, ring: d.ring, z: d.ringPinion, face: bevelFace, hubLen: 6, bore: d.axleD + tol };
  const geoms = {
    front: axleHousingGeom(d.axleD, b, ringR, wi - kpIn - kingOff, -1, pinSpec),
    rear: axleHousingGeom(d.axleD, b, ringR, wiR - 3, 1, pinSpec),
  };
  const rt = geoms.rear.rt;
  // a coil shock stands beside the C-hub: the plates' screws keep out of its way
  if (c.suspension.kind === 'coil') {
    const od = c.suspension.spring.od;
    const dy = geoms.front.half - 1.8 - (W / 2 + 5.1 + od / 2);
    const away = od / 2 + 0.6 + screwSpec(3).cskD / 2 + 0.6;
    geoms.front.hubX = Math.max(5.2, Math.sqrt(Math.max(0, away ** 2 - dy ** 2)) - 2.6);
    // ... and the plates' arms off the head of the shock's lower screw
    geoms.front.hubArmY = W / 2 + 5.1 + od / 2 + 2 + screwSpec(3).headH + 0.5;
  }
  // C-hub gap: the knuckle arm clears the tube end, the joint fits between the kingpin bosses
  const gapF = Math.max(2 * rt + 10, jointR ? 2 * (jointH + 0.8) + 10.6 : 0);
  const stubEnd = ht + g.w / 2 + axleReach(builtWheels(c, false, frontDriven));
  const stubEndR = htR + gwR / 2 + axleReach(builtWheels(c, true, rearDriven));
  // the tie rod rides on the knuckle arms just above the tube: the rails and
  // the leaf packs have to pass over it
  const armZ = Math.max(gapF / 2 - 2.5, rt + 2.5);
  const armTopS = knuckleArm({ gap: gapF, stubLen: 0, arm: [0, 0], armZ }).top;
  const tieTop = R + armTopS + 4;
  const yWeb = railY + railT / 2;
  const F = 8;
  // screws through the channel flanges: a nut (or head) inside the channel sits a nut's corner off the
  // web; the flange widens locally round each hole (`flangePad` from the outer face) to carry it
  const fsp = screwSpec(Math.max(3, c.print.screw));
  const flangeOff = fsp.nutAF / Math.sqrt(3) + 0.4; // hole centre from the web's inner face
  const flangePad = railT + flangeOff + Math.max(fsp.clearance / 2 + 1.2, fsp.headD / 2 + 0.2);
  const flangeY = railY - railT / 2 - flangeOff;
  // the steering servo rides on the front axle, its drag link crosses under the right rail (and leaf pack)
  const susp = c.suspension;
  const steerArm = solidSteerArm(c, geoms.front.half + kingOff, geoms.front.rp, armTopS);
  const railIn = W / 2 - flangePad;
  const drag = solidDrag(c, geoms.front, { kingOff, gap: gapF, armTop: armTopS, wi, railIn, steerArm });
  const dragTop = R + drag.topFrom(susp.kind === 'leaf' ? railY - susp.leafWidth / 2 - 1 : railIn);
  // ---- frame height from the suspension
  let frameBottom = c.body.clearance + t; // underside of rails = tray top
  const L = c.body.length;
  // the hangers' screws, either side of the eyes, stay inside the rails' ends
  const leafL = Math.min(wb * 0.46, 130, 2 * (L / 2 - wb / 2 - HANGER_DX - 5));
  if (susp.kind === 'leaf' && leafL < 60) ctx.warn('error', `Рессоры не помещаются: свес рамы за мостом ${Math.round(L / 2 - wb / 2)} мм — нужна длина рамы от ${Math.ceil(wb + 60 + 2 * (HANGER_DX + 5))} мм`);
  const eyeR = 3.4 / 2 + 1.6;
  const hangDrop = 9; // rail underside to the spring eye
  // leaf pads raised over the tie rod and the drag link, both of which cross under the packs
  const springBottom = Math.max(tieTop + 1, dragTop + 0.7);
  const packH = susp.leaves * susp.leafThickness; // leafSpring() eye height counts the whole pack
  let arch = 0;
  if (susp.kind === 'leaf') {
    const eyeZ = frameBottom - hangDrop;
    arch = eyeZ - springBottom - packH - eyeR;
    const maxArch = leafL / 6;
    if (arch < 2) {
      const need = 2 - arch;
      if (need >= 0.5) ctx.warn('warn', `Клиренс рамы поднят на ${need.toFixed(0)} мм — иначе рессорам не хватает высоты над мостом`);
      frameBottom += need;
      arch = 2;
    } else if (arch > maxArch) {
      ctx.warn('info', `Рессоры ограничены стрелой ${maxArch.toFixed(0)} мм; рама опущена`);
      frameBottom -= arch - maxArch;
      arch = maxArch;
    }
  } else {
    // the tray hangs under the rails: its underside clears the tie rod (which swings back under it at lock);
    // the rails stand as high over the drag link: that much the axle can rise on its springs before they meet.
    // A bumper close to the axle (it hangs on tongues under the rails' top flanges) clears the servo's horn
    const nose = c.body.bumpers && L / 2 + 6 < wb / 2 + drag.x + HORN_HUB_R + 0.5 ? R + drag.hornTop + 0.5 - (railH - railT - tongueT(c.print.screw, tol)) : 0;
    const least = Math.max(Math.max(tieTop, dragTop) + t + 0.5, nose);
    if (frameBottom < least) {
      ctx.warn('info', `Рама поднята на ${(least - frameBottom).toFixed(0)} мм, чтобы пройти над мостами, рулевыми тягами и серво`);
      frameBottom = least;
    }
  }
  // coil: per side an upper and a lower link in one vertical plane on the rails' flange bolt line,
  // pinned along Y to a lug behind the tube and to a hanger under the tray (a parallel four-bar)
  const ly = flangeY;
  const linkT = 5;
  const lugT = 4;
  const pinBack = rt + 5; // link pins this far behind the tube centre, towards the frame centre
  const linkZ = { up: Math.max(5.5, rt * 0.4), low: -(rt + 2) }; // both bosses clear of the split plane
  // shock clear of the bracket and the rail: coil and caps outboard of both
  const shockY = yWeb + 4 + 0.5 + susp.spring.od / 2 + 0.6;
  const shockBoss = 4; // plain lug; a bought spacer sleeve fills the gap to the eye
  const clearEff = frameBottom - t;
  const innerHanger = susp.kind === 'leaf' ? wb / 2 - leafL / 2 - HANGER_DX - 5 : Infinity;
  const trayL = Math.min(L - 30, wb * 0.75, 2 * innerHanger);
  const s: Surface = { holes: [], keepouts: [], extraCuts: [] };
  // screws through the rail webs, all at mid-height (the right rail is the left one turned over);
  // `fix`: what the screw holds — `inT` mm inside the channel, `outT` outside the web, head outside or in
  const railHoles: { x: number; z: number; m: number; fix?: { inT: number; outT: number; headIn?: boolean; trap?: boolean; csk?: boolean; what: string } }[] = [];
  const flangeHoles: { x: number; m: number; free?: boolean; d?: number }[] = [];
  // a flange hole for a screw M`m` with its head inside the channel: the key gets to it through the other flange's one
  const keyed = (x: number, m: number): (typeof flangeHoles)[number] => {
    const h = screwHead(m, c.print.screwHead);
    return { x, m, free: true, d: Math.max(screwSpec(m).clearance + tol, Math.min(2 * (h.toolR + 0.45), h.d - 1.2)) };
  };
  const hangerHoles: typeof flangeHoles = []; // the leaf springs' hangers
  // where the link hangers sit under the tray: its own screws' nuts keep off them
  const hangerXs: number[] = [];
  const hangerHalf = 13; // `linkHanger` plate: boltDX 9 + 4
  // x spans of parts bolted to the outside of the rail webs (shock towers): splice plates keep off
  const webBusy: [number, number][] = [];
  const axleXs = { front: wb / 2, rear: -wb / 2 };

  // center transmission (placed below, after the axles): its gear guard hangs under the tray
  const spurR = gearOuterR(d.module, d.spur);
  const gw = gearSizes(c).spurW;
  const baseDrop = b.D / 2 + 4;
  const motorFace = c.motor;
  // 4×4: the motor hangs over the rear output shaft, its can must clear the driveshaft yoke there;
  // when pinion + spur leave it lower, an idler between them lifts it (same ratio)
  const yokeR = c.make.driveshafts === 'print' ? uJoint(d.axleD).hubR : Math.hypot(0.9 * Math.max(5, d.axleD + 1), 0.65 * Math.max(5, d.axleD + 1) + 1.1);
  const needCd = frontDriven && rearDriven ? c.motor.d / 2 + yokeR + 1 : 0;
  const pinHubD = Math.max(c.motor.shaftD + 6, 8);
  const spurHubD = grubHub(d.axleD + tol).hubD;
  // the case stands on the tray between the bottom flanges of the rails
  const lay = transmissionLayout({ m: d.module, pinion: d.pinion, spur: d.spur, minCd: needCd, motorFace, bearing: b, tol, maxW: c.body.width - 17, hubR: { pinion: pinHubD / 2, spur: spurHubD / 2 } });
  const C = lay.cd;
  const ujT = uJoint(d.axleD);
  const trans = transmissionCase({ cd: C, spurR, gearW: gw, bearing: b, motorFace, tol, screw: c.print.screw, baseDrop, w: lay.w, idler: lay.idler, yokeR: Math.max(ujT.rb, ujT.hubR) });
  const transX = d.layout === 'awd' ? Math.min(15, wb * 0.08) : -wb * 0.05;
  const sumpDepth = spurR + 1.5 - baseDrop - t;
  // a spur that comes within 1.5 mm of the case base dips into the tray: a slot there and a guard under it
  const spurGuard = spurR + 1.5 > baseDrop;
  const caseW = trans.w;

  // ---- axles
  for (const which of ['front', 'rear'] as const) {
    const ax = axleXs[which];
    const geo = geoms[which];
    const steer = which === 'front';
    const driven = which === 'front' ? frontDriven : rearDriven;
    const mounts: S3[] = [];
    const mountCuts: S3[] = [];
    const keep: S3[] = [];
    if (steer) {
      // the C-hub's pad starts at the tube end: the frame's mounts on the tube must stay inboard of it
      // (a leaf pad may lose its 2 mm margins)
      const outer = susp.kind === 'leaf' ? railY + susp.leafWidth / 2 : susp.kind === 'coil' ? yWeb + 4 : ly + 4;
      const short = outer - (cHubGeom(geo, kingOff, gapF).padY0 - 0.5);
      if (short > 0) {
        const mm = Math.ceil(short);
        const why = cyK ? `: сдвоенный кардан в кулаке длиннее одиночного на ${Math.round(2 * (ujS - ujK.off / 2))} мм и уводит шкворень внутрь` : '';
        ctx.warn('error', `Мост ${which === 'front' ? 'передний' : 'задний'} короткий для рамы${why} — C-хаб заходит на её крепления на ${mm} мм с каждой стороны. Колея шире на ${2 * mm} мм или рама уже`, 'body.track', 'body.width', ...(cyK ? ['drive.knuckleJoint'] : []));
      }
    }
    if (susp.kind === 'leaf') {
      // spring pads raised over the tie rod (both axles alike, so the frame sits level);
      // on a steered axle they stop short of the C-hub plates
      const yIn = railY - (susp.leafWidth + 4) / 2;
      const yOut = Math.min(railY + (susp.leafWidth + 4) / 2, steer ? geo.half - 1.8 - screwSpec(3).cskD / 2 - 0.5 : Infinity);
      // the right front pad ends short of the drag link, which swings back in front of it
      if (yOut - yIn > 1) for (const sy of [-1, 1]) {
        const x1 = steer && sy < 0 ? Math.min(8, Math.max(3.5, drag.rearIn(yIn, yOut) - 0.4)) : 8;
        mounts.push(move(box(x1 + 8, yOut - yIn, springBottom - R - rt * 0.5, 'x'), (x1 - 8) / 2, sy > 0 ? yIn : -yOut, rt * 0.5));
      }
    } else if (susp.kind === 'coil') {
      // shock lug on the tube (eye outboard of it, pin along Y); link lug behind the tube, inboard of the links
      const px = -Math.sign(ax) * pinBack;
      for (const sy of [-1, 1]) {
        const lug = union(move(box(12, 4, 4 + 5, 'x'), 0, 0, rt * 0.5), move(cylY(5, shockBoss), 0, 0, rt + 4), move(cylY(3.5, shockBoss), 0, 0, rt * 0.6));
        mounts.push(move(diff(lug, move(cylY(1.25, 20, { center: true }), 0, 0, rt + 4)), 0, sy > 0 ? yWeb : -yWeb - 4, 0));
        const y0 = sy > 0 ? ly - linkT / 2 - 0.3 - lugT : -(ly - linkT / 2 - 0.3);
        mounts.push(union(move(box(pinBack, lugT, linkZ.up - linkZ.low), Math.min(0, px), y0, linkZ.low), ...[linkZ.up, linkZ.low].map((z) => move(cylY(5, lugT), px, y0, z))));
        // the links' pins go in from outside
        keep.push(move(box(8.4, 36, 60, true), px, sy * (ly + linkT / 2 + 18), 0));
        for (const z of [linkZ.up, linkZ.low]) mountCuts.push(move(cylY(1.25, 3 * lugT, { center: true }), px, y0 + lugT / 2, z));
      }
    } else {
      // rigid: a post from the tube up to each rail's bottom flange, screwed down through the flange
      const postH = frameBottom - R;
      for (const sy of [-1, 1]) {
        mounts.push(move(box(14, 8, postH, 'xy'), 0, sy * ly, 0));
        for (const dx of [-4, 4]) mountCuts.push(move(screwTap(3, 24), dx, sy * ly, postH));
      }
      flangeHoles.push(keyed(ax - 4, 3), keyed(ax + 4, 3));
    }
    if (steer) {
      const seat = axleServoSeat(c.servo, { tol, x0: drag.x0, cy: drag.cy, earZ: drag.splineZ - (c.servo.shaftTopZ - c.servo.flangeZ) });
      mounts.push(...seat.arms);
      mountCuts.push(...seat.cuts);
      keep.push(move(box(c.servo.bodyW + 2, c.servo.bodyL + 2, 60, true), drag.x0 + c.servo.bodyW / 2, drag.cy, 0));
    }
    const body = axleHousing(geo, { axleD: d.axleD, bearing: b, tol, steer, kingpinOff: kingOff, mounts, keep, mountCuts, gap: steer ? gapF : undefined });
    if (steer) ctx.explain([`axle-${which}-`], ['c-hub-plate', 'knuckle', 'uj-yoke', 'uj-block'], 'крепления рамы на мосту (площадки, стойки, проушины) заходят на C-хаб: рама слишком широкая для этой колеи', 'body.width', 'body.track', 'wheels.w');
    const halves = splitHalves(body);
    const label = which === 'front' ? 'Передний мост' : 'Задний мост';
    const topId = printPart(ctx, `axle-${which}-top`, `${label}: верхняя половина`, 'drive', halves.top, { finish: 'accent', note: 'Печать плоскостью разъёма вниз, поддержки не нужны' });
    const botId = printPart(ctx, `axle-${which}-bottom`, `${label}: нижняя половина`, 'drive', halves.bottom, { finish: 'accent', note: 'Печать плоскостью разъёма вниз' });
    ctx.place(topId, T().move(ax, 0, R), [0, 0, 0.6]);
    ctx.place(botId, T().rot(180, 0, 0).move(ax, 0, R), [0, 0, -0.6]);
    for (const [x, y] of housingScrews(geo, { steer, mounts, keep })) ctx.bolt([ax + x, y, R - HOUSING_EAR.low], [ax + x, y, R + HOUSING_EAR.top], 3, 'половины моста', { nut: 'plain', trap: true, note: 'половины мостов; гайки в гнёзда снизу' });
    ctx.buy('hardware', 'Подшипник', bearingLabel(b), steer ? 3 : 5, undefined, `${label.toLowerCase()}`);
    if (steer) {
      // C-hub plates: the same flat part above and below each knuckle
      const cg = cHubGeom(geo, kingOff, gapF);
      const plId = printPart(ctx, 'c-hub-plate', 'Пластина C-хаба', 'steering', cHubPlate(cg, { tol }), { finish: 'accent', note: 'Печать плашмя; 4 шт., по две на кулак' });
      for (const tf of cHubPlatePlaces(cg)) ctx.place(plId, tf.then(T().move(ax, 0, R)), [0, 0, 0.9]);
      for (const [x, y] of cg.screws) for (const sy of [1, -1]) for (const sz of [1, -1]) {
        const pad = cg.gapH / 2;
        ctx.bolt([ax + x, sy * y, R + sz * (pad - Math.min(7, pad - 0.3))], [ax + x, sy * y, R + sz * (pad + cg.tabH)], 3, 'пластина C-хаба к мосту', { csk: true });
      }
    }
    // ring + pinion inside
    if (driven) {
      const ring = bevelGear({ m: bevelM, z: d.ring, face: bevelFace, bore: d.axleD + tol, coneTop: 0.82, hubLen: 4 });
      const pin = bevelGear({ m: bevelM, z: d.ringPinion, face: pinSpec.face, bore: pinSpec.bore, coneTop: 0.7, hubLen: pinSpec.hubLen });
      const rid = c.make.gears === 'print'
        ? printPart(ctx, `ring-${d.ring}`, `Коронная ${d.ring}T`, 'drive', ring, { finish: 'dark', note: '100 % заполнение, нейлон/PETG' })
        : buyPart(ctx, `ring-${d.ring}`, `Коронная ${d.ring}T`, 'drive', ring, 'brass');
      const pid = c.make.gears === 'print'
        ? printPart(ctx, `bevel-pinion-${d.ringPinion}`, `Ведущая ${d.ringPinion}T`, 'drive', pin, { finish: 'dark' })
        : buyPart(ctx, `bevel-pinion-${d.ringPinion}`, `Ведущая ${d.ringPinion}T`, 'drive', pin, 'brass');
      ctx.allow(rid, pid);
      ctx.place(rid, T().rot(90, 0, 0).move(ax, -geo.pinionDir * 2, R), [0, 0, 1.2]);
      ctx.place(pid, T().rot(0, -90 * geo.pinionDir, 0).move(ax + geo.pinionDir * pinionAt(bevelM, d.ring), 0, R), [geo.pinionDir, 0, 1.2]);
      if (c.make.gears === 'buy') ctx.buy('drivetrain', 'Пара коническая', `m${bevelM} ${d.ring}/${d.ringPinion}`, 1);
      if (d.axle === 'diff') {
        ctx.buy('drivetrain', 'Дифференциал (сателлиты+полуосевые)', `под ось Ø${d.axleD}`, 1, undefined, 'или печать — см. README');
      }
    }
    // axle shafts: straight through a rigid axle; a steered one ends at the
    // joints (driven) or carries stub axles in the knuckles only
    if (!steer) addAxleRod(ctx, which, ax, R, 2 * stubEndR, d.axleD);
    else {
      const kp = geo.half + kingOff;
      const [kli, kri] = addSolidSteering(ctx, { ax, R, kp, rt, wi, gap: gapF, jointR, jointH, tol, steerArm, drag, ...(driven && journal ? { journal } : {}) });
      const u = ujK;
      const start = driven && printJoint ? kp + ujS + u.e + 0.3 : kp + knuckleStubStart({ axleD: d.axleD, tol, kingpinM: 3, jointR });
      if (driven && printJoint) {
        // single: inner yoke (pin vertical) - block on the kingpin - stub yoke (pin along X): turning about
        // the kingpin never brings the two yokes' ears together; the block follows the joint.
        // double: inner yoke (pin vertical) - block - centre yoke on the kingpin (pins along X) - block -
        // stub yoke (pin vertical): each cross bends half the lock, the centre yoke's pins in phase
        addAxleRod(ctx, which, ax, R, 2 * (kp - ujS - u.e - 0.3), d.axleD);
        const yk = ujShaftYoke(u, tol);
        const yId = printPart(ctx, 'uj-yoke', `Вилка кардана на вал Ø${d.axleD}`, 'drive', yk.node, { finish: 'dark', note: 'Печать стоя, ушками вверх; PETG/нейлон, 100 % заполнение; стопорный винт M3' });
        const bId = printPart(ctx, 'uj-block', 'Крестовина кардана (сухарь)', 'drive', ujBlock(u), { finish: 'accent', note: `Печать как есть; штифты Ø${u.pin} запрессовать` });
        const cId = cyK ? printPart(ctx, 'uj-centre', 'Центральная вилка сдвоенного кардана', 'drive', cyK.node, { finish: 'dark', note: `Печать стоя на торцах щёк (кайма); PETG/нейлон, 100 % заполнение. Отверстия — пазы ${num(cyK.plunge)} мм: в повороте шарнир укорачивается` }) : undefined;
        ctx.linkage.push(bId);
        if (cId) ctx.linkage.push(cId);
        for (const [sy, ki] of [[1, kli], [-1, kri]] as const) {
          const yIn = kp - ujS - u.e - u.hubL;
          const inTf = T().rot(-90 * sy, 0, 0).move(ax, sy * yIn, R);
          ctx.place(yId, inTf, [0, -sy * 0.8, 0]);
          yokeGrub(ctx, u, inTf, yId, 'вилки шарниров кулаков');
          // a block's first pin (vertical) inboard, or outboard with `outPin`
          const block = (y: number, outPin: boolean) => ctx.place(bId, T().move(0, 0, -u.blockL / 2).rot((outPin ? 90 : -90) * sy, 0, 0).move(ax, sy * y, R), [0, sy * 0.4, 0.8]);
          const joint = cId && cyK
            ? [block(kp - cyK.h - u.off / 2, false), ctx.place(cId, T().move(0, 0, -cyK.len / 2).rot(0, 0, 90).rot(-90 * sy, 0, 0).move(ax, sy * kp, R), [0, sy * 0.4, 0.8]), block(kp + cyK.h + u.off / 2, true)]
            : [block(kp, false)];
          const stubTf = cyK ? T().rot(90 * sy, 0, 0) : T().rot(0, 0, 90).rot(90 * sy, 0, 0);
          const outTf = stubTf.move(ax, sy * (kp + ujS + u.e + u.hubL), R);
          const so = ctx.place(yId, outTf, [0, sy * 0.8, 0]);
          yokeGrub(ctx, u, outTf, yId, 'вилки шарниров кулаков');
          const sg = ctx.steer.find((x) => x.members.includes(ki));
          if (sg) {
            sg.members.push(so);
            sg.joint = { members: joint, s: ujS };
          }
        }
        ctx.buy('hardware', 'Штифт стальной', `Ø${u.pin}×${u.pinL} (или винт M${u.pin})`, cyK ? 8 : 4, undefined, 'шарниры в поворотных кулаках');
        if (!cyK) {
          // one cross bends through the whole lock: the wheel's speed swings twice a turn
          const [lo, hi] = hookeRange(c.steering.maxAngle);
          const longer = Math.round(2 * (ujCentreYoke(u, tol, c.steering.maxAngle).s - u.off / 2));
          ctx.warnKeyed('knuckle-joint-single', 'info', `Шарнир в кулаке — одиночная крестовина: на упоре ${c.steering.maxAngle}° колесо крутится неравномерно (${lo}…${hi} % скорости полуоси дважды за оборот), в крутом повороте под нагрузкой дёргает. Сдвоенный кардан это убирает, но он на ${longer} мм длиннее и просит колею шире`, 'drive.knuckleJoint', 'steering.maxAngle');
        }
      } else if (driven) {
        addAxleRod(ctx, which, ax, R, 2 * (kp - jointR - 0.5), d.axleD);
        const jId = buyPart(ctx, 'drive-joint', `Шарнир (кардан/CVD) под ось Ø${d.axleD}`, 'drive', jointMock(d.axleD), 'steel');
        for (const sy of [1, -1]) ctx.place(jId, T().move(ax, sy * kp, R), [0, sy * 0.6, 0]);
        ctx.buy('drivetrain', 'Шарнир равных угловых скоростей (CVD) или кардан', `под ось Ø${d.axleD}, наружн. Ø${Math.round(2 * jointR)} мм`, 2, undefined, 'передний ведущий мост');
      }
      for (const [sy, ki] of [[1, kli], [-1, kri]] as const) {
        const si = addAxleRod(ctx, `stub-${which}`, ax, R, stubEnd - start, d.axleD, sy * (start + (stubEnd - start) / 2));
        ctx.steer.find((sg) => sg.members.includes(ki))?.members.push(si);
      }
    }
    // suspension per axle
    if (susp.kind === 'leaf') {
      const ls = leafSpring({ L: leafL, arch, leaves: susp.leaves, t: susp.leafThickness, w: susp.leafWidth, eyeHole: 3.4 });
      const leafId = c.make.leafSprings === 'print'
        ? printPart(ctx, 'leaf-spring', `Рессора ${susp.leaves} листа ${Math.round(leafL)} мм`, 'suspension', ls.node, { finish: 'dark', material: 'PETG', note: 'Печать на боку (слои вдоль листа), PETG/нейлон' })
        : buyPart(ctx, 'leaf-spring', 'Рессора', 'suspension', ls.node, 'steel', `${Math.round(leafL)} мм`);
      if (c.make.leafSprings === 'buy') ctx.buy('drivetrain', 'Рессора стальная', `${Math.round(leafL)} мм, ширина ${susp.leafWidth}`, 4);
      // the pack (clamp block) sits on the raised pad
      for (const sy of [-1, 1]) ctx.place(leafId, T().rot(90, 0, 0).move(ax, sy * railY + susp.leafWidth / 2, springBottom), [0, 0, 0.5]);
      const drop = frameBottom - (springBottom + ls.eyeY);
      const hanger = springHanger({ drop, w: susp.leafWidth, m: 3, tol, boltY: flangeY - railY });
      const hid = printPart(ctx, `spring-hanger-${Math.round(drop)}`, 'Серьга рессоры', 'suspension', rotate(hanger, 180, 0, 0), { note: 'Печать площадкой вниз: ушки растут стенками, нагрузка прижимает их к площадке' });
      for (const sy of [-1, 1]) for (const sx of [-1, 1]) {
        const ex = ax + (sx * leafL) / 2;
        ctx.place(hid, T().rot(180, 0, 0).rot(0, 0, sy > 0 ? 0 : 180).move(ex, sy * railY, frameBottom), [0, 0, -0.4]);
        const eye = susp.leafWidth / 2 + 3.2;
        ctx.bolt([ex, sy * (railY - eye), springBottom + ls.eyeY], [ex, sy * (railY + eye), springBottom + ls.eyeY], 3, 'ось ушка рессоры', { nut: 'lock' });
        if (sy > 0) for (const dx of [-HANGER_DX, HANGER_DX]) hangerHoles.push({ x: ex + dx, m: 3 });
      }
      flangeHoles.push(...hangerHoles.slice(-4));
      ctx.buy('hardware', 'U-болт (стремянка)', `M3, ширина ${susp.leafWidth + 2} мм`, 4);
    } else if (susp.kind === 'coil') {
      const sp = susp.spring;
      const len = Math.round(sp.freeLen + 14);
      const lowZ = R + rt + 4;
      const topZ = lowZ + len;
      const shock = shockParts(ctx, len, len, sp);
      for (const sy of [-1, 1]) for (const p of shock) ctx.place(p.id, p.tf.then(T().move(ax, sy * shockY, lowZ)), [0, sy * 0.3, 0.8]);
      // both eyes: from outside through the eye and its spacer into the lug on the axle, the bracket on the rail
      for (const sy of [-1, 1]) for (const z of [lowZ, topZ]) ctx.bolt([ax, sy * (yWeb - 0.2), z], [ax, sy * (shockY + 2), z], 3, 'амортизатор');
      if (steer) {
        // the shock stands outside the rail, the C-hub and the knuckle start further out
        const room = cHubGeom(geo, kingOff, gapF).padY0 - 0.5 - (shockY + sp.od / 2 + 0.6);
        ctx.explain(['shock'], ['c-hub-plate', 'knuckle'], room < 0
          ? `амортизатор не помещается между лонжероном и C-хабом, не хватает ${Math.ceil(-room)} мм: сузьте раму, расширьте колею, возьмите шину уже или пружину тоньше`
          : 'амортизатор слишком близко к C-хабу', 'body.width', 'body.track', 'wheels.w', 'suspension.spring.od');
      }
      // top eye on a flat bracket bolted to the outside of the rail web
      const pinZ = topZ - frameBottom;
      if (pinZ < railH / 2 + 8) ctx.warn('warn', 'Амортизатор слишком короткий для этой высоты рамы — выберите пружину длиннее или поднимите раму');
      const br = railBracket({ bottom: Math.min(1, pinZ - 6), top: Math.max(pinZ + 6, railH - 1), w: 16, t: 4, pinZ, boltZ: railH / 2, boltDX: 5.5, m: 3, tol, boss: shockBoss });
      const tid = printPart(ctx, `shock-tower-${Math.round(pinZ)}`, 'Стойка амортизатора', 'suspension', rotate(br, 90, 0, 0), { note: 'Печать плашмя: нагрузка от амортизатора вдоль слоёв' });
      for (const sy of [-1, 1]) {
        ctx.place(tid, T().rot(-90, 0, 0).rot(0, 0, sy > 0 ? 0 : 180).move(ax, sy * yWeb, frameBottom), [0, sy * 0.4, 0.6]);
        if (sy > 0) for (const dx of [-5.5, 5.5]) railHoles.push({ x: ax + dx, z: railH / 2, m: 3, fix: { inT: 0, outT: 4, csk: true, what: 'стойка амортизатора' } });
      }
      webBusy.push([ax - 8, ax + 8]);
      // links: upper and lower, parallel, from the lug behind the tube to a hanger under the tray
      const sx = Math.sign(ax);
      let xf = ax - sx * Math.min(wb * 0.32, 90);
      // the hanger (±13 along X, inboard to ly − 7) keeps off the transmission's gear guard under the tray
      if (spurGuard && caseW / 2 > ly - linkT / 2 - 0.3 - lugT - 0.5) {
        const g0 = transX - sumpHalfLen(trans.len) - 1;
        const g1 = transX + sumpHalfLen(trans.len) + 1;
        if (xf + 13 > g0 && xf - 13 < g1) xf = sx > 0 ? g1 + 13.5 : g0 - 13.5;
      }
      const span = Math.abs(ax - xf) - pinBack;
      const zTray = frameBottom - t;
      const zu = R + linkZ.up;
      let zf = zTray - 8.5; // upper frame pin: hanger plate under the tray, the eye clear of it
      if (steer) {
        // the upper link passes under the tie rod (behind the tube, la·cos α from its centre)
        const dTie = steerArm.la * Math.cos(steerArm.alpha) - pinBack;
        const room = tieTop - 4 - 5 - zu; // eye/bar half height 4 + 1 clearance
        if (dTie > 0) zf = Math.min(zf, zu + (room * span) / dTie);
        if (room < 0) ctx.warn('warn', 'Верхняя тяга подвески задевает рулевую тягу — поднимите раму (клиренс)', 'body.clearance');
      }
      const sep = linkZ.up - linkZ.low;
      const drops = [zTray - zf, zTray - zf + sep];
      const ln = alignX([ax - sx * pinBack, 0, zu], [xf, 0, zf]);
      const lenR = Math.round(ln.len);
      const lid = c.make.links === 'print'
        ? printPart(ctx, `susp-link-${lenR}`, `Тяга подвески ${lenR} мм`, 'suspension', link(ln.len, { eyeR: 4, hole: 3.4, t: linkT }), { finish: 'accent', note: 'Печать плашмя; по две на сторону моста (верхняя и нижняя)' })
        : buyPart(ctx, `susp-link-${lenR}`, 'Тяга подвески', 'suspension', rodEndMock(ln.len, { t: linkT, z0: -linkT / 2, holes: [3.4, 3.4] }), 'steel');
      const hanger = linkHanger({ drops, linkT, earT: lugT, boltDX: 9, m: 3, tol });
      const hId = printPart(ctx, `link-hanger-${Math.round(drops[0])}-${Math.round(sep)}`, 'Кронштейн тяг подвески', 'suspension', rotate(hanger, 180, 0, 0), { note: 'Печать площадкой вниз; винтами через площадку рамы и полку лонжерона' });
      for (const sy of [-1, 1]) {
        for (const z of [0, -sep]) {
          const a: V3 = [ax - sx * pinBack, sy * ly, zu + z];
          const bpt: V3 = [xf, sy * ly, zf + z];
          const lt = alignX(a, bpt).tf;
          ctx.place(lid, (c.make.links === 'print' ? T().move(0, 0, -linkT / 2).rot(90, 0, 0) : T().rot(90, 0, 0)).then(lt), [0, sy * 0.3, -0.5]);
          for (const q of [a, bpt]) ctx.bolt([q[0], sy * (ly - linkT / 2 - 0.3 - lugT - 1), q[2]], [q[0], sy * (ly + linkT / 2), q[2]], 3, 'ось тяги подвески', { note: 'оси тяг подвески (вкручиваются в проушины)' });
        }
        ctx.place(hId, T().rot(180, 0, 0).rot(0, 0, sy > 0 ? 0 : 180).move(xf, sy * ly, zTray), [0, 0, -0.5]);
        // countersunk from below (the upper link swings right under the hanger plate), nuts inside the channel
        for (const dx of [-9, 9]) s.holes.push({ x: xf + dx, y: sy * ly, m: 3, seat: railT, below: 3, flip: true, csk: true, rest: true, note: 'кронштейны тяг: снизу, потай; гайки в швеллере' });
      }
      flangeHoles.push({ x: xf - 9, m: 3 }, { x: xf + 9, m: 3 });
      hangerXs.push(xf);
      if (c.make.links === 'buy') ctx.buy('drivetrain', 'Тяга M3 с шаровыми наконечниками', `${lenR} мм`, 4);
      ctx.buy('hardware', 'Втулка-проставка', `M3, ${Math.round(shockY - 2 - yWeb - 4)} мм`, 4, undefined, 'между ушком амортизатора и кронштейном');
    } else {
      // from inside the channel: no longer than goes in there, head and all
      const postLen = stockWithin(railH - 2 * railT - screwHead(3, c.print.screwHead).h - 0.3);
      for (const sy of [-1, 1]) for (const dx of [-4, 4]) ctx.bolt([ax + dx, sy * ly, frameBottom + railT - postLen], [ax + dx, sy * ly, frameBottom + railT], 3, 'стойка моста к лонжерону', { len: postLen, note: 'стойки жёсткого моста к полкам лонжеронов' });
    }
  }

  // ---- center transmission + driveshafts
  const outZ = frameBottom + baseDrop;
  // the motor can sits over an output shaft end: with one driven axle it goes over the undriven side
  // (rear drive: motor forward), so the driveshaft's yoke never runs under it
  const motorFwd = !frontDriven;
  const flip = motorFwd ? T().move(-transX, 0, 0).rot(0, 0, 180).move(transX, 0, 0) : T();
  const motorSpan: [number, number] = motorFwd ? [transX + trans.len / 2, transX + trans.len / 2 + c.motor.len + 10] : [transX - trans.len / 2 - c.motor.len - 10, transX - trans.len / 2];
  const tid = printPart(ctx, 'transmission', 'Редуктор (раздатка)', 'drive', trans.node, { finish: 'accent', note: 'Печать основанием вниз. Мотор прикрутить до шестерён: винты вставляются и затягиваются через отверстия в стенке напротив мотора' });
  ctx.place(tid, T().move(transX, 0, outZ).then(flip), [0, 0, 1]);
  // the gear guard under the tray hangs on the same screws
  for (const [hx, hy] of trans.holes) s.holes.push({ ...(motorFwd ? { x: transX - hx, y: -hy } : { x: transX + hx, y: hy }), m: c.print.screw, seat: 3, below: spurGuard ? 3 : 0, note: spurGuard ? 'редуктор и защита шестерни к площадке' : 'редуктор к площадке' });
  ctx.buy('hardware', 'Подшипник', bearingLabel(b), 2, undefined, 'выходной вал редуктора');
  const m = c.motor;
  const out = motorOutput(m);
  // (its face holes above each other)
  const motorTf = T().rot(0, 0, motorHolesAcross(m) ? 90 : 0).rot(0, 90, 0).move(transX - trans.len / 2 - (out.p[2] - m.bossH), 0, outZ + C);
  const mo = buyPart(ctx, 'motor', m.name, 'drive', motorMock(m), 'motor', motorSpecLine(c));
  ctx.place(mo, motorTf.then(flip), [motorFwd ? 1 : -1, 0, 0.6]);
  if (m.kind === 'tt') ctx.warn('error', `${m.name} не ставится в раздатку: его вал выходит сбоку. Нужен мотор с валом по оси — 370, 540, N20 и подобные`, 'motor');
  ctx.buy('electronics', 'Мотор', motorSpecLine(c), 1);
  // from inside the case, before the gears go in
  for (const [y, z] of trans.motorScrews) faceBolt(ctx, m, trans.wall, (x) => flip.point([transX - trans.len / 2 + x, y, outZ + z]), 'мотор к редуктору');
  const pin = spurGear({ m: d.module, z: d.pinion, width: gw, bore: m.shaftD + tol * 0.5, hubLen: 4, hubD: pinHubD });
  const spur = spurGear({ m: d.module, z: d.spur, width: gw, bore: d.axleD + tol, hubLen: 5, hubD: spurHubD, setScrew: true, lighten: true });
  const gx = transX - trans.len / 2 + trans.wall + 3;
  const gearRole = c.make.gears === 'print';
  const pinId = gearRole ? printPart(ctx, `pinion-${d.pinion}`, `Шестерня ${d.pinion}T m${d.module}`, 'drive', pin, { finish: 'dark' }) : buyPart(ctx, `pinion-${d.pinion}`, `Шестерня ${d.pinion}T`, 'drive', pin, 'brass');
  const spurId = gearRole ? printPart(ctx, `spur-${d.spur}`, `Шестерня ${d.spur}T m${d.module}`, 'drive', spur, { finish: 'dark' }) : buyPart(ctx, `spur-${d.spur}`, `Шестерня ${d.spur}T`, 'drive', spur, 'dark');
  ctx.place(pinId, T().rot(0, 90, 0).move(gx, 0, outZ + C).then(flip), [0, 0, 2]);
  const spurTf = T().rot(0, 90, 0).move(gx, 0, outZ).then(flip);
  ctx.place(spurId, spurTf, [0, 0, 2]);
  if (gearRole) spurGrub(ctx, d.axleD + tol, gw + 2.5, spurTf, spurId);
  if (!gearRole) ctx.buy('drivetrain', 'Шестерни редуктора', `m${d.module} ${d.pinion}/${d.spur}, ширина ${widthText(gw)}`, 1);
  if (lay.idler) {
    // idler between pinion and spur: pressed on its shaft, the shaft in a bearing in each wall
    const ig = lay.idler;
    const iy = motorFwd ? -ig.y : ig.y;
    const idler = spurGear({ m: d.module, z: ig.teeth, width: gw, bore: ig.shaftD + tol * 0.5, hubLen: 4, hubD: ig.hubD });
    const idlerId = gearRole
      ? printPart(ctx, `trans-idler-${ig.teeth}`, `Шестерня промежуточная ${ig.teeth}T m${d.module}`, 'drive', idler, { finish: 'dark', note: `Напрессовать на вал Ø${ig.shaftD} (или на клей); ставится после мотора` })
      : buyPart(ctx, `trans-idler-${ig.teeth}`, `Шестерня промежуточная ${ig.teeth}T`, 'drive', idler, 'dark');
    ctx.allow(pinId, idlerId);
    ctx.allow(idlerId, spurId);
    ctx.place(idlerId, T().rot(0, 90, 0).move(gx, ig.y, outZ + ig.z).then(flip), [0, 0, 2]);
    // flush with both walls, 0.5 mm inside the outer faces (the motor face lies on the rear one)
    addAxleRod(ctx, 'trans-idler', transX, outZ + ig.z, trans.len - 1, ig.shaftD, iy, 'x');
    ctx.buy('hardware', 'Подшипник', bearingLabel(ig.bearing), 2, undefined, 'промежуточная шестерня редуктора');
    if (!gearRole) ctx.buy('drivetrain', 'Шестерня промежуточная', `m${d.module} ${ig.teeth}T, вал ${ig.shaftD}, ширина ${widthText(gw)}`, 1);
    ctx.warn('info', `Промежуточная шестерня ${ig.teeth}T поднимает мотор над карданом: передаточное число то же, выходной вал вращается в обратную сторону`);
  } else ctx.allow(pinId, spurId);
  // the output shaft sticks out 12 mm for a driveshaft yoke; flush with the wall on a side without one (motor side)
  const outF = frontDriven ? 12 : 0;
  const outR = rearDriven ? 12 : 0;
  addAxleRod(ctx, 'trans', transX + (outF - outR) / 2, outZ, trans.len + outF + outR, d.axleD, 0, 'x');
  // 4×4: an idler keeps the motor over the driveshaft yoke; this explains the clash only when no idler fits the case
  if (needCd > C) ctx.explain(['motor'], ['uj-', 'ds-', 'driveshaft', 'axle-trans'], `мотор висит над карданом — между осями мотора и вала ${C.toFixed(1)} мм, нужно не меньше ${needCd.toFixed(1)}, а промежуточная шестерня не помещается в редуктор: больше ведомая или модуль, шире рама, либо мотор тоньше`, 'drive.spur', 'drive.module', 'drive.pinion', 'body.width', 'motor.d');
  const trayCuts: S3[] = [];
  // a spur bigger than the case floor hangs into the tray: slot it, cover the slot with a guard
  // (as deep as the spur hangs below the tray, at least 0.5 mm)
  if (spurGuard) {
    const inner = gw + 8;
    const sump = transmissionSump({ len: trans.len, inner, w: caseW, depth: Math.max(sumpDepth, 0.5), screw: c.print.screw, tol, holes: trans.holes });
    const sId = printPart(ctx, 'gear-guard', 'Защита шестерни редуктора', 'drive', sump.node, { note: 'Под площадкой рамы на винтах редуктора; печать ободом вниз' });
    ctx.place(sId, sump.toVehicle.then(T().move(transX, 0, frameBottom - t)), [0, 0, -1.2]);
    trayCuts.push(move(box(inner, caseW - 5, 4 * t, true), transX, 0, frameBottom - t / 2));
    s.keepouts.push({ x: transX, y: 0, w: inner, h: caseW - 5 });
  }
  // driveshafts: transmission output shaft -> pinion input shaft of each driven axle
  const dsD = Math.max(5, d.axleD + 1);
  const uj = uJoint(d.axleD);
  const printDs = c.make.driveshafts === 'print';
  let nDs = 0;
  const shafts: { a: V3; b: V3 }[] = []; // the driveshafts' lines, for what stands between the rails
  for (const which of ['front', 'rear'] as const) {
    const driven = which === 'front' ? frontDriven : rearDriven;
    if (!driven) continue;
    nDs++;
    const geo = geoms[which];
    const ax = axleXs[which];
    const dir = geo.pinionDir;
    const a: V3 = [transX + (which === 'front' ? 1 : -1) * (trans.len / 2 + 12), 0, outZ];
    // the pinion input shaft sticks out of its housing far enough to carry a yoke (printed) or a bought shaft's cup
    const stick = printDs ? uj.hubL + 0.5 : 2;
    const bpt: V3 = [ax + dir * (geo.pinionLen + stick), 0, R];
    const shaft0 = Math.max((geo.pin.x0 + geo.pin.x1) / 2, geo.ringR + 0.6); // in the pinion hub, clear of the ring gear
    const pinShaftLen = geo.pinionLen + stick - shaft0;
    const psId = addAxleRod(ctx, `pinion-${which}`, ax + dir * (shaft0 + pinShaftLen / 2), R, pinShaftLen, d.axleD, 0, 'x');
    void psId;
    shafts.push({ a, b: bpt });
    const sx = Math.sign(bpt[0] - a[0]) as 1 | -1;
    const name = which === 'front' ? 'передний' : 'задний';
    // the joints' centres: the middle shaft's line between them sets both joints' working angle
    let j0 = a;
    let j1 = bpt;
    if (printDs) {
      // yoke on each steel shaft end, block, telescopic middle shaft with its own yokes
      const yk = ujShaftYoke(uj, tol);
      const yId = printPart(ctx, 'uj-yoke', `Вилка кардана на вал Ø${d.axleD}`, 'drive', yk.node, { finish: 'dark', note: 'Печать стоя, ушками вверх; PETG/нейлон, 100 % заполнение; стопорный винт M3' });
      const bId = printPart(ctx, 'uj-block', 'Крестовина кардана (сухарь)', 'drive', ujBlock(uj), { finish: 'accent', note: `Печать как есть; штифты Ø${uj.pin} запрессовать` });
      const pinA: V3 = [a[0] + sx * uj.e, 0, outZ];
      const pinB: V3 = [bpt[0] - sx * uj.e, 0, R];
      const dl = Math.hypot(pinB[0] - pinA[0], pinB[2] - pinA[2]);
      const u0: V3 = [(pinB[0] - pinA[0]) / dl, 0, (pinB[2] - pinA[2]) / dl];
      const JA: V3 = [pinA[0] + (u0[0] * uj.off) / 2, 0, pinA[2] + (u0[2] * uj.off) / 2];
      const JB: V3 = [pinB[0] - (u0[0] * uj.off) / 2, 0, pinB[2] - (u0[2] * uj.off) / 2];
      j0 = JA;
      j1 = JB;
      const al = alignZ(JA, JB);
      const Lm = al.len;
      const af = d.axleD < 4 ? 4 : 5;
      const kT = ujHeadLen(uj, (af + 3.6 + tol) / 2);
      const kR = ujHeadLen(uj, af / 2);
      // span for the two hex bodies; the rod reaches to 6 mm short of the tube's floor (4 mm plunge left)
      const S = Lm - uj.off - kT - kR;
      const rodLen = Math.max(10, S - 6);
      const tubeLen = Math.max(14, Math.min(S - 4, Math.max(20, S * 0.5)));
      if (S < 26) ctx.warn('warn', `Кардан ${name} короткий (${Math.round(Lm)} мм между шарнирами): мало хода телескопа`, 'body.wheelbase');
      const mid = ujMiddle(uj, { tubeLen, rodLen, af, tol });
      const tId = printPart(ctx, `ds-tube-${which}`, `Кардан ${name}: труба`, 'drive', mid.tube, { finish: 'dark', note: 'Печать стоя, ушками вверх (кайма для устойчивости)' });
      const rId = printPart(ctx, `ds-rod-${which}`, `Кардан ${name}: шток`, 'drive', mid.rod, { finish: 'dark', note: 'Печать стоя, ушками вверх (кайма для устойчивости)' });
      for (const tf of [T().rot(0, 90 * sx, 0).move(a[0] - sx * uj.hubL, 0, outZ), T().rot(0, -90 * sx, 0).move(bpt[0] + sx * uj.hubL, 0, R)]) {
        ctx.place(yId, tf, [0, 0, -1]);
        yokeGrub(ctx, uj, tf, yId, 'вилки карданов на валах');
      }
      ctx.place(bId, T().move(0, 0, -uj.blockL / 2).then(al.tf), [0, 0, -1.4]);
      ctx.place(bId, T().move(0, 0, -uj.blockL / 2).rot(180, 0, 0).move(0, 0, Lm).then(al.tf), [0, 0, -1.4]);
      ctx.place(tId, T().rot(0, 0, 90).rot(180, 0, 0).move(0, 0, uj.off / 2 + mid.tubePinZ).then(al.tf), [0, 0, -1.8]);
      ctx.place(rId, T().rot(0, 0, 90).move(0, 0, Lm - uj.off / 2 - mid.rodPinZ).then(al.tf), [0, 0, -1.8]);
    } else {
      const id = buyPart(ctx, `driveshaft-${which}`, 'Кардан металлический', 'drive', driveshaft(Math.hypot(bpt[0] - a[0], bpt[2] - a[2]), dsD), 'steel');
      ctx.place(id, alignZ(a, bpt).tf, [0, 0, -1]);
      ctx.buy('drivetrain', 'Кардан телескопический', `${Math.round(Math.abs(bpt[0] - a[0]) - 8)}–${Math.round(Math.abs(bpt[0] - a[0]) + 8)} мм, под вал Ø${d.axleD}`, 1);
      ctx.allow(id, `axle-pinion-${which}`);
      ctx.allow(id, 'axle-trans');
    }
    ctx.dim(`Кардан ${which === 'front' ? 'пер.' : 'зад.'}`, a, bpt);
    // both end shafts lie level and the middle shaft's yokes are in phase (Z layout): the axle turns
    // evenly, the middle shaft does not, and suspension travel adds to the angle
    const beta = (Math.atan2(Math.abs(j1[2] - j0[2]), Math.abs(j1[0] - j0[0])) * 180) / Math.PI;
    if (beta > UJ_ANGLE_WARN) {
      const [lo, hi] = hookeRange(beta);
      ctx.warnKeyed(`ds-angle-${which}`, 'warn', `Кардан ${name} работает под углом ${Math.round(beta)}°: промежуточный вал крутится неравномерно (${lo}…${hi} % скорости дважды за оборот) — вибрация и износ, ход подвески угол увеличивает. Меньше угол — меньше разница высот раздатки и моста (клиренс, колёса) или длиннее вал (база)`, 'body.clearance', 'wheels.d', 'body.wheelbase');
    }
    // slot in the tray where the shaft dips through it
    const x0 = a[0];
    const x1 = sx * 400;
    const slotW = printDs ? 2 * (uj.rb + 2) : 2 * (dsD + 2);
    trayCuts.push(move(box(Math.abs(x1 - x0), slotW, 4 * t, true), (x0 + x1) / 2, 0, frameBottom - t / 2));
    s.keepouts.push({ x: (x0 + sx * trayL / 2) / 2, y: 0, w: Math.abs(sx * trayL / 2 - x0), h: slotW });
  }
  if (printDs && nDs) {
    ctx.buy('hardware', 'Штифт стальной', `Ø${uj.pin}×${uj.pinL} (или винт M${uj.pin})`, 4 * nDs, undefined, 'шарниры карданов');
  }

  // ---- frame: rails, tray, top deck, cross members, bumpers
  // cross members (14 mm wide, the whole channel height) behind the bumpers' tongues, or inboard of the
  // axle when the overhang is short (or the servo's horn stands up between low rails there)
  const hornUp = R + drag.hornTop + 1 > frameBottom + railT;
  // the bumpers' tongues in the channel ends, screwed through the top flange. The rails keep the room and the holes
  // without bumpers too: any of them goes on later, nothing else is printed again
  const tongue: RailTongue = {
    y0: flangeY - fsp.nutAF / 2 - 2.1,
    y1: railY - railT / 2 - 0.25,
    t: tongueT(c.print.screw, tol),
    holesX: tongueScrews(L / 2, flangeHoles, c.print.screw).map((x) => x - L / 2 - 1),
    holeY: flangeY,
  };
  const tongueX = L / 2 + 1 + Math.min(...tongue.holesX) - 5; // their inner ends
  // a shock tower's nuts under a bumper's tongue
  const towerX = Math.max(0, ...railHoles.filter((h) => h.fix?.what === 'стойка амортизатора').map((h) => Math.abs(h.x))) + fsp.nutAF / Math.sqrt(3) + 0.3;
  if (c.body.bumpers && towerX > tongueX && railH / 2 + fsp.nutAF / Math.sqrt(3) > railH - railT - tongue.t) {
    ctx.warn('warn', `Гайки стоек амортизаторов попадают под язык бампера: раме не хватает ${Math.ceil(2 * (towerX - tongueX))} мм длины`, 'body.length', 'body.wheelbase', 'body.bumpers');
  }
  for (const hx of tongue.holesX) for (const sx of [-1, 1]) {
    const x = sx * (L / 2 + 1 + hx);
    if (!flangeHoles.some((h) => Math.abs(h.x - x) < 0.01)) flangeHoles.push({ x, m: c.print.screw, free: true });
  }
  // a spring hanger's screw beside the tongue: no rest for its nut there
  for (const h of hangerHoles) {
    if (Math.abs(h.x) + fsp.nutAF / 2 + 2 > tongueX) h.free = true;
    for (const sy of [-1, 1]) ctx.bolt([h.x, sy * flangeY, frameBottom + railT], [h.x, sy * flangeY, frameBottom - 3], 3, 'серьга рессоры к лонжерону', { nut: 'lock', ...(h.free ? {} : { rest: true }) });
  }
  // (narrower where the leaf springs' hangers leave no room for the usual one)
  const xmSmall = Math.min(3, c.print.screw);
  const xmNarrow = screwSpec(xmSmall).nutAF + 3.4;
  const xmPlace = (sx: number, w: number) => {
    const out = Math.min(L / 2 - 26, tongueX - 8);
    const geo = geoms[sx > 0 ? 'front' : 'rear'];
    const past = Math.max(geo.rp + 3, sx > 0 && hornUp ? drag.x + HORN_HUB_R + 1 : 0);
    // past the axle, else behind it; its nuts keep clear of the flange screws' nuts and the brackets' ones
    const clear = (x: number) => [...flangeHoles, ...railHoles].every((h) => Math.abs(h.x * sx - x) >= w / 2 + screwSpec(h.m).nutAF / 2 + 1.6)
      && shafts.every(({ a, b }) => {
        const at = (sx * x - a[0]) / (b[0] - a[0]);
        return at < -0.2 || at > 1.2 || a[2] + (b[2] - a[2]) * at + shaftR + 1 < frameBottom + railT;
      });
    const outer = steps(out, wb / 2 + past + w / 2, 0.25);
    const in0 = wb / 2 - geo.rp - w / 2 - 4;
    // (between two screws of a spring hanger too)
    const between = hangerHoles.flatMap((h) => hangerHoles.filter((q) => Math.abs(q.x - h.x - 2 * HANGER_DX) < 0.1).map((q) => ((h.x + q.x) / 2) * sx)).filter((x) => x <= in0 && x > 0);
    const inner = [...between, ...steps(in0, Math.max(in0 - 40, sx * transX + trans.len / 2 + w / 2 + 1))].sort((p, q) => q - p);
    return { at: [...outer, ...inner].find(clear), any: outer[0] ?? inner[0] };
  };
  const shaftR = printDs ? uj.rb + 0.5 : dsD / 2 + 1;
  const xmW = [1, -1].every((sx) => xmPlace(sx, 14).at !== undefined) ? 14 : Math.min(14, xmNarrow);
  const xmM = xmW < 14 ? xmSmall : c.print.screw;
  const xmXs = [1, -1].map((sx) => {
    const q = xmPlace(sx, xmW);
    return sx * (q.at ?? q.any);
  });
  // a flange screw at `x`: its head, its nut and the nut's rest clear the cross members and the other screws in the channel
  const channelFree = (x: number): boolean => {
    const nutR = fsp.nutAF / Math.sqrt(3);
    const clear = (o: number, half: number) => Math.abs(x - o) >= half + nutR + 0.5;
    return xmXs.every((o) => Math.abs(x - o) >= xmW / 2 + (fsp.nutAF + 3) / 2 + 0.3) && railHoles.every((h) => clear(h.x, screwSpec(h.m).nutAF / 2 + 2))
      && flangeHoles.every((h) => clear(h.x, screwSpec(h.m).nutAF / Math.sqrt(3) + (h.free ? 0 : 1)));
  };
  // a flange screw near the end `sx` of a deck/tray: as near to `x` as its head and nut inside the channel clear
  // the cross members, the other flange screws and the spans `off` (what stands on or under the plate there).
  // null: no such place on this half
  const flangeX = (x: number, sx: number, reach: number, off: [number, number][] = []): number | null => {
    const nutR = fsp.nutAF / Math.sqrt(3);
    for (let d = 0; d <= reach; d++) for (const k of d <= 3 ? [-1, 1] : [-1]) {
      const q = x + k * sx * d;
      if (channelFree(q) && off.every(([a, b]) => q < a - nutR - 0.5 || q > b + nutR + 0.5)) return q;
    }
    return null;
  };
  const frameTop = frameBottom + railH;
  // Payload rides on a deck bolted to the top flanges: pick the longest stretch
  // of frame that nothing pokes through (motor + gearbox, axle-mounted servo).
  const busy: [number, number][] = [[Math.min(motorSpan[0], transX - trans.len / 2) - 4, Math.max(motorSpan[1], transX + trans.len / 2) + 4]];
  const free = freeIntervals(-L / 2 + 24, L / 2 - 24, busy);
  const [d0, d1] = free.reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a), [0, 0] as [number, number]);
  const deckS: Surface = { holes: [], keepouts: [], extraCuts: [] };
  const deckCx = (d0 + d1) / 2;
  // (screws from under the deck keep off the rails' flanges, or go through them)
  const flangeIn = W / 2 - Math.max(F, flangePad) - 1;
  const onRails: number[] = [];
  addPayload(ctx, deckS, d0 + 6, d1 - 6, frameTop + t, W - 8, 'centre', undefined, false, {
    feet: [{ x0: -L, x1: L, y0: flangeIn, y1: W }, { x0: -L, x1: L, y0: -W, y1: -flangeIn }],
    rail: { y0: flangeIn + 1, at: flangeY, thick: t + railT, hole: (x) => { onRails.push(x); flangeHoles.push({ x, m: c.print.screw }); }, clear: channelFree },
    ...(shafts.length ? { shaft: shaftR } : {}),
  });
  // the deck's own screws, unless its posts' ones hold it to the rails at that end
  const beside = deckS.holes.filter((h) => Math.abs(h.y) > flangeY - 9).map((h): [number, number] => [h.x - 4, h.x + 4]);
  for (const sx of [-1, 1]) {
    const x0 = deckCx + sx * ((d1 - d0) / 2 - 8);
    const x = flangeX(x0, sx, (d1 - d0) / 2 - 13, beside);
    if (x === null && onRails.some((q) => (q - deckCx) * sx > 0)) continue;
    flangeHoles.push({ x: x ?? x0, m: c.print.screw });
    for (const sy of [-1, 1]) deckS.holes.push({ x: x ?? x0, y: sy * flangeY, m: c.print.screw, seat: 0, below: railT, rest: true, note: 'верхняя площадка к лонжеронам' });
  }
  // the holes and keepouts are in vehicle X; the deck part is centred on deckCx
  for (const h of deckS.holes) h.x -= deckCx;
  for (const k of deckS.keepouts) k.x -= deckCx;
  const deck = chassisPlate({ L: d1 - d0, W, t, r: 4, pattern: c.body.lightening, holes: deckS.holes, keepouts: deckS.keepouts, tol });
  for (const deckId of printFlat(ctx, 'top-deck', 'Верхняя площадка', 'chassis', deck, { L: d1 - d0, W, t, holesX: deckS.holes.map((h) => h.x) }, { note: 'На верхних полках лонжеронов' })) ctx.place(deckId, T().move(deckCx, 0, frameTop), [0, 0, 1.6]);
  ctx.boltPlate(deckS.holes.map((h) => ({ ...h, x: h.x + deckCx })), frameTop, t, 'верхняя площадка');
  s.keepouts.push({ x: transX, y: 0, w: trans.len + 30, h: 40 });
  if (motorSpan[0] < -trayL / 2 || motorSpan[1] > trayL / 2) ctx.warn('info', 'Мотор выступает за нижнюю площадку — проверьте зазор до кардана');
  const guard = sumpHalfLen(trans.len);
  const underTray = [...hangerXs.map((x): [number, number] => [x - hangerHalf, x + hangerHalf]), ...(sumpDepth > 0 && caseW / 2 > flangeY - 4 ? [[transX - guard, transX + guard] as [number, number]] : [])];
  for (const sx of [-1, 1]) {
    const at = flangeX(sx * (trayL / 2 - 8), sx, trayL / 2 - 12, underTray);
    // the link hangers' screws go through the tray and the rails too: they hold that end
    if (at === null && hangerXs.some((h) => h * sx > 0)) continue;
    const x = at ?? sx * (trayL / 2 - 8);
    flangeHoles.push({ x, m: c.print.screw });
    for (const sy of [-1, 1]) s.holes.push({ x, y: sy * flangeY, m: c.print.screw, seat: railT, flip: true, rest: true, note: 'площадка рамы к лонжеронам: снизу; гайки в швеллере у стенки не проворачиваются' });
  }
  const tray = diff(chassisPlate({ L: trayL, W, t, r: 4, pattern: c.body.lightening, holes: s.holes, keepouts: s.keepouts, tol }), ...trayCuts.map((k) => move(k, 0, 0, -(frameBottom - t))));
  const trayAvoid = s.keepouts.map((k): [number, number] => [k.x - k.w / 2 - 12, k.x + k.w / 2 + 6]);
  for (const trayId of printFlat(ctx, 'tray', 'Площадка рамы', 'chassis', tray, { L: trayL, W, t, holesX: s.holes.map((h) => h.x), avoid: trayAvoid }, { note: 'Крепится к нижним полкам лонжеронов' })) ctx.place(trayId, T().move(0, 0, frameBottom - t), [0, 0, -0.8]);
  ctx.boltPlate(s.holes, frameBottom - t, t, 'площадка рамы');
  // cross members sit between the flanges, screwed through the web
  const xmH = railH - 2 * railT - 0.4;
  for (const cx of xmXs) railHoles.push({ x: cx, z: railH / 2, m: xmM, fix: { inT: xmFlange(xmM, tol), outT: 0, trap: true, what: 'поперечина' } });
  // a rail longer than the bed: butt joints, each with a splice plate bolted to the outside of the web
  // (screws from inside the channel, nuts in the plate), away from every hole and cross member
  const splice = railSplice({ w: railH - 0.6, m: c.print.screw, tol });
  const railAvoid: [number, number][] = [
    // web holes: their screw heads/nuts on the outer face stay off the plate (cross members, brackets)
    ...railHoles.map((h): [number, number] => [h.x - splice.len / 2 - 4, h.x + splice.len / 2 + 4]),
    // vertical flange bolts: the cut itself stays clear of them
    ...flangeHoles.map((h): [number, number] => [h.x - 5, h.x + 5]),
    // their nuts (and heads) inside the channel stay off the heads of the plate's screws
    ...(cutPlan(L, maxPieceLen(railH, c.print.bedX, c.print.bedY), []).length ? flangeHoles.flatMap((h) => spliceScrews(c.print.screw).map((dx): [number, number] => {
      const r = screwSpec(h.m).nutAF / Math.sqrt(3) + Math.max(fsp.headD, screwHead(c.print.screw, c.print.screwHead).d) / 2 + 0.4;
      return [h.x - dx - r, h.x - dx + r];
    })) : []),
    // parts bolted to the outer web face: the plate stays clear of them
    ...webBusy.map(([a, b]): [number, number] => [a - splice.len / 2 - 2, b + splice.len / 2 + 2]),
  ];
  const railCuts = cutPlan(L, maxPieceLen(railH, c.print.bedX, c.print.bedY), railAvoid);
  for (const xj of railCuts) for (const dx of spliceScrews(c.print.screw)) railHoles.push({ x: xj + dx, z: railH / 2, m: c.print.screw, fix: { inT: 0, outT: splice.thick, headIn: true, what: 'накладка стыка лонжерона' } });
  const railNode = frameRail({ L, H: railH, F, t: railT, holes: railHoles, flangeHoles, flangeOff, flangePad, tol, pattern: true });
  // print frame: web on bed (z ∈ [0,t]), flanges up; vehicle: web vertical at y = ±railY, flanges inward
  const railTfs: [Tf, V3][] = [
    [T().move(0, 0, -railT / 2).rot(90, 0, 0).move(0, railY, frameBottom + railH / 2), [0, 1, 0]],
    [T().move(0, 0, -railT / 2).rot(-90, 0, 0).move(0, -railY, frameBottom + railH / 2), [0, -1, 0]],
  ];
  const railPieces = buttSplit(railNode, railCuts, { w: railH, zLo: 0, zHi: F, gap: 0.3 });
  const nR = railPieces.length;
  railPieces.forEach((piece, i) => {
    const where = i === 0 ? 'задняя' : i === nR - 1 ? 'передняя' : 'средняя';
    const id = nR > 1
      ? printPart(ctx, `frame-rail-${i + 1}`, `Лонжерон ${L} мм, часть ${i + 1} из ${nR} (${where})`, 'chassis', piece, { finish: 'accent', note: 'Печать стенкой вниз; части стыкуются накладкой снаружи на 4 винтах' })
      : printPart(ctx, 'frame-rail', `Лонжерон ${L} мм`, 'chassis', piece, { finish: 'accent', note: 'Печать стенкой вниз' });
    for (const [tf, ex] of railTfs) ctx.place(id, tf, ex);
  });
  for (const h of railHoles) {
    if (!h.fix) continue;
    const f = h.fix;
    const yOut = railY + railT / 2 + f.outT;
    const yIn = railY - railT / 2 - f.inT;
    for (const sy of [-1, 1]) {
      const pOut: V3 = [h.x, sy * yOut, frameBottom + h.z];
      const pIn: V3 = [h.x, sy * yIn, frameBottom + h.z];
      if (f.headIn) ctx.bolt(pOut, pIn, h.m, f.what, { nut: 'plain', trap: true });
      else ctx.bolt(pIn, pOut, h.m, f.what, f.trap ? { nut: 'plain', trap: true } : { nut: 'lock', ...(f.csk ? { csk: true } : {}) });
    }
  }
  if (railCuts.length) {
    const spId = printPart(ctx, 'rail-splice', 'Накладка стыка лонжерона', 'chassis', splice.node, { note: 'Снаружи на стенке лонжерона поперёк стыка, карманами для гаек наружу; винты изнутри швеллера' });
    // print frame of the rail: web z ∈ [0, railT], outer face at z = 0; the plate lies under it, nut traps outward
    for (const xj of railCuts) for (const [tf, ex] of railTfs) ctx.place(spId, T().rot(180, 0, 0).move(xj, 0, 0).then(tf), ex);
  }
  const xmSpan = 2 * railY - railT;
  const xm = crossMember({ span: xmSpan, w: xmW, h: xmH, t: 3, tol, m: xmM, holeZ: railH / 2 - (railT + 0.2) });
  const xmId = printPart(ctx, 'cross-member', 'Поперечина', 'chassis', xm);
  for (const cx of xmXs) ctx.place(xmId, T().move(cx, 0, frameBottom + railT + 0.2), [0, 0, 0.4]);
  if (c.body.bumpers) addBumpers(ctx, L / 2 + 1, -L / 2 - 1, frameTop - railT - tongue.t, W + 20, false, undefined, { tongue, flange: railT });
  ctx.dim('Колёсная база', [-wb / 2, ht + g.w / 2 + 8, 0.5], [wb / 2, ht + g.w / 2 + 8, 0.5]);
  ctx.dim('Клиренс под мостом', [wb / 2 + geoms.front.rp + 6, 0, 0], [wb / 2 + geoms.front.rp + 6, 0, R - geoms.front.rp]);
  ctx.dim('Клиренс рамы', [0, -W / 2 - 6, 0], [0, -W / 2 - 6, clearEff]);
  const ratio = (d.spur / d.pinion) * (d.ring / d.ringPinion);
  ctx.stats.gearRatio = ratio;
  if (R - geoms.front.rp < 10) ctx.warn('warn', `Клиренс под редуктором моста всего ${(R - geoms.front.rp).toFixed(0)} мм — увеличьте колёса или уменьшите коронную шестерню`);
  if (c.make.axles === 'print') ctx.warn('warn', 'Печатные оси в ведущих мостах быстро изнашиваются — рекомендуется стальной пруток');
}

/**
 * Steering arm length and Ackermann angle of a solid axle's knuckles (kingpin at |y| = kp). The tie rod
 * on the arm tops (`armTop` over the axle) swings toward the axle at lock: the arm is lengthened until
 * the solved rod stays behind the diff housing (radius `rp`) all the way.
 */
function solidSteerArm(c: Config, kp: number, rp: number, armTop: number): { la: number; alpha: number } {
  const alpha = c.steering.ackermann ? Math.atan2(kp, c.body.wheelbase) : 0;
  if (c.steering.armLen > 0) return { la: c.steering.armLen, alpha };
  const base = Math.max(16, Math.min(24, c.body.wheelbase * 0.09));
  const back = Math.sqrt(Math.max(0, (rp + 1.5) ** 2 - armTop ** 2)) + 0.8;
  for (let la = base; la <= 32; la += 0.5) {
    const a: [number, number] = [-la * Math.cos(alpha), -la * Math.sin(alpha)];
    const kin: SteerKin = { kL: [0, kp], aL: a, kR: [0, -kp], aR: [a[0], -a[1]], tie: { inst: [] } };
    if (linkageFrontX(kin, c.steering.maxAngle, rp + 2, 4) <= -back) return { la, alpha };
  }
  return { la: base, alpha };
}

/** From `a` down to `b` in 1 mm steps; nothing when `b` is above. */
const steps = (a: number, b: number, by = 1): number[] => Array.from({ length: Math.max(0, Math.floor((a - b) / by) + 1) }, (_, i) => a - i * by);

/** Above this a driveshaft joint's angle is flagged. */
const UJ_ANGLE_WARN = 30;

/** A Hooke joint bent `deg`: the driven side's speed swings between cos β and 1/cos β of the driving side's, in %. */
function hookeRange(deg: number): [number, number] {
  const k = Math.cos((deg * Math.PI) / 180);
  return [Math.round(100 * k), Math.round(100 / k)];
}

/** Thickness of the drag link, and the horn extension's hub radius (`hornExtension`). */
const DRAG_T = 3;
const HORN_HUB_R = 6;
/** The servo of a solid axle turns at most about this much either way over the whole lock. */
const DRAG_THROW = (40 * Math.PI) / 180;

/**
 * The steering servo of a solid front axle and its drag link, in the axle's own frame (axle centre at the
 * origin). The servo stands in front of the diff housing on the axle itself, so the suspension's travel
 * neither steers the wheels nor reaches the link; its horn points back over the tube, and the link runs across
 * the car to a forward arm on the right knuckle: near square to the arm all the way, no dead point.
 */
interface SolidDrag {
  /** the right knuckle's forward arm from its kingpin at rest: x forward, y outboard */
  arm: [number, number];
  /** spline axis, height of the spline's top and of the horn plate's top */
  x: number;
  y: number;
  splineZ: number;
  hornTop: number;
  /** the servo body: rear face, centre across the car */
  x0: number;
  cy: number;
  /** horn length, and how far the boss at its end hangs under it */
  horn: number;
  drop: number;
  /** underside of the link at the horn pin and at the arm; the foot of its far eye stands on the arm */
  pinZ: number;
  tipZ: number;
  foot: number;
  /** highest the link's top gets at |y| ≥ `y` on its right half over the whole lock */
  topFrom: (y: number) => number;
  /** farthest back the link's rear edge gets between |y| = `y0` and `y1` on its right half over the whole lock */
  rearIn: (y0: number, y1: number) => number;
}

/** Linkage of a solid axle: the tie rod behind it and, with `drag`, the servo's horn and link in front. */
function solidKin(ax: number, kp: number, steerArm: { la: number; alpha: number }, drag?: Pick<SolidDrag, 'arm' | 'x' | 'y' | 'horn'>, inst = { tie: -1, horn: -1, link: -1 }): SteerKin {
  const [x, y] = [-steerArm.la * Math.cos(steerArm.alpha), -steerArm.la * Math.sin(steerArm.alpha)];
  return {
    kL: [ax, kp], aL: [x, y], kR: [ax, -kp], aR: [x, -y],
    tie: { inst: [inst.tie] },
    ...(drag ? {
      horn: { inst: [inst.horn], pivot: [ax + drag.x, drag.y] as [number, number], pin: [ax + drag.x - drag.horn, drag.y] as [number, number] },
      links: [{ inst: inst.link, to: -1 as const, arm: [drag.arm[0], -drag.arm[1]] as [number, number] }],
    } : {}),
  };
}

function solidDrag(c: Config, geo: AxleHousingGeom, o: { kingOff: number; gap: number; armTop: number; wi: number; railIn: number; steerArm: { la: number; alpha: number } }): SolidDrag {
  const sv = c.servo;
  const max = c.steering.maxAngle;
  const kp = geo.half + o.kingOff;
  const cg = cHubGeom(geo, o.kingOff, o.gap);
  // the arm leans outboard as far as the tyre's inner face lets it, and is long enough for the boss at its tip
  // to pass in front of the C-hub's pad when the wheel's front turns inboard (the outer wheel of a left turn)
  const inward = (solveSteer(solidKin(0, kp, o.steerArm), max).right * Math.PI) / 180;
  const outward = (max * Math.PI) / 180;
  const dy = Math.max(0, Math.min(2.7, o.wi - kp - 0.5 - DRAG_EYE_R));
  let la = cg.padX1 + DRAG_EYE_R + 0.5;
  while (la < 34 && la * Math.cos(inward - Math.asin(dy / la)) - DRAG_EYE_R < cg.padX1 + 0.4) la += 0.5;
  const lean = Math.asin(dy / la);
  const travel = Math.max(la * Math.sin(inward - lean) + dy, la * Math.sin(outward + lean) - dy);
  const x0 = geo.rp * pumpkinSquash(geo) + 0.6;
  const x = x0 + sv.bodyW / 2;
  // the spline end towards the arm, the body in the middle of the car; in a narrow frame further left, so that
  // the horn's end swings clear of the right rail
  const toEnd = sv.bodyL / 2 - sv.shaftX;
  const y = -Math.min(toEnd, o.railIn - 0.5 - HORN_EYE_R - travel);
  const cy = y + toEnd;
  const arm: [number, number] = [Math.sqrt(la * la - dy * dy), dy];
  const hw = (HORN_EYE_R * 1.3) / 2;
  // joints of the link over the whole lock
  const lock = (horn: number) => {
    const out: { H: [number, number]; D: [number, number] }[] = [{ H: [x - horn, y], D: [arm[0], -kp - dy] }];
    for (const deg of [max, -max]) solveSteer(solidKin(0, kp, o.steerArm, { arm, x, y, horn }), deg, 1, (p) => p.H && p.D && out.push({ H: p.H, D: p.D }));
    return out;
  };
  // the horn: long enough for its throw, and for its end and the link to pass behind the servo's body
  let horn = Math.ceil(2 * Math.max(travel / Math.sin(DRAG_THROW), (sv.bodyW / 2 + HORN_EYE_R + 0.5) / Math.cos(DRAG_THROW))) / 2;
  const yEnd = cy - sv.bodyL / 2;
  const behind = (ps: { H: [number, number]; D: [number, number] }[]) => ps.every(({ H, D }) => {
    const q = Math.min(1, Math.max(0, (H[1] - yEnd) / (H[1] - D[1])));
    return H[0] + (D[0] - H[0]) * q + hw * 1.05 <= x0 - 0.4;
  });
  let poses = lock(horn);
  for (let i = 0; i < 16 && !behind(poses); i++) poses = lock((horn += 0.5));
  // over the C-hub's upper plate at the arm; as low as the ball round the diff lets it at the horn
  const tipZ = o.gap / 2 + cg.tabH + 0.3;
  let pinZ = tipZ;
  const hd = screwHead(2, c.print.screwHead);
  for (const { H, D } of poses) {
    for (let i = 0; i < 8; i++) {
      const over = (r: number, d: number) => pumpkinTop(geo, H[0] + r * Math.cos((i * Math.PI) / 4), H[1] + r * Math.sin((i * Math.PI) / 4)) + d;
      // the eye, and the head of the screw that comes from under it
      pinZ = Math.max(pinZ, over(HORN_EYE_R, 0.4), over(hd.d / 2 + 0.3, hd.h + 0.8));
    }
    const l = Math.hypot(D[0] - H[0], D[1] - H[1]);
    const n = [(-(D[1] - H[1]) / l) * hw, ((D[0] - H[0]) / l) * hw];
    for (let q = 0; q < 0.7; q += 0.05) for (const k of [-1, 0, 1]) {
      const h = pumpkinTop(geo, H[0] + (D[0] - H[0]) * q + k * n[0], H[1] + (D[1] - H[1]) * q + k * n[1]);
      if (h > 0) pinZ = Math.max(pinZ, (h + 0.4 - tipZ * q) / (1 - q));
    }
  }
  // the servo's bottom no lower than the diff housing's; what is left over the link hangs from the horn as a boss
  const splineZ = Math.max(sv.shaftTopZ - geo.rp, pinZ + DRAG_T + 0.2);
  let drop = splineZ - (pinZ + DRAG_T + 0.2);
  if (drop < 0.6) {
    pinZ += drop;
    drop = 0;
  }
  const topFrom = (yMin: number): number => Math.max(...poses.map(({ H, D }) => {
    const q = Math.min(1, Math.max(0, (H[1] + yMin) / (H[1] - D[1])));
    return pinZ + (tipZ - pinZ) * q + DRAG_T;
  }));
  const rearIn = (y0: number, y1: number): number => Math.min(...poses.flatMap(({ H, D }) => [y0, y1].map((yy) => {
    const q = Math.min(1, Math.max(0, (H[1] + yy) / (H[1] - D[1])));
    return H[0] + (D[0] - H[0]) * q - hw * 1.05;
  })));
  return { arm, x, y, splineZ, hornTop: splineZ + HORN_EXT_T, x0, cy, horn, drop, pinZ, tipZ, foot: tipZ - o.armTop - 0.3, topFrom, rearIn };
}

function addSolidSteering(ctx: Ctx, o: { ax: number; R: number; kp: number; rt: number; wi: number; gap: number; jointR: number; jointH: number; tol: number; steerArm: { la: number; alpha: number }; drag: SolidDrag; journal?: { r: number; len: number } }): [number, number] {
  const c = ctx.cfg;
  const { ax, R, kp, gap, tol, drag } = o;
  // the arm rides over the tube end when the knuckle turns
  const armZ = Math.max(gap / 2 - 2.5, o.rt + 2.5);
  const { la, alpha } = o.steerArm;
  const arm: [number, number] = [-la * Math.cos(alpha), -la * Math.sin(alpha)];
  const kg = { gap, stubLen: Math.max(4, o.wi - kp - 1), arm, armZ };
  const ko = { axleD: c.drive.axleD, tol, kingpinM: 3, jointR: o.jointR, jointH: o.jointH, ...(o.journal ? { journal: o.journal } : {}) };
  const kpl = knucklePrint(knuckle(kg, ko), kg);
  const kpr = knucklePrint(mirror(knuckle(kg, { ...ko, drag: drag.arm }), 0, 1, 0), kg);
  const klId = printPart(ctx, 'knuckle-l', 'Поворотный кулак левый', 'steering', kpl.node, { note: 'Печать вверх ногами, рычагом на стол (ось шкворня по Z)' });
  const krId = printPart(ctx, 'knuckle-r', 'Поворотный кулак правый', 'steering', kpr.node, { note: 'Печать вверх ногами, рычагами на стол (ось шкворня по Z); передний рычаг — под тягу серво' });
  const kli = ctx.place(klId, kpl.toVehicle.then(T().move(ax, kp, R)), [0, 1, 0]);
  const kri = ctx.place(krId, kpr.toVehicle.then(T().move(ax, -kp, R)), [0, -1, 0]);
  const armTipZ = R + knuckleArm(kg).top;
  ctx.steer.push({ label: 'левое', pivot: [ax, kp, R], axis: [0, 0, 1], members: [kli], wheelAt: { x: ax, side: 1 }, tip: [ax + arm[0], kp + arm[1], armTipZ] });
  ctx.steer.push({ label: 'правое', pivot: [ax, -kp, R], axis: [0, 0, 1], members: [kri], wheelAt: { x: ax, side: -1 }, tip: [ax + arm[0], -kp - arm[1], armTipZ] });
  if (o.jointR) {
    const chamber = (o.jointH || o.jointR) + 0.8; // the joint turns below the upper screw, above the lower one
    for (const sy of [1, -1]) for (const sz of [1, -1]) ctx.bolt([ax, sy * kp, R + sz * (chamber + 0.2)], [ax, sy * kp, R + sz * (gap / 2 + 4)], 3, 'шкворень', { note: 'шкворни: сверху и снизу кулака, шарнир между ними' });
  } else {
    for (const sy of [1, -1]) ctx.bolt([ax, sy * kp, R - gap / 2 - 4], [ax, sy * kp, R + gap / 2 + 4], 3, 'шкворень', { nut: 'lock' });
  }
  const armTop = knuckleArm(kg).top;
  const tipL: V3 = [ax + arm[0], kp + arm[1], R + armTop];
  const tipR: V3 = [ax + arm[0], -kp - arm[1], R + armTop];
  const tie = alignX(tipR, tipL);
  const lid = c.make.links === 'print'
    ? printPart(ctx, `link-${Math.round(tie.len)}`, `Рулевая тяга ${Math.round(tie.len)} мм`, 'steering', link(tie.len, { eyeR: 4, hole: 3.4, t: 4 }), { finish: 'accent' })
    : buyPart(ctx, `link-${Math.round(tie.len)}`, 'Рулевая тяга', 'steering', rodEndMock(tie.len, { t: 4, z0: 0, holes: [3.4, 3.4] }), 'steel');
  const tieInst = ctx.place(lid, tie.tf, [0, 0, 0.6]);
  const armLow = R + Math.max(knuckleArm(kg).z0, armTop - 8);
  for (const q of [tipL, tipR]) ctx.bolt([q[0], q[1], armLow], [q[0], q[1], q[2] + 4], 3, 'рулевая тяга к кулаку');
  if (c.make.links === 'buy') ctx.buy('drivetrain', 'Тяга M3 с шаровыми наконечниками', `${Math.round(tie.len)} мм`, 1);

  // the servo on its two arms in front of the diff housing, spline up, its long side across the car
  const sv = c.servo;
  const svId = buyPart(ctx, 'servo', sv.name, 'steering', servoMock(sv), 'servo');
  ctx.place(svId, T().rot(0, 0, 90).move(ax + drag.x, drag.cy, R + drag.splineZ - sv.shaftTopZ), [0.8, 0, 1]);
  ctx.buy('electronics', 'Сервопривод', `${sv.name}, ${sv.torque} кг·см`, 1);
  earBolts(ctx, sv, T().rot(0, 0, 90).move(ax + drag.x, drag.cy, R + drag.splineZ - sv.shaftTopZ), Math.min(8, drag.splineZ - sv.shaftTopZ + sv.flangeZ - 1), 'серво к переднему мосту');
  // printed plate down, its boss up: turned over in the vehicle, the horn pointing back
  const hornId = printPart(ctx, 'horn-ext', 'Удлинитель качалки', 'steering', hornExtension(drag.horn, drag.drop), { finish: 'accent' });
  const hornInst = ctx.place(hornId, T().rot(180, 0, 0).move(0, 0, HORN_EXT_T).rot(0, 0, 180).move(ax + drag.x, drag.y, R + drag.splineZ), [0.8, 0, 1.8]);
  // the drag link hangs under the horn's end and stands on the right knuckle's forward arm with its foot
  const dl = alignX([ax + drag.x - drag.horn, drag.y, R + drag.pinZ], [ax + drag.arm[0], -kp - drag.arm[1], R + drag.tipZ]);
  const dlId = printPart(ctx, `drag-link-${Math.round(dl.len)}`, `Тяга серво ${Math.round(dl.len)} мм`, 'steering', link(dl.len, { eyeR: HORN_EYE_R, hole: 2.2, hole2: 3.4, t: DRAG_T, foot: { r: DRAG_EYE_R, h: drag.foot } }), { finish: 'accent', note: 'Печать плашмя, стойкой вверх; на машине стойка смотрит вниз, на передний рычаг правого кулака. У качалки — винт M2 снизу, у кулака — M3' });
  const dlInst = ctx.place(dlId, T().rot(180, 0, 0).move(0, 0, DRAG_T).then(dl.tf), [0.6, 0, 1.3]);
  ctx.kin = solidKin(ax, kp, o.steerArm, drag, { tie: tieInst, horn: hornInst, link: dlInst });
  ctx.linkage.push(lid, dlId, hornId);
  const [hx, hy] = [ax + drag.x - drag.horn, drag.y];
  // a link that runs downhill: the screws' heads rest on the eyes' high edges
  const slope = Math.abs(drag.pinZ - drag.tipZ) / Math.hypot(ax + drag.x - drag.horn - ax - drag.arm[0], drag.y + kp + drag.arm[1]);
  ctx.bolt([hx, hy, R + drag.hornTop], [hx, hy, R + drag.pinZ - slope * (screwSpec(2).headD / 2 + 0.3)], 2, 'тяга серво к качалке', { note: 'тяга серво к качалке, снизу' });
  const [kx, ky] = [ax + drag.arm[0], -kp - drag.arm[1]];
  ctx.bolt([kx, ky, armLow], [kx, ky, R + drag.tipZ + DRAG_T + slope * (screwSpec(3).headD / 2 + 0.5)], 3, 'тяга серво к рычагу кулака');
  ctx.explain(['servo', 'horn-ext', 'drag-link'], ['frame-rail', 'cross-member', 'bumper', 'tray', 'top-deck', 'leaf-spring', 'spring-hanger'], 'серво стоит на переднем мосту, качалка и тяга ходят под рамой и между лонжеронами: рама узкая или низкая', 'body.width', 'body.clearance', 'body.length', 'servo.shaftTopZ');
  return [kli, kri];
}

// ------------------------------------------------------------------ tank

/**
 * The TPU belt round `circles` (its centre line; the sprocket first, the idler last): its teeth a sprocket tooth
 * apart, printed standing on its edge in the shape it runs in. Longer than the bed, it is cut on its straight
 * runs (each cut clear of the teeth) into pieces joined by hinges on a pin. Returns the piece ids, each to be
 * placed once per side.
 */
function addBelt(ctx: Ctx, bs: BeltSpec, circles: Circle2[], o: { rearX: number; frontX: number; rwX0: number; rwX1: number }): { ids: string[]; toothAt: number } {
  const c = ctx.cfg;
  const tr = c.tracks;
  const spr = circles[0];
  const idl = circles[circles.length - 1];
  const n = Math.max(8, Math.round(beltPath(circles, 8).length / ((2 * Math.PI * spr.r) / tr.sprocketTeeth)));
  const { node, teeth } = trackBelt(circles, n, bs);
  ctx.stats.beltTeeth = n;
  // the tooth at the back of the sprocket (vehicle XZ angle, deg): the sprocket turns to seat it in a valley
  const onSpr = teeth.filter((p) => Math.abs(Math.hypot(p.x - spr.x, p.z - spr.z) - spr.r) < 0.01).map((p) => (Math.atan2(p.z - spr.z, p.x - spr.x) * 180) / Math.PI);
  const toothAt = onSpr.length ? onSpr.reduce((b, a) => (Math.abs(a) > Math.abs(b) ? a : b)) : 180;
  const outer = bs.t / 2 + bs.grouserH;
  const topY = spr.z + spr.r;
  const botY = circles[1].z - circles[1].r;
  const x0 = o.rearX - spr.r - outer;
  const x1 = o.frontX + idl.r + outer;
  const H = topY + outer;
  const rk = beltKnuckleR(bs, tr.pinD);
  const maxL = maxPieceLen(H, c.print.bedX, c.print.bedY);
  if (tr.width > c.print.bedZ) ctx.warn('error', `Ремень шириной ${tr.width} мм печатается стоя на ребре: он выше стола по Z (${c.print.bedZ} мм)`, 'tracks.width', 'tracks.kind');
  // a cut on a run: the nearest point to `target` a knuckle's reach from every tooth
  const m = bs.lugD / 2 + rk + 0.5;
  const pick = (y: number, lo: number, hi: number, target: number): number | null => {
    let best: number | null = null;
    for (let x = lo; x <= hi; x += 0.1) {
      if (teeth.some((p) => Math.hypot(p.x - x, p.z - y) < m)) continue;
      if (best === null || Math.abs(x - target) < Math.abs(best - target)) best = x;
    }
    return best;
  };
  let cuts: { top: V2; bot: V2 }[] = [];
  if (x1 - x0 > maxL) {
    let found = false;
    for (let k = 2; k <= 8 && !found; k++) {
      const cs: { top: V2; bot: V2 }[] = [];
      for (let j = 1; j < k; j++) {
        const target = x0 + ((x1 - x0) * j) / k;
        const tx = pick(topY, o.rearX + rk + 1, o.frontX - rk - 1, target);
        const bx = pick(botY, o.rwX0 + rk + 1, o.rwX1 - rk - 1, target);
        if (tx === null || bx === null) break;
        cs.push({ top: [tx, topY], bot: [bx, botY] });
      }
      if (cs.length !== k - 1) continue;
      const ends = [x0, ...cs.flatMap((q) => [Math.min(q.top[0], q.bot[0]) - rk - 0.4, Math.max(q.top[0], q.bot[0]) + rk])];
      ends.push(x1);
      let ok = true;
      for (let j = 0; j < k; j++) ok &&= ends[2 * j + 1] - ends[2 * j] <= maxL && (j === 0 || cs[j - 1].top[0] < (cs[j]?.top[0] ?? Infinity) - 2 * rk - 2);
      if (ok) {
        cuts = cs;
        found = true;
      }
    }
    if (!found) ctx.warn('error', `Ремень гусеницы (${Math.round(x1 - x0)}×${Math.round(H)} мм) не делится на части под стол ${c.print.bedX}×${c.print.bedY} мм — уменьшите базу или возьмите траки`, 'tracks.kind', 'body.wheelbase');
  }
  const k = cuts.length + 1;
  const note = `TPU 95A, печать стоя на ребре — в той форме, в какой ремень стоит на машине: без поддержек и без натяжения; ${n} зубьев${k > 1 ? `. Части соединяются шарнирами: ось — филамент Ø${tr.pinD}×${tr.width + 2} мм, концы оплавить` : ''}`;
  if (k === 1) return { ids: [printPart(ctx, 'track-belt', 'Ремень гусеницы', 'drive', node, { finish: 'tpu', material: 'TPU', note })], toothAt };
  ctx.buy('material', 'Филамент как оси шарниров ремня', `Ø${tr.pinD}×${tr.width + 2} мм`, 2 * 2 * (k - 1));
  ctx.warn('info', `Ремень гусеницы длиннее стола: печатается из ${k} частей на борт, они соединяются шарнирами на оси Ø${tr.pinD} мм`, 'tracks.kind');
  return { ids: splitBelt(node, cuts, bs, tr.pinD, c.print.tol).map((piece, j) => printPart(ctx, `track-belt-${j + 1}`, `Ремень гусеницы, часть ${j + 1} из ${k}`, 'drive', piece, { finish: 'tpu', material: 'TPU', note })), toothAt };
}

/** A tank's gearboxes may stand out past the hull's end by this much: the rest rests on it. */
const TT_HANG = 8;
/** The side plates' lips on the hull reach this far past the edge the payload keeps. */
const HULL_LIP_RIM = 3.5;

/** See `buildTank`. */
type Stood = 0 | 1 | 2 | 3;

/**
 * How far from the middle (toward `end`: 1 ahead, -1 behind) a point at height z may stand and still be inside
 * the track's loop, as an obstacle meets it: a wall, a ramp or a step from below. `out`: the track's outside from `circles`.
 */
function trackReach(circles: Circle2[], out: number, z: number, end: number): number {
  let x = Infinity;
  for (let a = 0; a < 90; a++) {
    const [ca, sa] = [Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180)];
    x = Math.min(x, (Math.max(...circles.map((ci) => ca * end * ci.x - sa * ci.z + ci.r)) + out + sa * z) / ca);
  }
  return x;
}

/**
 * How well everything stood: 3 — all of it, 2 — no room for the side plates' lips, 1 — a screw off the plate, 0 — none for the battery or the
 * electronics (see `addPayload`). `proud`: the hull may stand out of the tracks.
 */
function buildTank(ctx: Ctx, proud = false): Stood {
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
  // TPU belt: tooth bars on its inner face, the road wheels run on their tops
  const bs = tr.kind === 'belt' ? beltSpec(tr.pitch, tr.beltT, tr.width, Rs, rr) : null;
  // the track's depth from a road wheel's rim to the ground, and out from the sprocket's pitch circle
  const under = bs ? bs.toothH + bs.t + bs.grouserH : tr.linkThickness;
  const outR = bs ? bs.e + bs.t + bs.grouserH : tr.linkThickness;
  const rwZ = rr + under;
  const m = c.motor;
  const tt = m.kind === 'tt' && !!m.gearbox;
  // N20-style gearmotors turn the sprocket straight off their shaft (no gear stage), like the skid-steer
  const coax = m.kind === 'n20' && !!m.gearbox;
  // gear stage (130/280… motors): the spur turns inside the hull, above its floor
  const spurR = !tt && !coax ? gearOuterR(c.drive.module, c.drive.spur) : 0;
  const ttHalf = tt ? Math.max(m.gearbox!.w, m.d) / 2 + 2.5 : coax ? m.d / 2 + 1.5 : spurR + 1.5;
  const hc = Math.max(Rs + outR + 6, rwZ + 4, zTop - 2, zTop + ttHalf);
  const s: Surface = { holes: [], keepouts: [], extraCuts: [] };
  const rearX = -wb / 2;
  const frontX = wb / 2;
  // road wheels between sprocket and idler
  const n = tr.roadWheels;
  // first/last wheel just clear of the sprocket teeth and the idler (they sit higher)
  const RsOut = bs ? Rs + 0.55 * bs.sprPinD + 1 : Rs + tr.linkThickness / 2 + 2;
  const dxEnd = Math.sqrt(Math.max(0, (RsOut + rr + 2) ** 2 - (hc - rwZ) ** 2));
  const span0 = rearX + Math.max(dxEnd, rr + 2);
  const span1 = frontX - Math.max(dxEnd, rr + 2);
  const rwXs = n === 1 ? [(span0 + span1) / 2] : Array.from({ length: n }, (_, i) => span0 + ((span1 - span0) * i) / (n - 1));
  if (n > 1 && (span1 - span0) / (n - 1) < tr.roadWheelD + 2) ctx.warn('error', 'Катки перекрываются — уменьшите их диаметр или количество, или увеличьте базу');
  // the track's centre line round sprocket, road wheels and idler (counter-clockwise seen from +Y)
  const circles: Circle2[] = bs
    ? [
      { x: rearX, z: hc, r: Rs + bs.e + bs.t / 2 },
      ...rwXs.map((x) => ({ x, z: rwZ, r: rr + bs.toothH + bs.t / 2 })),
      { x: frontX, z: hc, r: Rs + bs.e + bs.t / 2 },
    ]
    : [
      { x: rearX, z: hc, r: Rs },
      ...rwXs.map((x) => ({ x, z: rwZ, r: rr + tr.linkThickness / 2 - tr.linkThickness / 2 })),
      { x: frontX, z: hc, r: Rs - 1 },
    ].map((ci) => ({ ...ci, r: ci.r + tr.linkThickness / 2 }));
  // side plates
  const plateL = wb + 2 * Rs + 10;
  const zLow = rwZ - 5.5;
  const zHigh = Math.max(hc + Rs * 0.5 + 4, zTop + 16);
  const plateH = zHigh - zLow;
  const pcz = (zHigh + zLow) / 2;
  // gearmotors with short shafts (TT, N20) sit inside the hull: the sprocket reaches them with a hub boss
  // through the side plate, from its inner face to just off the motor mount
  const sprIn = yTrack - tr.width / 2; // sprocket inner face
  const shaftD = tt || coax ? m.shaftD : c.drive.axleD;
  const bossR = shaftD / 2 + 2.4;
  const ttY = tt ? W / 2 - 3 - (m.gearbox!.h + 8) / 2 - 0.5 : 0; // TT output axis, inside the hull lips
  const coaxWall = c.drive.mountWall > 0 ? c.drive.mountWall : 3;
  const coaxFace = W / 2 - 3.5; // N20 mount wall: just inside the side plate
  // TT: gearbox face (h across the shaft) plus its 0.5 mm output bushing; N20: the mount wall
  const motorFace = tt ? ttY + m.gearbox!.h / 2 + 0.5 : coax ? coaxFace : 0;
  const bossLen = tt || coax ? Math.max(0, sprIn - motorFace - 0.5) : 0;
  const reach = tt || coax ? motorFace - (coax ? coaxWall : 0) + m.shaftLen - (sprIn - bossLen) : 0; // shaft length inside the boss/hub
  if ((tt || coax) && reach < 4) ctx.warn('error', `Вал ${m.name} (${m.shaftLen} мм) почти не входит в ступицу звезды (${reach.toFixed(1)} мм)`, 'body.track', 'body.width');
  const motorHalf = tt ? m.gearbox!.len / 2 + 14 : coax ? Math.max(m.d + 16, 30) / 2 + 2 : 18;
  // the hull keeps behind the tracks at both ends, else it meets an obstacle first and the tank stops at it
  // instead of climbing. `proud`: longer, up to the side plates' ends; so it is under bumpers, which stand out
  // farther anyway and need its ends for their screws
  const most = plateL - 4;
  // the hull's screws keep this far from its ends (centre to edge)
  const hullEdge = screwSpec(c.print.screw).clearance / 2 + 2;
  const half = Math.min(c.body.length, most) / 2;
  const [inFront, inRear] = [1, -1].map((end) => Math.min(half, Math.floor(2 * (trackReach(circles, bs ? bs.t / 2 : tr.linkThickness / 2, clear, end) - 0.5)) / 2));
  const free = proud || c.body.bumpers;
  const hx1 = free ? half : inFront;
  // behind, a slim N20 mount has its rear screw beside the motor and nowhere else: the plate reaches round it
  const mountAt = coax ? wb / 2 + Math.max(...motorMount(m, { axisZ: hc - zTop, tol, wall: coaxWall, screw: c.print.screw }).baseHoles.map(([x]) => Math.abs(x))) + hullEdge : 0;
  const hx0 = -Math.min(most / 2, Math.max(free ? half : Math.min(half, inRear), mountAt));
  const hullL = hx1 - hx0;
  const hullX = (hx0 + hx1) / 2;
  if (proud && hx1 > inFront && !c.body.bumpers) ctx.warnKeyed(HULL_PROUD, 'warn', `Днище выступает за гусеницы на ${Math.ceil(half - inFront)} мм: на днище короче не помещается всё, что на нём стоит. На препятствие танк упрётся днищем — увеличьте базу или клиренс либо возьмите платы и аккумулятор меньше`, 'body.wheelbase', 'body.clearance', 'boards', 'battery');
  else if (!free && hullL < c.body.length - 3) ctx.warn('info', `Днище ${Math.round(hullL)} мм вместо ${c.body.length}: длиннее оно торчит за гусеницы, и танк упирается им в препятствие, а не заезжает. Больше база или клиренс — длиннее днище`, 'body.length');
  // idler tensioner (opt-in): its slider's body needs room over the hull floor under the idler axle
  const tensBelow = Math.min(3, hc - TENSIONER.Ht / 2 - zTop - 0.5);
  let tens = c.tracks.tensioner;
  if (tens && tensBelow < 1) {
    ctx.warn('error', `Натяжителю ленивца нет места: ось ленивца всего на ${(hc - zTop).toFixed(1).replace('.', ',')} мм выше днища — ленивец остаётся на неподвижной оси; возьмите звезду больше или клиренс меньше`, 'tracks.tensioner', 'tracks.sprocketTeeth', 'body.clearance');
    tens = false;
  }
  const tcd = tensionerDepth(c.tracks.spring.D);
  // running gear per side
  const pinD = bs ? bs.sprPinD : 2 * knuckleR + 0.5;
  const boss = bossLen > 0 ? { len: bossLen, r: bossR } : undefined;
  // the belt's sprocket: its two discs at the belt's edges, the guide horns running between them
  const gap = bs ? tr.width - 8 : undefined;
  const sprocketNode = tt
    ? sprocket({ z: tr.sprocketTeeth, pitch: tr.pitch, pinD, width: tr.width, bore: m.shaftD, boreFlat: 3.7, tol, boss, gap })
    : coax
      ? sprocket({ z: tr.sprocketTeeth, pitch: tr.pitch, pinD, width: tr.width, bore: m.shaftD, boreFlat: m.shaftD - 0.5, single: true, tol, boss, gap })
      : sprocket({ z: tr.sprocketTeeth, pitch: tr.pitch, pinD, width: tr.width, bore: c.drive.axleD, tol, gap });
  // modelled with the boss below z=0: printed boss down (base z=0)
  const sprId = printPart(ctx, `sprocket${bossLen > 0 ? `-b${Math.round(bossLen)}` : ''}`, `Ведущая звезда ${tr.sprocketTeeth}T`, 'drive', move(sprocketNode, 0, 0, bossLen), {
    finish: 'dark', ...(bossLen > 0 ? { note: `Бобышка ступицы ${bossLen.toFixed(0)} мм проходит через борт к валу мотора` } : {}),
  });
  // the belt's teeth run on the idler's rim at the sprocket's level; its horns in a groove of idler and road wheels
  // the wheels' axles: from outside through the wheel and the side plate (the tensioner's slider) into a lock nut
  // let into its inner face. The heads lie as deep in the wheels as makes the screws end flush with the nuts:
  // nothing stands inside the hull, and every axle comes out from outside
  const axleOut = yTrack + (tr.width - 4) / 2;
  const axleSink = (yIn: number) => {
    const depth = axleOut - yIn - stockWithin(axleOut - yIn);
    const hd = screwHead(3, c.print.screwHead);
    return { r: Math.max(hd.d / 2, hd.tool === 'spanner' ? hd.toolR : 0) + 0.4, depth: depth < 0.3 ? 0 : depth };
  };
  const idlerIn = W / 2 - (tens ? tcd : 0);
  const idler = roadWheel({ sink: axleSink(idlerIn), d: bs ? 2 * (Rs - bs.lugD / 2) : Rs * 2 - 2, width: tr.width - 4, bore: 3.4 + tol, flange: false, ...(bs ? { gap: bs.wheelGap } : {}) });
  const idlerId = printPart(ctx, 'idler', 'Ленивец', 'drive', idler, { finish: 'dark' });
  const rw = roadWheel({ sink: axleSink(W / 2), d: tr.roadWheelD, width: tr.width - 4, bore: 3.4 + tol, flange: !bs, ...(bs ? { gap: bs.wheelGap } : {}) });
  const rwId = printPart(ctx, 'road-wheel', 'Каток', 'drive', rw, { finish: 'dark' });
  const belt = bs ? addBelt(ctx, bs, circles, { rearX, frontX, rwX0: rwXs[0], rwX1: rwXs[rwXs.length - 1] }) : null;
  const trackIds = belt
    ? belt.ids
    : [printPart(ctx, 'track-link', 'Трак гусеницы', 'drive', trackLink({ pitch: tr.pitch, width: tr.width, t: tr.linkThickness, pinD: tr.pinD, tol, hornGap: 5 }), { finish: 'tpu', note: 'Пальцы — пруток/филамент Ø' + tr.pinD })];
  // links (or belt pieces) hinge into each other; the sprocket teeth and the wheels engage the links (the
  // belt is modelled clear of them: its teeth seat in the sprocket's valleys, the wheels run on their tops)
  for (const id of trackIds) ctx.allow(id, ...trackIds, ...(belt ? [] : [sprId, idlerId, rwId]));
  ctx.rolling.push(...trackIds, sprId, idlerId, rwId);
  let linksTotal = 0;
  let payloadX0 = -Infinity;
  let driveX0 = Infinity; // the drive's rearmost reach (motors may stand out past the hull)
  for (const sy of [-1, 1] as const) {
    const ySide = (y: number) => (sy > 0 ? T().rot(-90, 0, 0).move(0, y, 0) : T().rot(90, 0, 0).move(0, y, 0));
    const yW0 = sy * (yTrack - (tr.width - 4) / 2) - (sy > 0 ? 0 : tr.width - 4);
    for (const x of rwXs) ctx.place(rwId, T().then(ySide(0)).move(x, sy > 0 ? yW0 : yW0 + tr.width - 4, rwZ), [0, sy * 1.2, 0]);
    ctx.place(idlerId, T().then(ySide(0)).move(frontX, sy > 0 ? yW0 : yW0 + tr.width - 4, hc), [0, sy * 1.2, 0]);
    // turned so a valley takes the belt's tooth (the part's +Y is the vehicle's −Z on the left, +Z on the right)
    const spin = belt ? (sy > 0 ? -belt.toothAt : belt.toothAt) : 0;
    ctx.place(sprId, T().rot(0, 0, spin).move(0, 0, -bossLen).then(ySide(0)).move(rearX, sy * sprIn, hc), [0, sy * 1.2, 0]);
    // track: the belt's pieces stand as printed, turned on their side (their width along Y)
    if (bs) for (const id of trackIds) ctx.place(id, T().rot(90, 0, 0).move(0, sy * yTrack + tr.width / 2, 0), [0, sy * 2, 0]);
    else {
      const belt = beltPath(circles, undefined, tr.pitch);
      const count = Math.round(belt.length / tr.pitch);
      const path = beltPath(circles, count);
      linksTotal += count;
      for (const p of path.samples) {
        // link: local X along travel, Z inward; origin at pad bottom centre → offset outward by t/2
        const nx = Math.cos(((p.ang + 90) * Math.PI) / 180);
        const nz = Math.sin(((p.ang + 90) * Math.PI) / 180);
        ctx.place(trackIds[0], T().move(0, 0, 0).rot(0, -p.ang, 0).move(p.x - (nx * tr.linkThickness) / 2, sy * yTrack, p.z - (nz * tr.linkThickness) / 2), [0, sy * 2, 0]);
      }
    }
    // motor drive
    if (tt) {
      const out = motorOutput(m);
      const yOut = sy * ttY;
      const outward = sy > 0 ? T().rot(0, 90, 0).rot(90, 0, 0) : T().rot(0, 90, 0).rot(-90, 0, 0);
      // the can ahead of the sprocket's axis, inside the hull, or behind it, past the hull's end
      const inside = c.drive.motorTurn !== 'back';
      const base = inside ? outward.then(T().rot(0, 0, 180)) : outward;
      const local = base.point(out.p);
      const mtf = base.move(rearX - local[0], yOut - local[1], hc - local[2]);
      const mo = buyPart(ctx, 'motor', m.name, 'drive', motorMock(m), 'motor', motorSpecLine(c));
      ctx.place(mo, mtf, [0, -sy * 0.6, 0.6]);
      const span = addTTCradle(ctx, s, mtf, zTop, [hx0, hx1], inside, W / 2);
      payloadX0 = Math.max(payloadX0, span.x1 + 4);
      driveX0 = Math.min(driveX0, span.x0);
      // TT output shafts go through the gearbox: in a narrow hull the inner tails of both motors meet
      const tail = ttY - m.gearbox!.h / 2 - m.shaftLen;
      if (sy > 0 && tail < 0.5) ctx.explain(['motor'], ['motor'], `внутренние хвостовики валов двух TT встречаются посередине корпуса (не хватает ${(1 - 2 * tail).toFixed(0)} мм) — откусите хвостовики или расширьте корпус`, 'body.width', 'body.track');
    } else if (coax) {
      const z = addCoaxDrive(ctx, s, { ax: rearX, az: hc, baseZ: zTop, side: sy, yFace: sy * coaxFace });
      payloadX0 = Math.max(payloadX0, z.x1 + 2);
      driveX0 = Math.min(driveX0, z.x0);
    } else {
      // gears inside the hull between the mount and the side plate; the axle goes out through the plate.
      // Two motors facing each other would meet in the middle: then the right one sits behind the axle
      const gw = gearSizes(c).spurW;
      const yFace = W / 2 - 2 - (1.2 + gw + 6 + 1); // gear + its hub (6 mm, outboard) + 1 mm
      const wall = c.drive.mountWall > 0 ? c.drive.mountWall : 4;
      const back = wall + m.len + 4;
      const meet = 2 * (yFace - back) < 2;
      const C = gearCenterDistance(c.drive.module, c.drive.pinion, c.drive.spur);
      const behind = meet && sy < 0 && rearX - C - Math.max(m.d + 16, 30) / 2 > hx0 + 2;
      if (meet && sy < 0 && !behind) ctx.warn('error', `Два мотора ${m.name} не помещаются поперёк корпуса шириной ${W} мм — расширьте корпус/колею или возьмите мотор короче`, 'body.width', 'body.track', 'motor');
      const z = addSideDrive(ctx, s, { ax: rearX, az: hc, baseZ: zTop, side: sy, yFace: sy * yFace, tag: sy > 0 ? 'Л' : 'П', forward: behind ? -1 : 1, plateX: [hx0 + hullEdge, hx1 - hullEdge] });
      if (!behind) payloadX0 = Math.max(payloadX0, z.x1 + 2);
      driveX0 = Math.min(driveX0, z.x0);
    }
  }
  ctx.buy('electronics', 'Мотор', motorSpecLine(c), tt ? 2 : 0);
  if (tankSideShaft(c) && c.drive.motorTurn !== 'back') {
    const hang = wb / 2 + m.gearbox!.outX + hx0;
    if (hang > TT_HANG) ctx.warn('warn', `Моторы свисают с днища сзади на ${Math.round(hang)} мм — ${-hx0 < half ? 'днище длиннее торчало бы за гусеницы: возьмите звезду больше или поднимите клиренс' : `длина шасси от ${Math.ceil(2 * (half + hang - TT_HANG))} мм`}`, ...(-hx0 < half ? ['tracks.sprocketTeeth', 'body.clearance'] : ['body.length', 'body.wheelbase']));
  }
  // the shaft turns with the sprocket: drawn at rest, its flats need not meet a bore turned to the belt's teeth
  if (tt && belt) ctx.allow(sprId, 'motor');
  if (!bs) ctx.buy('material', c.tracks.pinD <= 1.8 ? 'Филамент как пальцы траков' : 'Пруток стальной (пальцы траков)', `Ø${tr.pinD}×${tr.width + 2} мм`, linksTotal);
  for (const sy of [-1, 1]) for (const [x, z, what] of [...rwXs.map((x) => [x, rwZ, 'ось катка'] as const), [frontX, hc, 'ось ленивца'] as const]) {
    const yIn = what === 'ось ленивца' ? idlerIn : W / 2;
    ctx.bolt([x, sy * yIn, z], [x, sy * (axleOut - axleSink(yIn).depth), z], 3, what, { nut: 'lock', trap: true });
  }
  addMixingDriver(ctx, 2, 'Повороты разностью скоростей или реверсом бортов');
  if (!bs) ctx.stats.trackLinks = linksTotal;
  // payload: packed against the free (front) end of the hull, from just past the motors' zone (each
  // drive reports how far it reaches)
  const fits = addPayload(ctx, s, Number.isFinite(payloadX0) ? payloadX0 : rearX + 40, hx1 - 4, zTop, tens ? Math.min(W - 8, W - 2 * (tcd + 2)) : W - 8, 'end', undefined, false, { x0: hx0 + 6, rim: HULL_LIP_RIM });
  // bumpers under the hull's nose and tail, between the tracks (the hull is narrower than the side plates);
  // the rear one behind motors that stand out past the hull (TT cans), on longer tabs
  if (c.body.bumpers) addBumpers(ctx, hx1, hx0, clear, W, true, s, undefined, undefined, { r: hx0 - 6 - (driveX0 - 2) });
  // side plates to the hull (below): the screw's line and the lips' top
  const lsp = screwSpec(c.print.screw);
  const lipT = 1.6 + lsp.nutH + 0.4 + 1.6; // outer wall, nut slot, inner wall
  const zs = zTop + lsp.nutAF / 2 + 1.2; // screw axis: the nut's slot bottoms out on the hull top
  const lipTop = zs + lsp.nutAF / 2 + 1.5;
  // idler tensioner: the slider (idler axle) in a side-plate window, the spring between it and a stop on
  // the hull floor, an M3 adjuster from the front through the slider and the spring into the stop's nut
  // (it pulls the idler back to fit the track and limits how far forward it goes). The stop also takes
  // the side plate's front screw
  let tensMountX = NaN;
  let tensStopW = 0;
  if (tens) {
    const ts = c.tracks.spring;
    const TN = TENSIONER;
    const sc = springCalc(ts);
    const fMin = 0.1 * tr.width;
    const fMax = 0.25 * tr.width;
    const minLw = sc.solid + 0.3 + TN.back;
    const Lw = Math.min(ts.L0 - 0.3, Math.max(ts.L0 - (0.175 * tr.width) / sc.k, minLw));
    const F0 = sc.k * (ts.L0 - Lw);
    const free = ts.L0 - Lw;
    const springPaths = ['tracks.spring.L0', 'tracks.spring.D', 'tracks.spring.d', 'tracks.spring.n'];
    const nm = (v: number, dp = 1) => v.toFixed(dp).replace('.', ',');
    if (sc.Di < 3.4) ctx.warn('error', `Пружина натяжителя не надевается на винт M3: внутренний Ø ${nm(sc.Di)} мм, нужно не меньше 3,4 — возьмите наружный Ø больше или проволоку тоньше`, 'tracks.spring.D', 'tracks.spring.d');
    if (minLw > ts.L0 - 0.3) ctx.warn('error', `Пружина натяжителя коротка: витки сомкнутся на ${nm(sc.solid)} мм раньше, чем ленивец отойдёт на ${TN.back} мм назад — пружина длиннее, витков меньше или проволока тоньше`, ...springPaths);
    else if (F0 < fMin) ctx.warn('warn', `Натяг гусеницы слабый: ≈${nm(F0)} Н (нужно ${nm(fMin)}–${nm(fMax)}) — пружина мягкая: проволока толще или пружина длиннее`, ...springPaths);
    else if (F0 > fMax) ctx.warn('warn', `Натяг гусеницы сильный: ≈${nm(F0)} Н (нужно ${nm(fMin)}–${nm(fMax)}) — пружина жёсткая: проволока тоньше, витков больше или наружный Ø больше`, ...springPaths);
    if (free < 1.5) ctx.warn('warn', `Пружина натяжителя отпускает ленивец уже через ${nm(free)} мм хода вперёд: вытянувшуюся гусеницу она не подтянет — пружина длиннее или мягче`, ...springPaths);
    ctx.warn('info', `Натяжитель ленивца: пружина Ø${nm(ts.D)}×${nm(ts.L0)}, проволока ${nm(ts.d, 2)}, ${nm(sc.n)} витк., жёсткость ≈${nm(sc.k, 2)} Н/мм; в работе сжата до ${nm(Lw)} мм — натяг ≈${nm(F0)} Н на борт. Ход ленивца: назад ${TN.back} мм, вперёд ${nm(Math.min(TN.fwd, free))} мм; до смыкания витков ${nm(Lw - sc.solid)} мм`);
    const zSp = hc + TN.zSp;
    const xs = frontX - TN.Lt / 2 - Lw; // the stop's front face
    // the side plate's screw through it keeps off the road wheels' axles and their nuts
    const stopAt = (back: number) => tensionStop({ zSp: zSp - zTop, zs: zs - zTop, D: ts.D, tol, screw: c.print.screw, back });
    const offAxles = (q: { side: number }) => rwXs.every((x) => Math.hypot(xs + q.side - x, zs - rwZ) >= screwSpec(3).nutAF / Math.sqrt(3) + lsp.clearance / 2 + 1);
    const stop = steps(0, -14).map((d) => stopAt(-d)).find(offAxles) ?? stopAt(0);
    tensMountX = xs + stop.side;
    tensStopW = tcd - 0.6;
    const stopId = printPart(ctx, 'tension-stop', 'Упор натяжителя', 'drive', stop.node, { note: 'Печать основанием на стол; две гайки M3 — в пазы сверху: регулировочного винта и винта борта' });
    const sl = idlerSlider({ sideT, D: ts.D, below: tensBelow, tol, screw: 3 });
    const slIds = [
      printPart(ctx, 'idler-slider-r', 'Ползун ленивца, правый', 'drive', mirror(sl.node, 0, 1, 0), { note: 'Печать внутренней стороной на стол, язычком вверх; язычок ходит в пазу борта' }),
      printPart(ctx, 'idler-slider-l', 'Ползун ленивца, левый', 'drive', sl.node, { note: 'Печать внутренней стороной на стол, язычком вверх; язычок ходит в пазу борта' }),
    ];
    // the spring seats 1 mm deep in both faces
    const springId = buyPart(ctx, 'tension-spring', `Пружина натяжителя Ø${nm(ts.D)}×${nm(ts.L0)}`, 'drive', coilMock(Lw + 1.8, ts.D, ts.d), 'alu');
    // the adjuster is the spring's guide too: it runs through the whole coil, so the spring cannot jump out.
    // Drawn at its stock length: the clash check sees the tail behind the stop's nut
    const xHead = frontX + TN.Lt / 2 - 1.2;
    const xNut = xs - TN.wallT / 2 - screwSpec(3).nutH / 2;
    const adjLen = stockScrew(xHead - xNut + 1);
    const adjId = buyPart(ctx, 'tension-screw', `Винт натяжителя M3×${adjLen}`, 'drive', screwMock(3, adjLen), 'steel');
    const adjNutId = buyPart(ctx, 'tension-nut', 'Гайка натяжителя M3', 'drive', nutMock(3), 'steel');
    // what the hull's lips keep off: the stop, the slider over its travel (and its screw head), the spring
    // only if a lip would reach up to it
    const zones: [number, number][] = [[xs - stop.baseL, xs], [frontX - TN.Lt / 2 - TN.back - 1, frontX + TN.Lt / 2 + TN.fwd + 4]];
    if (zSp - ts.D / 2 < lipTop + 0.5) zones.push([xs, frontX - TN.Lt / 2]);
    for (const sy of [-1, 1] as const) {
      const ySp = sy * (W / 2 - tcd / 2);
      ctx.place(stopId, T().move(xs, ySp, zTop), [0, 0, 0.8]);
      for (const [hx, hy] of stop.holes) s.holes.push({ x: xs + hx, y: ySp + hy, m: c.print.screw, seat: stop.seat, note: 'упор натяжителя' });
      const toVeh = (sy > 0 ? T().move(0, 0, -sl.depth).rot(-90, 0, 0) : T().move(0, 0, -sl.depth).rot(90, 0, 0)).move(frontX, sy * (W / 2), hc);
      ctx.place(slIds[sy > 0 ? 1 : 0], toVeh, [0, -sy * 0.6, 0.6]);
      ctx.place(springId, T().rot(0, 90, 0).move(xs - 0.9, ySp, zSp), [0, 0, 1]);
      ctx.place(adjId, T().rot(0, 90, 0).move(xHead - adjLen, ySp, zSp), [0.6, 0, 1]);
      ctx.place(adjNutId, T().rot(0, 90, 0).move(xNut, ySp, zSp), [0, 0, 1.4]);
      // (its nut is trapped in the stop's slot: a plain one, a lock nut is too tall)
      ctx.bolt([xHead - adjLen, ySp, zSp], [xHead, ySp, zSp], 3, 'натяжитель: регулировочный винт', { nut: 'plain', trap: true, len: adjLen, drawn: [adjId, adjNutId], note: 'натяжитель: регулировочный (через ползун и пружину в гайку упора)' });
      for (const [a, b] of zones) s.keepouts.push({ x: (a + b) / 2, y: ySp, w: b - a, h: tcd });
    }
    ctx.allow(springId, stopId, ...slIds);
    ctx.allow(adjId, adjNutId); // thread
    ctx.buy('hardware', 'Пружина сжатия', `Ø${nm(ts.D)}×${nm(ts.L0)} мм, проволока ${nm(ts.d, 2)} мм${ts.n > 0 ? `, ${nm(ts.n)} витк.` : ''}`, 2);
  }
  // ---- side plates to the hull: a lip stands up at each hull edge with a nut dropped into a slot from
  // its top; an M3 from outside goes through the side plate into it. The lips go where nothing stands at
  // the hull edge (payload, motors, the plate's screws and posts).
  // With the idler tensioner the front screw goes into its stop instead (see above)
  // a part on the plate may come within 0.5 mm of a lip's inner face; a plate screw's head keeps clear of it
  const band = W / 2 - lipT - 0.5;
  const headR = lsp.headD / 2 + 0.5;
  // what passes through each side plate at the lips' height: the sprocket's hub boss or its axle
  const hubR = bossLen > 0 ? bossR + 0.5 : tt ? 4.5 : 3;
  // the screw's head stands out of the side plate: where the track runs beside it, the head must sit
  // inside the loop (between the runs, behind the wraps), its inner face (teeth/links) kept off by 0.5 mm
  const headIn = c.body.track / 2 - tr.width / 2 < W / 2 + sideT + lsp.headH + 0.3;
  const inner = bs ? bs.t / 2 + bs.toothH : tr.linkThickness / 2;
  const inLoop = (x: number, z: number, m: number): boolean => {
    for (let k = 0; k < 72; k++) {
      const nx = Math.cos((k * Math.PI) / 36);
      const nz = Math.sin((k * Math.PI) / 36);
      if (nx * x + nz * z + m > Math.max(...circles.map((ci) => nx * ci.x + nz * ci.z + ci.r - inner))) return false;
    }
    return true;
  };
  // a full lip (16 mm) where there is room, else a short one (12: still 3 mm of wall each side of the nut)
  const placeLips = (lipL: number): [number, number] | null => {
    const lipFree = (x: number): boolean =>
      s.keepouts.every((k) => Math.abs(x - k.x) >= lipL / 2 + 1 + k.w / 2 || (k.y + k.h / 2 <= band && k.y - k.h / 2 >= -band)) &&
      s.holes.every((h) => Math.abs(x - h.x) >= lipL / 2 + headR || Math.abs(h.y) + headR <= W / 2 - lipT) &&
      (Math.abs(x - rearX) >= lipL / 2 + hubR + 0.8 || hc - hubR > lipTop || hc + hubR < zTop) &&
      (!headIn || inLoop(x, zs, lsp.headD / 2 + 0.5));
    const xLo = hx0 + lipL / 2 + 2;
    const xHi = hx1 - lipL / 2 - 2;
    const nearestFree = (want: number, avoid: number | null): number | null => {
      const w = Math.max(xLo, Math.min(xHi, want));
      for (let d = 0; d <= hullL; d += 0.5) {
        for (const x of [w - d, w + d]) if (x >= xLo && x <= xHi && lipFree(x) && (avoid === null || Math.abs(x - avoid) >= lipL + 6)) return x;
      }
      return null;
    };
    if (tens) {
      const xr = nearestFree(Math.min(rearX + motorHalf + 8, -4), tensMountX);
      return xr === null ? null : [xr, tensMountX];
    }
    const xr = nearestFree(Math.min(rearX + motorHalf + 8, -4), null);
    const xf = xr === null ? null : nearestFree(frontX - 8, xr);
    return xr === null || xf === null ? null : [xr, xf];
  };
  let lipL = 16;
  let lipXs = placeLips(lipL);
  if (!lipXs) {
    lipL = 12;
    lipXs = placeLips(lipL);
  }
  if (!lipXs) ctx.warn('warn', 'Борта: у края днища нет места для ушек крепления — всё занято (аккумулятор, моторы); корпус шире или длиннее', 'body.width', 'body.length', ...(tankSideShaft(c) && c.drive.motorTurn !== 'back' ? ['drive.motorTurn'] : []));
  const mountXs = lipXs ?? [Math.min(rearX + motorHalf + 8, -4), tens ? tensMountX : frontX - 8];
  // where a lip stands (the tensioner's stop takes the front screw)
  const lipAt = tens ? mountXs.slice(0, 1) : mountXs;
  const axleHoles = [
    { x: rearX, y: hc - pcz, d: bossLen > 0 ? 2 * bossR + 1 : tt ? 9 : 6 },
    ...(tens ? [] : [{ x: frontX, y: hc - pcz, d: 3.4 }]),
    ...rwXs.map((x) => ({ x, y: rwZ - pcz, d: 3.4 })),
  ];
  const mountY = zs - pcz;
  const plateMount = mountXs.map((x) => ({ x, y: mountY, m: c.print.screw }));
  // outline: hull of the axle circles inside the track loop (sprocket/idler pitch circles, road wheels
  // 1 mm above the lower run) and the band down to the hull mount — no corner below or ahead of the track
  const lowY = under + 1 - pcz;
  const outline = {
    circles: [
      { x: rearX, y: hc - pcz, r: Math.max(axleHoles[0].d / 2 + 4, Rs - 2) },
      { x: frontX, y: hc - pcz, r: Math.max(6, Rs - 3, tens ? Math.hypot(TENSIONER.Lt / 2 + TENSIONER.fwd + 1, TENSIONER.Ht / 2 + 1) + 3.5 : 0) },
      // road wheel axles: just enough plate round the hole (the plate stays above the axle line)
      ...rwXs.map((x) => ({ x, y: rwZ - pcz, r: 5.7 })),
    ],
    band: [rearX, frontX, Math.max(lowY, mountY - 7), Math.max(hc - pcz, mountY + 7)] as [number, number, number, number],
  };
  const tensWin = tens ? [{ x: frontX + (TENSIONER.fwd - TENSIONER.back) / 2, y: hc - pcz, l: TENSIONER.Lt + TENSIONER.back + TENSIONER.fwd + 2 * tol, h: TENSIONER.Ht + 2 * tol }] : [];
  // bosses round the wheels' axles up to the wheels: they hold them in line, and the nuts find room in the plate
  const wheelAxles = [...(tens ? [] : [frontX]), ...rwXs].map((x) => ({ x, y: (x === frontX ? hc : rwZ) - pcz }));
  const bosses = { at: wheelAxles, h: yTrack - (tr.width - 4) / 2 - (W / 2 + sideT) - 0.4, m: 3, pocket: AXLE_NUT };
  const sp = sidePlate({ L: plateL, H: plateH, t: sideT, holes: axleHoles, mountHoles: plateMount, tol, outline, windows: tensWin, bosses });
  for (const sy of [-1, 1]) {
    // drawn as the right one, the inner face on the bed; the left one is its mirror image
    const spIds = printFlat(ctx, sy > 0 ? 'side-plate-l' : 'side-plate-r', `Борт (ходовая), ${sy > 0 ? 'левый' : 'правый'}`, 'chassis', sy > 0 ? mirror(sp, 1, 0, 0) : sp, { L: plateL, W: plateH, t: sideT, holesX: [...axleHoles, ...plateMount].map((h) => -sy * h.x) }, { finish: 'accent', note: 'Печать внутренней стороной на стол: гнёзда гаек вниз, бобышки катков вверх' });
    const tf = T().rot(90, 0, 0).move(0, -W / 2, pcz).rot(0, 0, sy > 0 ? 180 : 0);
    for (const spId of spIds) ctx.place(spId, tf, [0, sy * 0.6, 0]);
    for (const x of lipAt) ctx.bolt([x, sy * (W / 2 - lipT + 0.3), zs], [x, sy * (W / 2 + sideT), zs], c.print.screw, 'борт к днищу', { nut: 'plain', trap: true, nutAt: 1.6, note: 'борта к ушкам днища' });
    if (tens) ctx.bolt([tensMountX, sy * (W / 2 - 0.3 - tensStopW / 2 - lsp.nutH / 2 - 0.7), zs], [tensMountX, sy * (W / 2 + sideT), zs], c.print.screw, 'борт к упору натяжителя', { nut: 'plain', trap: true, nutAt: 0.8, note: 'борта к упорам натяжителя' });
  }
  // hull-local: the plate's middle at x = 0, its bottom at z = 0
  const hl = (x: number) => x - hullX;
  const plateNode = chassisPlate({ L: hullL, W, t, r: 6, pattern: c.body.lightening, holes: s.holes.map((h) => ({ ...h, x: hl(h.x) })), keepouts: s.keepouts.map((k) => ({ ...k, x: hl(k.x) })), tol });
  const zl = (z: number) => z - clear;
  const slotW = lsp.nutH + 0.4;
  const slotL = lsp.nutAF + 0.4;
  const lipBodies: S3[] = [];
  const lipCuts: S3[] = [];
  for (const sy of [-1, 1]) for (const x of lipAt) {
    lipBodies.push(move(box(lipL, lipT, zl(lipTop), 'x'), hl(x), sy > 0 ? W / 2 - lipT : -W / 2, 0));
    lipCuts.push(
      move(box(slotL, slotW, 50, 'x'), hl(x), sy > 0 ? W / 2 - 1.6 - slotW : -W / 2 + 1.6, zl(zs) - lsp.nutAF / 2 - 0.15),
      move(cylY((lsp.clearance + tol) / 2, lipT + 2, { center: true }), hl(x), sy * (W / 2 - lipT / 2), zl(zs)),
    );
  }
  const hull = diff(union(plateNode, ...lipBodies), ...lipCuts, ...s.extraCuts.map((cut) => move(cut, -hullX, 0, -clear)));
  const hullZones: [number, number][] = [rearX, frontX].map((x) => [hl(x) - 30, hl(x) + 30]);
  for (const hid of printFlat(ctx, 'hull-plate', 'Днище корпуса', 'chassis', hull, { L: hullL, W: W + 6, t: zl(lipTop) + 1, holesX: [...s.holes.map((h) => h.x), ...mountXs].map(hl), avoid: hullZones }, { note: 'По краям — ушки для бортов: гайки M3 вставить в пазы сверху, винты снаружи через борт' })) ctx.place(hid, T().move(hullX, 0, clear), [0, 0, -0.6]);
  ctx.boltPlate(s.holes, clear, t, 'днище корпуса');
  ctx.dim('База (звезда–ленивец)', [rearX, yTrack + tr.width / 2 + 8, hc], [frontX, yTrack + tr.width / 2 + 8, hc]);
  ctx.dim('Клиренс днища', [0, 0, 0], [0, 0, clear]);
  ctx.stats.gearRatio = c.motor.gearbox?.ratio ?? (c.drive.spur / c.drive.pinion);
  const astray = s.holes.find((h) => h.x < hx0 + hullEdge - 0.01 || h.x > hx1 - hullEdge + 0.01);
  if (astray) ctx.warn('warn', `Винт (${astray.note}) попадает на край днища или мимо него — увеличьте базу или клиренс`, 'body.wheelbase', 'body.clearance', 'body.length');
  return !fits ? 0 : astray ? 1 : lipXs ? 3 : 2;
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
  const L = c.body.length;
  const wi = ht - g.w / 2; // wheel inner face
  const s: Surface = { holes: [], keepouts: [], extraCuts: [] };
  const m = c.motor;
  const tt = m.kind === 'tt' && m.gearbox;
  // N20-style gearmotors drive the wheel straight off their shaft, no gear stage
  const coax = m.kind === 'n20' && !!m.gearbox;
  const per = c.drive.motorsPerSide;
  const ad = c.drive.axleD;
  // with one motor per side the front wheels idle on one common dead axle
  const freeX = per === 1 ? wb / 2 : null;
  const xs = [wb / 2, -wb / 2];
  let clear = c.body.clearance;
  const limits: [number, string][] = [];
  if (tt) limits.push([R - m.gearbox!.w / 2 - 1 - t, 'мотор-редуктор TT стоит на плите соосно колесу']);
  else if (coax) limits.push([R - m.d / 2 - 2 - t, `мотор ${m.name} лежит в мотораме соосно колесу`]);
  else limits.push([R - t - axleBearing(c).D / 2 - 5, 'оси должны быть выше плиты']);
  if (freeX !== null) limits.push([R - t - ad / 2 - 6, 'опоры общей оси передних колёс стоят на плите']);
  for (const [maxClear, why] of limits) {
    if (clear > maxClear) {
      ctx.warn('info', `Клиренс уменьшен до ${Math.floor(maxClear)} мм: ${why}`, 'body.clearance', 'wheels.d');
      clear = Math.max(3, Math.floor(maxClear));
    }
  }
  const zTop = clear + t;
  let zone0 = -wb / 2 + 25; // free x range between the drive units (full plate width)
  let zone1 = wb / 2 - 25;
  let innerY = W / 2 - 4; // free half-width between the side units (whole plate length)
  // coaxial gearmotors: the mount sits at the plate edge (may overhang it a little), the shaft must reach the hub
  const coaxWall = c.drive.mountWall > 0 ? c.drive.mountWall : 3;
  const coaxFace = Math.min(wi - 1, W / 2 + 6);
  // short gearmotor shafts: the wheel hub grows a boss inward to the motor (mount wall face + 0.5 mm)
  let shaftBoss = coax && coaxFace - coaxWall + m.shaftLen - 4 < wi ? wi - coaxFace - 0.5 : 0;
  for (const x of xs) {
    const driven = per === 2 || x < 0;
    for (const sy of [-1, 1] as const) {
      if (!driven) continue;
      if (tt) {
        const gb = m.gearbox!;
        const out = motorOutput(m);
        // motor along X pointing inward (toward the vehicle centre), output shaft along ±Y into the wheel
        const base = sy > 0 ? T().rot(0, 90, 0).rot(90, 0, 0) : T().rot(0, 90, 0).rot(-90, 0, 0);
        const dirIn = x > 0 ? T() : T().rot(0, 0, 180);
        const b2 = base.then(dirIn);
        const local = b2.point(out.p);
        const yOut = sy * Math.min(W / 2 - gb.h / 2 - 1, wi - gb.h / 2 - 3);
        // the output bushing face; the wheel hub reaches it with a boss when the track is wider than the plate
        shaftBoss = Math.max(shaftBoss, wi - (Math.abs(yOut) + gb.h / 2 + 0.5) - 0.5);
        const mtf = b2.move(x - local[0], yOut - local[1], R - local[2]);
        const mo = buyPart(ctx, 'motor', m.name, 'drive', motorMock(m), 'motor', motorSpecLine(c));
        ctx.place(mo, mtf, [0, -sy * 0.5, 0.6]);
        const span = addTTCradle(ctx, s, mtf, zTop, [-L / 2, L / 2], false, W / 2);
        innerY = Math.min(innerY, span.yIn - 2);
        if (x > 0) zone1 = Math.min(zone1, span.x0 - 4);
        else zone0 = Math.max(zone0, span.x1 + 4);
      } else if (coax) {
        const z = addCoaxDrive(ctx, s, { ax: x, az: R, baseZ: zTop, side: sy, yFace: sy * coaxFace });
        innerY = Math.min(innerY, z.yNear);
        if (x > 0) zone1 = Math.min(zone1, z.x0); else zone0 = Math.max(zone0, z.x1);
      } else {
        const z = addSideDrive(ctx, s, { ax: x, az: R, baseZ: zTop, side: sy, yFace: sy * Math.min(W / 2 - 2, wi - 10), tag: `${x > 0 ? 'П' : 'З'}${sy > 0 ? 'Л' : 'П'}`, forward: x > 0 ? -1 : 1 });
        innerY = Math.min(innerY, sy > 0 ? z.yMin : -z.yMax);
        if (x > 0) zone1 = Math.min(zone1, z.x0); else zone0 = Math.max(zone0, z.x1);
        const end = ht + g.w / 2 + axleReach(builtWheels(c, false, true));
        addAxleRod(ctx, `stub-${x > 0 ? 'f' : 'r'}${sy > 0 ? 'l' : 'r'}`, x, R, end - (W / 2 - 8), ad, sy * (W / 2 - 8 + end) / 2);
      }
    }
  }
  const nMotors = per === 2 ? 4 : 2;
  if (tt) ctx.buy('electronics', 'Мотор', motorSpecLine(c), nMotors);
  const dBore: ShaftBore | undefined = tt ? { d: m.shaftD, flat: 3.7 } : coax ? { d: m.shaftD, flat: m.shaftD - 0.5, single: true } : undefined;
  shaftBoss = Math.max(0, shaftBoss);
  if (dBore && shaftBoss > 25) {
    ctx.warn('error', `Вал ${m.name} (${m.shaftLen} мм) не достаёт до колеса: между мотором и колесом ${Math.round(shaftBoss)} мм — сузьте колею или расширьте шасси`, 'body.track', 'body.width');
    shaftBoss = 0;
  } else if (dBore && shaftBoss > 8) {
    ctx.warn('info', `Ступица колеса вытянута на ${Math.round(shaftBoss)} мм к валу мотора: колея шире шасси. Короче и жёстче — шасси шире или колея уже`, 'body.width', 'body.track');
  }
  if (freeX !== null) {
    // idler wheels: one steel axle across the chassis, clamped in two blocks; the wheels spin on their own bearings
    const blk = bearingBlock({ id: 'clamp', d: ad, D: ad + 4, B: 4 }, { h: R - zTop, tol, screw: c.print.screw, clamp: ad });
    const bid = printPart(ctx, 'axle-clamp', 'Опора общей оси', 'drive', blk.node, { note: 'Печать на боку; ось зажимается установочным винтом M3' });
    const by = W / 2 - blk.t / 2 - 2;
    // spacer from the block to the wheel's inner bearing, so the wheel cannot slide inward
    const spL = wi + g.hubInnerZ - (by + blk.t / 2) - 0.3;
    const spOd = Math.min(ad + 3, wheelBearing({ ...c, wheels: { ...c.wheels, hub: 'bearing' } }).D - 1.5);
    const spId = spL > 1 ? printPart(ctx, `axle-spacer-${Math.round(spL)}`, `Втулка-проставка ${Math.round(spL)} мм`, 'drive', diff(cyl(spOd / 2, spL), holeZ(ad + tol, 200)), { note: 'Печать стоя' }) : null;
    for (const sy of [-1, 1] as const) {
      ctx.place(bid, blk.toBlock.then(T().rot(0, 0, sy > 0 ? 0 : 180).move(freeX, sy * by, zTop)), [0, 0, 0.5]);
      for (const [hx, hy] of blk.holes) s.holes.push({ x: freeX + hx, y: sy * by + hy, m: c.print.screw, seat: blk.baseT, note: 'опоры общей оси' });
      ctx.bolt([freeX, sy * by, R + ad / 2], [freeX, sy * by, R + ad / 2 + 5], 3, 'общая ось в опоре', { grub: true, len: 4, note: 'фиксирует общую ось' });
      if (spId) ctx.place(spId, (sy > 0 ? T().rot(-90, 0, 0) : T().rot(90, 0, 0)).move(freeX, sy * (by + blk.t / 2 + 0.15), R), [0, sy * 1.2, 0]);
    }
    addAxleRod(ctx, 'front', freeX, R, 2 * (ht + g.w / 2 + axleReach({ ...c, wheels: { ...c.wheels, hub: 'bearing' } })), ad);
    innerY = Math.min(innerY, by - blk.t / 2 - 2);
    addWheels(ctx, [-wb / 2], { dBore, boss: shaftBoss, driven: { front: true, rear: true } });
    addWheels(ctx, [freeX], { free: true });
  } else {
    addWheels(ctx, xs, { dBore, boss: shaftBoss, driven: { front: true, rear: true } });
  }
  addMixingDriver(ctx, nMotors, nMotors > 2 ? 'Моторы одного борта параллельно' : 'Повороты разностью скоростей бортов');
  // payload: the strip between the side units along the whole plate if the battery fits there,
  // else the full-width bay between the front and rear units
  const pl = packLayout(c.battery);
  const holderW = pl.w + 2 * tol + 4.8;
  const holderL = pl.l + 2 * tol + 4.8;
  const stripX0 = -L / 2 + 24;
  const stripX1 = freeX !== null ? freeX - ad / 2 - 8 : L / 2 - 24;
  const stripW = 2 * innerY - 2;
  const stripFits = Math.min(holderW, holderL) <= stripW && (holderW <= stripW ? holderL : holderW) <= stripX1 - stripX0;
  const wholePlate: HandSite = { x0: -L / 2 + 6, x1: L / 2 - 6, y0: -W / 2 + 4, y1: W / 2 - 4 };
  if (stripFits) addPayload(ctx, s, stripX0, stripX1, zTop, stripW, 'centre', undefined, false, wholePlate);
  else addPayload(ctx, s, zone0 + 4, zone1 - 4, zTop, W - 8, 'centre', undefined, false, wholePlate);
  if (c.body.bumpers) addBumpers(ctx, L / 2, -L / 2, clear, W, true, s);
  const plate = diff(chassisPlate({ L, W, t, r: 8, pattern: c.body.lightening, holes: s.holes, keepouts: s.keepouts, tol }), ...s.extraCuts.map((cut) => move(cut, 0, 0, -clear)));
  const axleZones: [number, number][] = [-wb / 2, wb / 2].map((x) => [x - 30, x + 30]);
  for (const pid of printFlat(ctx, 'chassis-plate', 'Плита шасси', 'chassis', plate, { L, W, t, holesX: s.holes.map((h) => h.x), avoid: axleZones })) ctx.place(pid, T().move(0, 0, clear), [0, 0, -0.6]);
  ctx.boltPlate(s.holes, clear, t, 'плита шасси');
  ctx.dim('Колёсная база', [-wb / 2, ht + g.w / 2 + 8, 0.5], [wb / 2, ht + g.w / 2 + 8, 0.5]);
  ctx.dim('Клиренс днища', [0, -W / 2 - 4, 0], [0, -W / 2 - 4, clear]);
  ctx.stats.gearRatio = tt || coax ? m.gearbox!.ratio : c.drive.spur / c.drive.pinion;
}

// ------------------------------------------------------------------ screw-propelled vehicle

/**
 * Two helical drums of opposite hand between two cross beams, the hull plate between them. The front
 * beam carries each drum's nose on a stub axle screw; the rear one carries the motors: a TT behind it
 * (its shaft straight in the drum), an N20 on a snout inside the drum, any other motor with a pinion on
 * a gear cut on the drum's end.
 *
 * Four drums (`augers.count`): the rear half as above and the same half turned round in front, so the hands
 * cross like a mecanum car's wheels; the noses meet at a post on each side of the hull.
 */
function buildScrew(ctx: Ctx): void {
  const c = ctx.cfg;
  const tol = c.print.tol;
  const a = c.augers;
  const m = c.motor;
  const t = c.body.thickness;
  const W = c.body.width;
  const L = c.body.length;
  const yA = c.body.track / 2;
  const Rt = a.d / 2 + a.bladeH; // the blades' tips stand on the ground
  const b = axleBearing(c);
  const axM = c.drive.axleD < 3.5 ? 3 : 4;
  const s: Surface = { holes: [], keepouts: [], extraCuts: [] };
  const tt = m.kind === 'tt' && !!m.gearbox;
  const coax = m.kind === 'n20' && !!m.gearbox;
  const geared = !tt && !coax;
  const cd = gearCenterDistance(c.drive.module, c.drive.pinion, c.drive.spur);
  const gw = gearSizes(c).spurW;
  const drive: AugerDrive = tt
    ? { kind: 'tt', bore: { d: m.shaftD, flat: 3.7 } }
    : coax
      ? { kind: 'coax', bore: { d: m.shaftD, flat: m.shaftD - 0.5, single: true }, snoutR: augerSnout(m, tol).r, snoutL: augerSnout(m, tol).len }
      : { kind: 'gear', m: c.drive.module, z: c.drive.spur, width: gw };
  const minD = augerMinD(b, drive);
  if (a.d < minD) {
    ctx.warn('error', `Барабан Ø${a.d} мм тонок: внутри ${coax ? `мотор ${m.name}` : 'ступица'} и подшипник Ø${b.D} — нужен Ø от ${minD} мм`, 'augers.d', 'drive.axleD', 'motor');
  }
  const d = Math.max(a.d, minD);
  // the hull hangs under the beams: its top below the drums' axes
  const rr = augerBeamR(m, geared ? axM : 0);
  const maxClear = Rt - t - 4;
  let clear = c.body.clearance;
  if (clear > maxClear) {
    ctx.warn('info', `Клиренс уменьшен до ${Math.floor(maxClear)} мм: днище висит под осями шнеков (ось на высоте ${Math.round(Rt)} мм)`, 'body.clearance', 'augers.d', 'augers.bladeH');
    clear = Math.max(3, Math.floor(maxClear));
  }
  const zTop = clear + t;
  const xIn = L / 2 - AUGER_BEAM_T; // the beams' inner faces
  const four = a.count === 4;
  const Ld = augerLength(L, a.count);
  /** the ends with motors: the rear one, and with four drums the same end turned round in front */
  const halves = four ? [-1, 1] as const : [-1] as const;
  const turned = (tf: Tf, f: 1 | -1): Tf => (f > 0 ? tf.rot(0, 0, 180) : tf);
  const minL = augerMinL({ d, bearing: b, drive });
  if (Ld < minL) ctx.warn('error', `Шнек ${Math.round(Ld)} мм короче, чем занимают носок, подшипник и привод (${minL} мм) — удлините шасси до ${Math.ceil(augerHull(minL, a.count))} мм`, 'body.length', 'augers.d', 'augers.count');
  if (Ld > c.print.bedZ) ctx.warn('error', `Шнек ${Math.round(Ld)} мм печатается стоя и выше стола по Z (${c.print.bedZ} мм) — укоротите шасси до ${Math.floor(augerHull(c.print.bedZ, a.count))} мм`, 'body.length', 'print.bedZ', 'augers.count');

  // ---- drums
  const node = auger({ d, L: Ld, lead: a.lead, starts: a.starts, bladeH: a.bladeH, bearing: b, drive, tol });
  const augerNote = `Печать стоя, ${geared ? 'венцом' : 'задним торцом'} на стол, 2–3 периметра, заполнение 10 %; лопасти под 45° — без поддержек. Левый и правый — разные (зеркальные)`;
  const augerIds = [
    printPart(ctx, 'auger-r', 'Шнек правый (левая навивка)', 'drive', augerMirror(node), { finish: 'accent', note: augerNote }),
    printPart(ctx, 'auger-l', 'Шнек левый (правая навивка)', 'drive', node, { finish: 'accent', note: augerNote }),
  ];
  ctx.rolling.push(...augerIds);
  for (const f of halves) for (const sy of [-1, 1] as const) ctx.place(augerIds[sy > 0 ? 1 : 0], turned(T().rot(0, 90, 0).move(-xIn + AUGER_GAP, sy * yA, Rt), f), [0, -f * sy * 1.2, 0]);

  // ---- beams
  const offs = (() => {
    if (!geared) return undefined;
    // the motor inboard of the drum at its height, higher only if the pinion would touch the hull
    const rop = gearOuterR(c.drive.module, c.drive.pinion);
    const room = yA - W / 2 - 1 - rop;
    const phi = cd <= room ? 0 : Math.acos(Math.max(0, room / cd));
    if (phi > 1.2) ctx.warn('error', `Мотор с пиньоном не помещается между шнеком и корпусом (межосевое ${cd.toFixed(1)} мм) — корпус уже или шестерни мельче`, 'body.width', 'drive.module', 'drive.spur');
    return { dy: cd * Math.cos(phi), dz: cd * Math.sin(phi), holesAt: 90 - (phi * 180) / Math.PI };
  })();
  const common = { yA, zA: Rt - zTop, W, screw: c.print.screw, tol };
  const front = augerBeam({ ...common, r: augerBeamR(null, axM), axM, motor: null });
  const rear = augerBeam({ ...common, r: rr, axM: geared ? axM : 0, motor: m, ...(offs ? { offset: offs } : {}) });
  const beams: { id: string; name: string; o: ReturnType<typeof augerBeam>; tf: Tf; dir: 1 | -1 }[] = four ? halves.map((f) => ({
    id: 'auger-beam-rear', name: 'Балка шнеков с моторами', o: rear, tf: turned(T().rot(90, 0, 0).rot(0, 0, 90).move(-L / 2, 0, zTop), f), dir: f,
  })) : [
    { id: 'auger-beam-front', name: 'Балка шнеков передняя', o: front, tf: T().rot(90, 0, 0).rot(0, 0, -90).move(L / 2, 0, zTop), dir: 1 as const },
    { id: 'auger-beam-rear', name: 'Балка шнеков задняя (моторы)', o: rear, tf: T().rot(90, 0, 0).rot(0, 0, 90).move(-L / 2, 0, zTop), dir: -1 as const },
  ];
  for (const bm of beams) {
    const id = printPart(ctx, bm.id, bm.name, 'chassis', bm.o.node, { note: `Печать наружной гранью на стол, лапой вверх; 4 периметра${bm.o === rear && !coax ? '. Дно кармана мотора ложится мостом' : ''}` });
    ctx.place(id, bm.tf, [bm.dir * 0.8, 0, 0.2]);
    for (const [hx, hy] of bm.o.holes) s.holes.push({ x: bm.dir * (xIn - hx), y: hy, m: c.print.screw, seat: AUGER_FOOT.t, note: 'балки шнеков' });
    s.keepouts.push({ x: bm.dir * (L / 2 - (AUGER_BEAM_T + AUGER_FOOT.len) / 2), y: 0, w: AUGER_BEAM_T + AUGER_FOOT.len, h: W });
  }

  // ---- four drums: the posts between the noses, one headless screw through both bearings
  const washer = 0.5;
  let payW = W - 8;
  if (four) {
    const post = augerPost({ ...common, axM });
    payW = Math.min(payW, 2 * post.foot.x0 - 2); // battery and deck between the posts' feet
    const id = printPart(ctx, 'auger-post', 'Опора носков шнеков', 'chassis', post.node, { note: 'Печать плоской стороной на стол, лапой вверх; 4 периметра. Правая и левая одинаковы' });
    // just through both bearings, or most of the way: longer it would run into the drums' shelves
    const reach = (share: number) => AUGER_POST_T + 2 * (AUGER_GAP + share * b.B);
    const long = stockWithin(reach(1)) >= reach(0.7) ? stockWithin(reach(1)) : stockScrew(reach(1));
    const nutH = screwSpec(axM).nutH;
    const axle = buyPart(ctx, 'auger-post-axle', `Шпилька носков M${axM}×${long}`, 'drive', cyl(axM / 2, long), 'steel');
    const nut = buyPart(ctx, 'auger-axle-nut', `Гайка оси шнека M${axM}`, 'drive', nutMock(axM), 'steel');
    ctx.allow(axle, nut); // thread
    for (const f of halves) {
      const y = -f * yA;
      ctx.place(id, turned(T().rot(90, 0, 0).rot(0, 0, 90).move(-AUGER_POST_T / 2, 0, zTop), f), [0, -f * 0.6, 0.6]);
      ctx.place(axle, T().rot(0, 90, 0).move(-long / 2, y, Rt), [0, -f * 0.6, 0.6]);
      for (const s of [-1, 1]) ctx.place(nut, T().rot(0, 90, 0).move(s > 0 ? AUGER_POST_T / 2 - nutH : -AUGER_POST_T / 2, y, Rt), [s * 0.4, -f * 0.6, 0.6]);
      ctx.bolt([-long / 2, y, Rt], [long / 2, y, Rt], axM, 'ось носков шнеков', {
        grub: true, nut: 'plain', trap: true, twin: true, nutAt: (long - AUGER_POST_T) / 2, len: long, drawn: [axle, nut], note: 'ось носков двух шнеков: сквозь опору, до установки шнеков',
      });
      for (const [hx, hy] of post.holes) s.holes.push({ x: -f * hx, y: -f * hy, m: c.print.screw, seat: AUGER_FOOT.t, note: 'опоры носков шнеков' });
      s.keepouts.push({ x: (-f * post.foot.len) / 2, y: (-f * (post.foot.x0 + W / 2)) / 2, w: AUGER_POST_T + post.foot.len, h: W / 2 - post.foot.x0 });
    }
  }

  // ---- stub axles: a screw through the beam, its nut let into the inner face, the bearing on its end
  const stubL = stockScrew(AUGER_BEAM_T + washer + b.B + 1);
  const ends = geared ? [1, -1] : four ? [] : [1];
  const stubId = ends.length ? buyPart(ctx, 'auger-axle', `Винт-ось шнека M${axM}×${stubL}`, 'drive', screwMock(axM, stubL), 'steel') : '';
  const stubNut = ends.length ? buyPart(ctx, 'auger-axle-nut', `Гайка оси шнека M${axM}`, 'drive', nutMock(axM), 'steel') : '';
  if (ends.length) ctx.allow(stubId, stubNut); // thread
  for (const sx of ends) for (const sy of [-1, 1]) {
    // tip toward the drum, the head on the beam's outer face
    const turn = sx > 0 ? T().rot(0, 90, 0) : T().rot(0, -90, 0);
    ctx.place(stubId, T().move(0, 0, -stubL).then(turn).move(sx * L / 2, sy * yA, Rt), [sx * 1.4, 0, 0]);
    ctx.place(stubNut, turn.move(sx * xIn, sy * yA, Rt), [sx * 0.4, 0, 0]);
    ctx.bolt([sx * (L / 2 - stubL), sy * yA, Rt], [sx * L / 2, sy * yA, Rt], axM, 'ось шнека', { nut: 'plain', trap: true, len: stubL, drawn: [stubId, stubNut] });
  }
  const pockets = 2 * ends.length + (four ? 4 : 0);
  ctx.buy('hardware', 'Шайба регулировочная DIN 988', `${axM}×${axM === 3 ? 6 : 8}×${String(washer).replace('.', ',')}`, pockets, undefined, 'между гайкой и подшипником шнека');
  ctx.buy('hardware', 'Подшипник', bearingLabel(b), pockets, undefined, 'в торцах шнеков');

  // ---- motors
  const mo = buyPart(ctx, 'motor', m.name, 'drive', motorMock(m), 'motor', motorSpecLine(c));
  const faceWall = tt || coax ? AUGER_MOTOR_WALL : augerFaceWall(m);
  const seatX = -L / 2 + AUGER_BEAM_T - faceWall; // the bottom of the beam's motor pocket
  for (const f of halves) for (const sy of [-1, 1] as const) {
    const out3: V3 = [f * 1.4, 0, 0];
    if (tt) {
      const gb = m.gearbox!;
      const out = motorOutput(m).p;
      // the shaft along X, the can inboard behind the beam
      ctx.place(mo, turned(T().move(0, 0, -out[2]).rot(sy > 0 ? -90 : 90, 0, 0).move(seatX - gb.h / 2, sy * yA, Rt), f), out3);
    } else if (coax) {
      const xf = -xIn + augerSnout(m, tol).len - AUGER_MOTOR_WALL; // its face against the snout's end wall
      ctx.place(mo, turned(T().rot(0, 90, 0).move(xf - m.len - m.gearbox!.len, sy * yA, Rt), f), out3);
    } else {
      // turned so that its face holes meet the beam's
      const a = (offs!.holesAt * Math.PI) / 180;
      const spin = (Math.atan2(Math.sin(a), sy * Math.cos(a)) * 180) / Math.PI + (motorHolesAcross(m) ? 0 : 90);
      ctx.place(mo, turned(T().rot(0, 0, spin).rot(0, 90, 0).move(seatX - m.len, sy * (yA - offs!.dy), Rt + offs!.dz), f), out3);
    }
  }
  // a hull plate that reaches up to the gearboxes: notched round them
  if (tt && Rt - m.gearbox!.w / 2 < zTop + 0.3) for (const f of halves) for (const sy of [-1, 1]) {
    const y0 = Math.max(0, yA + m.gearbox!.outX - m.gearbox!.len - m.len - 1);
    if (y0 < W / 2) s.extraCuts.push(move(box(10, W / 2 + 1 - y0, 200), f > 0 ? L / 2 - AUGER_BEAM_T - 0.3 : -L / 2 + AUGER_BEAM_T + 0.3 - 10, sy > 0 ? y0 : -W / 2 - 1, -100));
  }
  ctx.buy('electronics', 'Мотор', motorSpecLine(c), a.count);
  ctx.allow('auger-l', mo); // the shaft in the drum's bore
  ctx.allow('auger-r', mo);
  if (tt) {
    for (const f of halves) for (const [y, z] of rear.faceScrews) ttBolt(ctx, [-f * (seatX - m.gearbox!.h), f * y, zTop + z], [-f * -xIn, f * y, zTop + z], 'мотор к балке');
    const reach = m.shaftLen - AUGER_MOTOR_WALL - AUGER_GAP;
    if (reach < 4) ctx.warn('error', `Вал ${m.name} (${m.shaftLen} мм) почти не входит в шнек (${reach.toFixed(1)} мм)`, 'motor');
  } else if (coax) {
    // from inside the drum through the snout's end wall into the gearbox
    const xEnd = -xIn + augerSnout(m, tol).len;
    for (const f of halves) for (const [y, z] of rear.faceScrews) faceBolt(ctx, m, AUGER_MOTOR_WALL, (x) => [-f * (xEnd - AUGER_MOTOR_WALL + x), f * y, zTop + z], 'мотор к балке', 'моторы к балке: изнутри шнека, до его установки');
  } else {
    if (!(m.holeSpacing > 0)) ctx.warn('error', `У мотора ${m.name} нет отверстий в торце: к балке шнеков его не привернуть — возьмите 280, 370, 540 или мотор-редуктор`, 'motor');
    for (const f of halves) for (const [y, z] of rear.faceScrews) faceBolt(ctx, m, faceWall, (x) => [-f * (seatX + x), f * y, zTop + z], 'мотор к балке');
    // the pinion runs in the drum-to-beam gap on the gear at the drum's end
    const px = -xIn + AUGER_GAP;
    const have = m.bossH + m.shaftLen - faceWall - AUGER_GAP;
    const pw = Math.min(gw, Math.max(3, have));
    if (have < Math.min(4, gw)) ctx.warn('warn', `Вал ${m.name} короток: пиньон держится на ${Math.max(0, have).toFixed(1)} мм`, 'motor');
    const pin = spurGear({ m: c.drive.module, z: c.drive.pinion, width: pw, bore: m.shaftD + tol * 0.5 });
    const pid = `pinion-${c.drive.pinion}`;
    const label = `Шестерня ${c.drive.pinion}T m${c.drive.module}`;
    if (c.make.gears === 'print') printPart(ctx, pid, label, 'drive', pin, { finish: 'accent', note: 'PETG/нейлон, 100 % заполнение; на вал с натягом и каплей клея' });
    else {
      buyPart(ctx, pid, label, 'drive', pin, 'brass');
      ctx.buy('drivetrain', 'Шестерня (пиньон)', `m${c.drive.module} ${c.drive.pinion}T, вал ${m.shaftD}, ширина ${widthText(pw)}`, a.count);
    }
    for (const f of halves) for (const sy of [-1, 1]) ctx.place(pid, turned(T().rot(0, 90, 0).move(px, sy * (yA - offs!.dy), Rt + offs!.dz), f), [f * 0.4, 0, 0]);
    ctx.allow(pid, ...augerIds); // teeth in mesh
    ctx.allow(pid, mo);
    if (gearOuterR(c.drive.module, c.drive.spur) > Rt - 3) ctx.warn('error', `Венец шнека Ø${(2 * gearOuterR(c.drive.module, c.drive.spur)).toFixed(0)} мм выше лопастей Ø${2 * Rt} — цепляет землю: меньше зубьев или модуль`, 'drive.spur', 'drive.module', 'augers.d');
    if (gearRootR(c.drive.module, c.drive.spur) < b.D / 2 + 2.4 + 1.2) ctx.warn('error', `Венец шнека мал: внутри него подшипник Ø${b.D} мм — больше зубьев или модуль`, 'drive.spur', 'drive.module', 'drive.axleD');
  }
  if (four) {
    const ch = motorChannels(c.boards);
    addMixingDriver(ctx, 4, 'Повороты разностью скоростей бортов');
    ctx.warn('info', ch >= 4
      ? 'Четыре мотора на четырёх каналах: вперёд соседние шнеки борта крутятся навстречу, для хода боком — все четыре в одну сторону (микширование как у меканум-колёс). Боком — по твёрдому: в рыхлом лопасти зарываются'
      : `Каналов на моторы ${Math.max(2, ch)}: пара моторов борта — на одном канале, передний включён наоборот. Едет и разворачивается; для хода боком по твёрдому нужны четыре канала — второй двухканальный драйвер`, 'boards');
    ctx.warn('info', `Шнекоход: ${Math.round(a.lead)} мм за оборот шнека (в рыхлом меньше — пробуксовка). Навивка шнеков крест-накрест, боковые силы гасят друг друга: разворачивается на месте и на твёрдом полу`);
  } else {
    addMixingDriver(ctx, 2, 'Повороты разностью скоростей шнеков, ход боком — оба шнека в одну сторону');
    ctx.warn('info', `Шнекоход: ${Math.round(a.lead)} мм за оборот шнека (в рыхлом меньше — пробуксовка). Для снега, песка, грязи и воды; на твёрдом полу вперёд почти не едет, зато катится боком`);
  }
  if (a.lead / (Math.PI * 2 * Rt) > 0.75) ctx.warn('warn', `Шаг лопастей ${Math.round(a.lead)} мм велик для Ø${Math.round(2 * Rt)}: лопасть стоит почти вдоль шнека и гребёт вбок — шаг до ${Math.floor(0.75 * Math.PI * 2 * Rt)} мм`, 'augers.lead');

  // ---- payload on the hull between the beams' feet
  const px1 = xIn - AUGER_FOOT.len - 2;
  addPayload(ctx, s, -px1, px1, zTop, payW);
  const plate = diff(chassisPlate({ L, W, t, r: 6, pattern: c.body.lightening, holes: s.holes, keepouts: s.keepouts, tol }), ...s.extraCuts.map((cut) => move(cut, 0, 0, -clear)));
  for (const pid of printFlat(ctx, 'hull-plate', 'Днище корпуса', 'chassis', plate, { L, W, t, holesX: s.holes.map((h) => h.x) })) ctx.place(pid, T().move(0, 0, clear), [0, 0, -0.6]);
  ctx.boltPlate(s.holes, clear, t, 'днище корпуса');
  ctx.dim('Колея шнеков', [xIn, -yA, Rt], [xIn, yA, Rt]);
  ctx.dim('Клиренс днища', [0, 0, 0], [0, 0, clear]);
  ctx.stats.gearRatio = tt || coax ? m.gearbox!.ratio : c.drive.spur / c.drive.pinion;
}

// ------------------------------------------------------------------ small crawler: a gearmotor on each axle

/** Turns about `q` until the direction to `a` points at `b`; with `stretch` also scales along it to end in `b`. */
function swingTo(q: V3, a: V3, b: V3, stretch = false): Mat4 {
  const u: V3 = [a[0] - q[0], a[1] - q[1], a[2] - q[2]];
  const v: V3 = [b[0] - q[0], b[1] - q[1], b[2] - q[2]];
  const n: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const ln = Math.hypot(...n);
  const turn = ln < 1e-9 ? T().m : rotationAbout(q, [n[0] / ln, n[1] / ln, n[2] / ln], (Math.atan2(ln, u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) * 180) / Math.PI);
  if (!stretch) return turn;
  const lv = Math.hypot(...v);
  const k = lv / Math.hypot(...u) - 1;
  const s = T().m.slice();
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) s[4 * j + i] += (k * v[i] * v[j]) / (lv * lv);
  return new Tf(turn).move(-q[0], -q[1], -q[2]).then(s).move(q[0], q[1], q[2]).m;
}

/**
 * Crawler with `drive.motorAt` = 'axle' (dimensions and parts: `parts/microaxle.ts`): two beams with their own
 * N20 each, hung on links and coil-overs beside a frame of two flat side plates, battery low between them.
 * The servo rides on the front beam: nothing between axle and frame steers.
 */
function buildAxleMotors(ctx: Ctx): void {
  const c = ctx.cfg;
  const d = c.drive;
  const tol = c.print.tol;
  const wb = c.body.wheelbase;
  const fits = c.motor.kind === 'n20' && !!c.motor.gearbox;
  if (!fits) ctx.warn('error', `${c.motor.name} не ставится на мост: нужен маленький мотор-редуктор с валом по оси (N20). На модели показан N20`, 'motor', 'drive.motorAt');
  const motor = fits ? c.motor : getMotor('n20') ?? c.motor;
  const l = microLayout(c, motor);
  const { R, kp, bearing: b, W, plateT } = l;
  const wi = trackOf(c, false) / 2 - wheelGeom(c).w / 2;
  const sv = c.servo;
  const u = uJoint(d.axleD);
  const ujS = u.off / 2;
  const mBr = Math.min(3, c.print.screw);
  const mFr = Math.min(3, c.print.screw);
  const mm = (v: number) => Math.ceil(v * 10) / 10;

  const { short } = l;
  if (short.motor > 0.05 || short.servo > 0.05) {
    ctx.warn('error', `Передний мост короче, чем нужно ${short.motor >= short.servo ? `мотору ${motor.name} с шестернями` : `серво ${sv.name}`}, на ${num(mm(2 * Math.max(short.motor, short.servo)))} мм: колея от ${l.minTrack} мм`, 'body.track', 'wheels.w', ...(short.motor >= short.servo ? ['drive.gearWidth', 'motor'] : ['servo']));
  }
  if (short.rear > 0.05) ctx.warn('error', `Задний мост короче мотора с шестернями на ${num(mm(2 * short.rear))} мм — расширьте заднюю колею`, 'body.trackRear', 'body.track');
  if (short.gears > 0.05) ctx.warn('error', `Мотор задевает подшипник оси: между осями шестерён ${num(l.cd)} мм, нужно от ${num(mm(l.cd + short.gears))} — больше зубьев или модуль`, 'drive.spur', 'drive.pinion', 'drive.module');
  if (short.spur > 0.05) ctx.warn('error', `Ведомая ${d.spur}T выше поворотных кулаков: балка вокруг неё не даёт рычагам повернуться — меньше зубьев или модуль`, 'drive.spur', 'drive.module');
  if (R - l.barZ < 5) ctx.warn('error', `Мост с шестернёй ${d.spur}T висит в ${Math.max(0, Math.round(R - l.barZ))} мм от земли — меньше ведомая шестерня или больше колёса`, 'drive.spur', 'drive.module', 'wheels.d');

  if (c.steering.armLen > 0 && c.steering.armLen < l.minArm - 0.05) ctx.warn('warn', `Рычаг кулака ${num(c.steering.armLen)} мм не выходит из-за балки моста — взят наименьший, ${num(l.minArm)} мм`, 'steering.armLen');

  // ---- axles; `on`: everything that moves with an axle
  const at = { front: T().move(wb / 2, 0, R), rear: T().rot(0, 0, 180).move(-wb / 2, 0, R) };
  const on: Record<'front' | 'rear', number[]> = { front: [], rear: [] };
  const bracket = microLinkBracket(l, { m: mBr });
  const cover = microCover(l, motor);
  const brId = printPart(ctx, 'micro-bracket', 'Кронштейн тяг моста', 'suspension', bracket.node, { note: 'Печать площадкой на стол, 4 периметра; оси тяг M3 режут резьбу в ушках' });
  const cvId = printPart(ctx, 'micro-cover', 'Крышка мотора на мосту', 'drive', cover.node, { finish: 'accent', note: 'Печать плашмя; прижимает мотор и закрывает шестерни' });
  const gearNodes = {
    spur: spurGear({ m: d.module, z: d.spur, width: l.gearW, bore: d.axleD + tol / 2, dFlat: true }),
    pinion: spurGear({ m: d.module, z: d.pinion, width: l.gearW, bore: motor.shaftD + tol / 2, dFlat: true }),
  };
  const gear = (id: string, name: string, node: S3) => (c.make.gears === 'print'
    ? printPart(ctx, id, name, 'drive', node, { finish: 'dark', note: `Модуль ${num(d.module)}: сопло 0,4 и тонкий слой (0,12), 100 % заполнение, PETG/нейлон` })
    : buyPart(ctx, id, name, 'drive', node, 'brass'));
  const spId = gear(`spur-${d.spur}`, `Ведомая ${d.spur}T`, gearNodes.spur);
  const piId = gear(`pinion-${d.pinion}`, `Пиньон ${d.pinion}T`, gearNodes.pinion);
  if (c.make.gears === 'buy') ctx.buy('drivetrain', 'Пара шестерён', `m${d.module} ${d.pinion}/${d.spur}T, вал ${motor.shaftD} / ось ${d.axleD}, ширина ${widthText(l.gearW)}`, 2);
  const mo = buyPart(ctx, 'motor', motor.name, 'drive', motorMock(motor), 'motor', motorSpecLine({ ...c, motor }));
  ctx.buy('electronics', 'Мотор', motorSpecLine({ ...c, motor }), 2, undefined, 'по одному на мост; задний развёрнут — его провода поменять местами');
  ctx.allow(piId, spId, mo);
  ctx.allow(spId, 'axle-front', 'axle-rear'); // the flat on the axle is filed by hand
  const collar = collarSize(d.axleD);
  for (const which of ['front', 'rear'] as const) {
    const steer = which === 'front';
    const A = at[which];
    const ax = steer ? wb / 2 : -wb / 2;
    const put = (id: string, tf: Tf, ex: [number, number, number]): number => {
      const i = ctx.place(id, tf.then(A), [ex[0] * (steer ? 1 : -1), ex[1] * (steer ? 1 : -1), ex[2]]);
      on[which].push(i);
      return i;
    };
    const V = (x: number, y: number, z: number): V3 => A.point([x, y, z]);
    const beam = microBeam(l, motor, sv, { steer, axleD: d.axleD, bracketM: mBr });
    const bid = printPart(ctx, `micro-beam-${which}`, steer ? 'Балка переднего моста' : 'Балка заднего моста', 'drive', beam.node, { note: 'Печать задней гранью на стол, без поддержек; 4 периметра, заполнение 40 %' });
    put(bid, beam.toAxle, [0, 0, 0]);
    put(cvId, cover.toAxle, [1.2, 0, 0]);
    put(brId, bracket.toAxle, [-0.8, 0, 0]);
    put(mo, T().rot(-90, 0, 0).move(l.cd, l.faceY - l.motorLen, 0), [0.7, 0, 0]);
    put(piId, T().rot(-90, 0, 0).move(l.cd, l.spurY[0], 0), [0.8, 0.3, 0]);
    put(spId, T().rot(-90, 0, 0).move(0, l.spurY[0], 0), [0.5, 0, 0]);
    for (const [y, z] of microCoverScrews(l)) {
      const x1 = l.xCover + MICRO_COVER_T;
      ctx.bolt(V(x1 - MICRO_COVER_SCREW, y, z), V(x1, y, z), 2, 'крышка мотора', { len: MICRO_COVER_SCREW });
    }
    for (const [y, z] of microBracketScrews(l)) ctx.bolt(V(l.xb + 6, y, z), V(l.xb - MICRO_BRACKET_T, y, z), mBr, 'кронштейн тяг к балке');
    if (!steer) {
      const end = trackOf(c, true) / 2 + wheelGeom(wheelsOf(c, true)).w / 2 + axleReach(builtWheels(c, true, true));
      on.rear.push(addAxleRod(ctx, 'rear', ax, R, 2 * end, d.axleD));
      // a collar between each bearing and the wheel's hub keeps the axle from sliding
      const cid = buyPart(ctx, `collar-${d.axleD}`, `Стопорное кольцо Ø${d.axleD}`, 'wheels', collarMock(d.axleD), 'steel', `Ø${d.axleD} мм, наружн. Ø${collar.od} мм`);
      for (const s of [1, -1]) put(cid, T().rot(-90 * s, 0, 0).move(0, s * (l.halfRear + 0.25), 0), [0, s * 0.6, 0]);
      ctx.buy('hardware', 'Стопорное кольцо с винтом', `Ø${d.axleD}, наружн. Ø${collar.od}×${collar.w}`, 2);
      continue;
    }
    // ---- front wheel ends: knuckle between the forks, U-joint on the kingpin's axis (as on a driven solid axle)
    on.front.push(addAxleRod(ctx, 'front', ax, R, 2 * (kp - ujS - u.e - 0.3), d.axleD));
    const armV: [number, number] = [-l.la * Math.cos(l.alpha), -l.la * Math.sin(l.alpha)];
    const kg = { gap: l.gap, stubLen: Math.max(4, wi - kp - 1), arm: armV, armZ: l.gap / 2 - 2.5 };
    const ko = { axleD: d.axleD, tol, kingpinM: 3, jointR: u.rb, jointH: u.rb, journal: { r: u.hubR + 0.25 + tol / 2, len: ujS + u.e + u.hubL - 0.5 } };
    const yoke = ujShaftYoke(u, tol);
    const yId = printPart(ctx, 'uj-yoke', `Вилка кардана на вал Ø${d.axleD}`, 'drive', yoke.node, { finish: 'dark', note: 'Печать стоя, ушками вверх; PETG/нейлон, 100 % заполнение; стопорный винт M3' });
    const xId = printPart(ctx, 'uj-block', 'Крестовина кардана (сухарь)', 'drive', ujBlock(u), { finish: 'accent', note: `Печать как есть; штифты Ø${u.pin} запрессовать` });
    ctx.linkage.push(xId);
    const stub0 = kp + ujS + u.e + 0.3;
    const stub1 = trackOf(c, false) / 2 + wheelGeom(c).w / 2 + axleReach(builtWheels(c, false, true));
    for (const s of [1, -1] as const) {
      const node = s > 0 ? knuckle(kg, ko) : mirror(knuckle(kg, ko), 0, 1, 0);
      const kpr = knucklePrint(node, kg);
      const kid = printPart(ctx, s > 0 ? 'knuckle-l' : 'knuckle-r', `Поворотный кулак ${s > 0 ? 'левый' : 'правый'}`, 'steering', kpr.node, { note: 'Печать вверх ногами, рычагом на стол (ось шкворня по Z)' });
      const ki = put(kid, kpr.toVehicle.move(0, s * kp, 0), [0, s, 0]);
      const [inTf, outTf] = [T().rot(-90 * s, 0, 0).move(0, s * (kp - ujS - u.e - u.hubL), 0), T().rot(0, 0, 90).rot(90 * s, 0, 0).move(0, s * (kp + ujS + u.e + u.hubL), 0)];
      put(yId, inTf, [0, -s * 0.4, 0]);
      const block = put(xId, T().move(0, 0, -u.blockL / 2).rot(-90 * s, 0, 0).move(0, s * kp, 0), [0, s * 0.4, 0.8]);
      const so = put(yId, outTf, [0, s * 0.8, 0]);
      for (const tf of [inTf, outTf]) yokeGrub(ctx, u, tf.move(ax, 0, R), yId, 'вилки шарниров кулаков');
      const rod = addAxleRod(ctx, 'stub-front', ax, R, stub1 - stub0, d.axleD, (s * (stub0 + stub1)) / 2);
      on.front.push(rod);
      ctx.steer.push({
        label: s > 0 ? 'левое' : 'правое', pivot: [ax, s * kp, R], axis: [0, 0, 1], members: [ki, so, rod], wheelAt: { x: ax, side: s },
        tip: V(armV[0], s * (kp + armV[1]), l.armTop), joint: { members: [block], s: ujS },
      });
      // grub screws threaded into the forks, their ends in the knuckle's bosses
      for (const zs of [1, -1]) {
        const top = zs * (l.gap / 2 + MICRO_FORK);
        ctx.bolt(V(0, s * kp, top - zs * 8), V(0, s * kp, top), 3, 'шкворень', { grub: true, len: 8, note: 'шкворни: вкручены в вилки балки вровень, концы — в кулаках; резьбу на фиксатор' });
      }
    }
    ctx.buy('hardware', 'Штифт стальной', `Ø${u.pin}×${u.pinL} (или винт M${u.pin})`, 4, undefined, 'шарниры в поворотных кулаках');

    // ---- servo on its side over the motor, ears on the webs; horn up in the tie rod's tab
    const [xs, ys, zs] = [l.servo.splineX, l.servo.splineY, l.servo.z];
    const svId = buyPart(ctx, 'servo', sv.name, 'steering', servoMock(sv), 'servo', `${sv.torque} кг·см`);
    put(svId, T().rot(90, 0, 0).rot(0, 0, -90).move(xs + sv.shaftTopZ, 0, zs), [1.6, 0, 0.6]);
    ctx.buy('electronics', 'Сервопривод', `${sv.name}, ${sv.torque} кг·см`, 1);
    earBolts(ctx, sv, T().rot(90, 0, 0).rot(0, 0, -90).move(xs + sv.shaftTopZ, 0, zs).then(A), 8, 'серво к балке переднего моста', true);
    const hornId = buyPart(ctx, 'servo-horn', 'Качалка серво', 'steering', hornMock(sv, l.servo.horn), 'dark');
    const horn = put(hornId, T().rot(0, -90, 0).move(xs, ys, zs), [-0.4, 0, 0.8]);
    const tipY = kp + armV[1];
    const tie = alignX(V(armV[0], -tipY, l.armTop), V(armV[0], tipY, l.armTop));
    const kin0: SteerKin = {
      kL: [ax, kp], aL: armV, kR: [ax, -kp], aR: [armV[0], -armV[1]], tie: { inst: [] },
      horn: { inst: [horn], pivot: [ax + armV[0], ys], pin: [ax + armV[0], ys], aboutX: { z0: R + zs, pinZ: R + zs + l.servo.horn } }, hornAcross: tipY + ys,
    };
    const sw = sweepSteer(kin0, c.steering.maxAngle);
    const pinR = 1;
    const pinLow = zs + l.servo.horn * Math.cos((Math.min(80, sw.ext.horn) * Math.PI) / 180);
    const tab = { top: zs + l.servo.horn + TAB_OVER_HORN - l.armTop, z0: pinLow - l.armTop, z1: zs + l.servo.horn - l.armTop, slotW: 2 * pinR + 0.4, at: tipY + ys };
    const tieId = printPart(ctx, `tie-rod-${Math.round(tie.len)}-tab-${Math.round(tab.top * 10) / 10}`, `Рулевая тяга ${Math.round(tie.len)} мм (цельная)`, 'steering', link(tie.len, { eyeR: 4, hole: 3.4, t: 4, w: MICRO_TIE_W, tab }), { finish: 'accent', note: 'Печать плашмя; стойка растёт вверх, в ней вертикальный паз под штифт качалки' });
    const tieInst = ctx.place(tieId, tie.tf, [-0.6, 0, 0.8]);
    on.front.push(tieInst);
    ctx.kin = { ...kin0, tie: { inst: [tieInst] } };
    ctx.linkage.push(tieId, hornId);
    for (const s of [1, -1]) ctx.bolt(V(armV[0], s * tipY, l.armTop - 5), V(armV[0], s * tipY, l.armTop + 4), 3, 'рулевая тяга к кулаку');
    ctx.bolt(V(xs - 4, ys, zs + l.servo.horn), V(xs - 2, ys, zs + l.servo.horn), 2, 'штифт качалки', { pin: true, nut: 'plain', len: stockScrew(MICRO_TIE_W + 6), note: 'штифт качалки: гайка на качалке, конец ходит в пазу стойки тяги' });
    if (!sw.ok || sw.ext.horn > 65) {
      ctx.warnKeyed('micro-horn', 'error', `Качалка серво ${num(l.servo.horn)} мм не доводит колёса до ±${c.steering.maxAngle}° — уменьшите угол поворота${c.steering.armLen > 0 ? ' или рычаг кулака' : ''}`, 'steering.maxAngle', 'steering.armLen');
    }
    ctx.warn('info', `Серво лежит на переднем мосту и ходит вместе с ним: ход подвески колёса не подруливает. Качалка ${num(l.servo.horn)} мм вверх, ±${Math.round(sw.ext.horn)}° серво на полный поворот`);
    const [lo, hi] = hookeRange(c.steering.maxAngle);
    ctx.warnKeyed('knuckle-joint-single', 'info', `Шарнир в кулаке — одиночная крестовина: на упоре ${c.steering.maxAngle}° колесо крутится неравномерно (${lo}…${hi} % скорости полуоси дважды за оборот)`, 'steering.maxAngle');
  }
  ctx.buy('hardware', 'Подшипник', bearingLabel(b), 4, undefined, 'в балках мостов');

  // ---- links: two per side of an axle, parallel, outside the side plates
  const linkLen = Math.hypot(wb / 2 + l.pin.x - l.hang.x, l.hang.low - R - l.pin.low);
  if (linkLen < 18) ctx.warn('error', `Тяги подвески всего ${Math.round(linkLen)} мм — увеличьте базу`, 'body.wheelbase', 'steering.armLen');
  const lid = printPart(ctx, `susp-link-${Math.round(linkLen)}`, `Тяга подвески ${Math.round(linkLen)} мм`, 'suspension', link(linkLen, { eyeR: 4, hole: 3.4, t: MICRO_LINK_T }), { finish: 'accent', note: 'Печать плашмя; по две на сторону моста (верхняя и нижняя)' });
  interface Arm { inst: number[]; q: V3; p: V3; which: 'front' | 'rear'; stretch: boolean }
  const arms: Arm[] = [];
  const shock = shockParts(ctx, l.shock.len, Math.round(l.shock.ride * 10) / 10, c.suspension.spring, l.shock.neck);
  shockParts(ctx, l.shock.len, Math.round(l.shock.ride * 10) / 10, c.suspension.spring, l.shock.neck); // the second pair, for the parts list
  for (const which of ['front', 'rear'] as const) for (const s of [1, -1]) {
    const f = which === 'front' ? 1 : -1;
    for (const k of ['up', 'low'] as const) {
      const p: V3 = [f * (wb / 2 + l.pin.x), s * l.linkY, R + l.pin[k]];
      const q: V3 = [f * l.hang.x, s * l.linkY, l.hang[k]];
      const inst = ctx.place(lid, T().rot(90, 0, 0).move(0, MICRO_LINK_T / 2, 0).then(alignX(q, p).tf), [0, s * 1.4, 0]);
      arms.push({ inst: [inst], q, p, which, stretch: false });
      const yo = l.linkY + MICRO_LINK_T / 2;
      ctx.bolt([p[0], s * (yo - 10), p[2]], [p[0], s * yo, p[2]], 3, 'тяга к мосту', { len: 10 });
      ctx.bolt([q[0], s * yo, q[2]], [q[0], s * (W / 2 - plateT), q[2]], 3, 'тяга к борту', { nut: 'lock', csk: true, note: 'тяги к бортам: головки изнутри' });
    }
    const low: V3 = [f * (wb / 2 + l.shock.low[0]), s * l.shock.y, R + l.shock.low[1]];
    const top: V3 = [f * l.shock.top[0], s * l.shock.y, l.shock.top[1]];
    const inst = shock.map((q) => ctx.place(q.id, q.tf.then(alignZ(low, top).tf), [0, s * 1.8, 0.4]));
    arms.push({ inst, q: top, p: low, which, stretch: true });
    const out = s * (l.shock.y + 2);
    ctx.bolt([low[0], out - s * 12, low[2]], [low[0], out, low[2]], 3, 'нижнее ушко амортизатора');
    ctx.bolt([top[0], s * (W / 2 - plateT), top[2]], [top[0], out, top[2]], 3, 'верхнее ушко амортизатора');
  }
  ctx.buy('hardware', 'Шайба M3 широкая (DIN 9021)', '3,2×9×0,8', 16, undefined, 'под глазки тяг подвески: между тягой и бортом, тягой и ушком моста');

  // ---- frame: floor with the battery between the plates, cross members over the axles, bumpers
  const L = c.body.length;
  const clear = c.body.clearance;
  const inner = W / 2 - plateT;
  const floorTop = clear + MICRO_FLOOR_T;
  const s: Surface = { holes: [], keepouts: [], extraCuts: [] };
  addPayload(ctx, s, -(l.floorHalf - 2), l.floorHalf - 2, floorTop, 2 * (inner - MICRO_TAB_T), 'centre', undefined, true, { x0: -l.floorHalf, x1: l.floorHalf });
  // the tabs between the lower links' frame pins: a link beside the plate would hide a screw behind it
  const tabX = Math.min(l.floorHalf - 6, l.hang.x - 9);
  const tabs = tabX >= 12 ? [-tabX, 0, tabX] : [-tabX, tabX];
  const floor = microFloor({ half: l.floorHalf, w: 2 * inner, tabs, m: mFr, cuts: s.holes.map((h) => move(holeZ(screwSpec(h.m).clearance + tol, 40), h.x, h.y, 0)) });
  ctx.place(printPart(ctx, 'micro-floor', 'Днище', 'chassis', floor, { note: 'Печать плашмя, 4 периметра: винты бортов режут резьбу в стойках' }), T().move(0, 0, clear), [0, 0, -0.8]);
  ctx.boltPlate(s.holes, clear, MICRO_FLOOR_T, 'днище');
  const plateHoles: MicroPlateHole[] = [
    ...tabs.map((x) => ({ x, z: clear + MICRO_TAB_Z, m: mFr, csk: 'out' as const })),
    ...[1, -1].flatMap((f) => (['up', 'low'] as const).map((k) => ({ x: f * l.hang.x, z: l.hang[k], m: 3, csk: 'in' as const }))),
  ];
  for (const x of tabs) for (const sy of [1, -1]) ctx.bolt([x, sy * (inner - MICRO_TAB_T), clear + MICRO_TAB_Z], [x, sy * W / 2, clear + MICRO_TAB_Z], mFr, 'борт к днищу', { csk: true });
  const nutSide = (x: number, z: number, t: number, what: string, trap = false) => {
    plateHoles.push({ x, z, m: mFr });
    for (const sy of [1, -1]) ctx.bolt([x, sy * (inner - t), z], [x, sy * W / 2, z], mFr, what, trap ? { nut: 'plain', trap } : { nut: 'lock' });
  };
  // ahead of the horn, which rises between the plates while the links' arc carries the axle outwards
  const dz0 = R + l.pin.low - l.hang.low;
  const run = (lift: number) => Math.sqrt(Math.max(0, linkLen ** 2 - (dz0 + lift) ** 2));
  // (the horn's pin has its head in front of the arm: room for that too where the two are level)
  const pinTop = R + l.servo.z + l.servo.horn + l.shock.bump + screwSpec(2).headD / 2;
  const headRoom = pinTop > l.archZ ? screwSpec(2).headH + 0.5 : 0.7;
  const xmX = wb / 2 + Math.max(-4, l.servo.splineX - 2 + headRoom + 5 + Math.max(0, run(l.shock.bump) - run(0)));
  const xmH = Math.min(12, l.topZ - l.archZ - 0.6);
  const xmId = printPart(ctx, 'cross-member', 'Поперечина', 'chassis', crossMember({ span: 2 * inner, w: 10, h: xmH, t: 3, tol, m: mFr, holeZ: xmH * 0.62 }));
  for (const f of [1, -1]) {
    ctx.place(xmId, T().move(f * xmX, 0, l.archZ + 0.3), [0, 0, 0.6]);
    nutSide(f * xmX, l.archZ + 0.3 + xmH * 0.62, xmFlange(mFr, tol), 'поперечина', true);
  }
  if (c.body.bumpers) {
    const lugL = Math.min(17, L / 2 - xmX - 5 - 1.5);
    if (lugL < 7) ctx.warn('error', `Свес рамы ${Math.round(L / 2 - wb / 2)} мм короток для бамперов — длина шасси от ${Math.ceil(2 * (xmX + 13.5))} мм`, 'body.length', 'body.wheelbase', 'body.bumpers');
    const holesX = lugL >= 14 ? [-lugL + 3, -5] : [-lugL / 2];
    const lugs: BumperLugs = { y: inner - 0.2 - 2, t: 4, h: l.topZ - l.archZ - 1.2, x0: -lugL - 1, holesX, holeZ: (l.topZ - l.archZ - 1.2) / 2 };
    for (const f of [1, -1]) for (const hx of holesX) nutSide(f * (L / 2 + 1 + hx), l.archZ + 0.6 + lugs.holeZ, 4.2, 'бампер к борту');
    addBumpers(ctx, L / 2 + 1, -L / 2 - 1, l.archZ + 0.6, Math.max(W + 10, c.body.track * 0.8), false, undefined, { lugs });
  }
  const plateId = printPart(ctx, 'micro-plate', 'Борт рамы', 'chassis', microSidePlate(l, { L, clear, holes: plateHoles, windows: c.body.lightening !== 'none' }), { finish: 'accent', note: 'Печать плашмя, бобышками вверх; левый и правый одинаковые' });
  ctx.place(plateId, T().rot(90, 0, 0).move(0, -inner, clear), [0, -1, 0]);
  ctx.place(plateId, T().rot(90, 0, 0).move(0, -inner, clear).rot(0, 0, 180), [0, 1, 0]);

  ctx.explain(['susp-link', 'shock', 'micro-plate'], ['tyre', 'rim', 'knuckle'], `рама ${Math.round(W)} мм широка: колёса на упоре ±${c.steering.maxAngle}° достают до тяг подвески, влезает рама до ${l.maxW} мм`, 'body.width', 'body.track', 'steering.maxAngle');
  ctx.explain(['susp-link'], ['tie-rod', 'micro-beam', 'micro-bracket'], 'рама поднята выше мостов, и тяги подвески уходят вверх сквозь рулевую тягу', 'body.clearance', 'body.wheelbase');
  ctx.explain(['micro-plate', 'micro-floor', 'electronics-deck', 'deck-post', 'battery'], ['tie-rod', 'micro-beam', 'micro-bracket'], 'раме тесно между мостами', 'body.wheelbase', 'steering.armLen', 'body.width');

  // ---- suspension travel: both axles bumped, dropped and twisted against each other
  const { bump, droop } = l.shock;
  if (droop + bump < c.suspension.travel - 0.5) ctx.warn('info', `Ход подвески ${num(bump + droop)} мм вместо ${c.suspension.travel}: больше амортизатор ${l.shock.len} мм не сжимается`, 'suspension.travel', 'suspension.spring.freeLen');
  ctx.after.push(() => {
    // the wheels stand on the axles too
    ctx.instances.forEach((q, i) => {
      if (ctx.parts.get(q.part)!.group !== 'wheels') return;
      const w = q.m[12] > 0 ? 'front' : 'rear';
      if (!on[w].includes(i)) on[w].push(i);
    });
    const pose = (label: string, lift: number, roll: number) => {
      const moves: [number, Mat4][] = [];
      for (const which of ['front', 'rear'] as const) {
        const f = which === 'front' ? 1 : -1;
        // the lower link's arc carries the axle along the car
        const a = arms.find((q) => q.which === which && !q.stretch)!;
        const run = Math.sqrt(Math.max(0, linkLen ** 2 - (a.p[2] + lift - a.q[2]) ** 2));
        const M = T().move(-f * wb / 2, 0, -R).rot(f * roll, 0, 0).move(f * wb / 2 + f * (run - Math.abs(a.p[0] - a.q[0])), 0, R + lift).m;
        for (const i of on[which]) moves.push([i, M]);
        for (const q of arms) if (q.which === which) {
          const m = swingTo(q.q, q.p, apply(M, q.p), q.stretch);
          for (const i of q.inst) moves.push([i, m]);
        }
      }
      ctx.poses.push({ label, moves });
    };
    pose(`Подвеска сжата (+${num(bump)} мм)`, bump, 0);
    pose(`Подвеска вывешена (−${num(droop)} мм)`, -droop, 0);
    const roll = (l.shock.roll * 180) / Math.PI;
    pose(`Перекос мостов (±${num(roll)}°)`, (bump - droop) / 2, roll);
    ctx.warn('info', `Подвеска: ход +${num(bump)} / −${num(droop)} мм, перекос мостов друг к другу до ${Math.round(2 * roll)}°`);
  });
  ctx.dim('Колёсная база', [-wb / 2, trackOf(c, false) / 2 + c.wheels.w / 2 + 8, 0.5], [wb / 2, trackOf(c, false) / 2 + c.wheels.w / 2 + 8, 0.5]);
  ctx.dim('Клиренс рамы', [0, -W / 2 - 6, 0], [0, -W / 2 - 6, clear]);
  // the front beam's lower forks are the lowest point of both axles
  ctx.dim('Клиренс под мостом', [wb / 2, -l.kp, 0], [wb / 2, -l.kp, R - l.gap / 2 - MICRO_FORK]);
  ctx.stats.gearRatio = d.spur / d.pinion;
}

// ------------------------------------------------------------------ entry

export function buildAssembly(cfg: Config): Assembly {
  let ctx = new Ctx(cfg);
  try {
    switch (cfg.type) {
      case 'buggy': buildBuggy(ctx); addWheels(ctx, [cfg.body.wheelbase / 2, -cfg.body.wheelbase / 2], { driven: { front: false, rear: true } }); break;
      case 'truck':
      case 'crawler': {
        if (axleMotors(cfg)) buildAxleMotors(ctx);
        else buildSolidAxle(ctx);
        const lay = cfg.drive.layout;
        addWheels(ctx, [cfg.body.wheelbase / 2, -cfg.body.wheelbase / 2], { driven: { front: lay === 'awd' || lay === 'fwd', rear: lay !== 'fwd' } });
        break;
      }
      case 'tank': {
        // the hull keeps behind the tracks; what stands on it finds no room: longer than that; still none for the
        // battery or the boards: gearmotors that lie inside go behind it
        const tryTank = (cc: Config): { ctx: Ctx; fits: Stood } => {
          const short = new Ctx(cc);
          const a = buildTank(short);
          if (a === 3) return { ctx: short, fits: a };
          const long = new Ctx(cc);
          const b = buildTank(long, true);
          return b > a || b === 0 ? { ctx: long, fits: b } : { ctx: short, fits: a };
        };
        const inside = tryTank(cfg);
        ctx = inside.ctx;
        if (inside.fits || !tankSideShaft(cfg) || cfg.drive.motorTurn === 'back') break;
        const behind = tryTank({ ...cfg, drive: { ...cfg.drive, motorTurn: 'back' } });
        if (!behind.fits) break;
        ctx = behind.ctx;
        ctx.warn('warn', 'Внутрь моторы не помещаются: аккумулятору или платам не хватает места — моторы стоят назад. Чтобы убрать их внутрь, увеличьте базу и длину шасси или возьмите платы меньше', 'drive.motorTurn', 'body.wheelbase', 'body.length', 'boards');
        break;
      }
      case 'skid': buildSkid(ctx); break;
      case 'screw': buildScrew(ctx); break;
    }
    for (const f of ctx.after) f();
    checkElectrics(ctx);
  } catch (e) {
    ctx.warn('error', `Ошибка построения: ${(e as Error).message}`);
  }
  // stats
  // speed from the driven wheels (the rear ones unless front-wheel drive)
  const rearW = wheelsOf(cfg, true).wheels;
  // (a drum advances by its lead a turn: the radius of a wheel that would)
  const screw = cfg.type === 'screw';
  const R = cfg.type === 'tank' ? sprocketPitchR(cfg.tracks.sprocketTeeth, cfg.tracks.pitch) + cfg.tracks.linkThickness
    : screw ? cfg.augers.lead / (2 * Math.PI) : (cfg.drive.layout === 'fwd' ? cfg.wheels.d : rearW.d) / 2;
  const rpm = motorRpm(cfg);
  // typical load takes ~20 % off the no-load rpm
  // gear motors list rpm at the gearbox output; others at the motor shaft
  // (a gearmotor on an axle, or beside a buggy's, turns it through a gear pair)
  const wheelRpm = cfg.motor.gearbox && cfg.type === 'buggy' ? (rpm * cfg.drive.pinion) / cfg.drive.spur : cfg.motor.gearbox && !axleMotors(cfg) ? rpm : rpm / Math.max(ctx.stats.gearRatio, 0.01);
  ctx.stats.topSpeedKmh = Math.round(((0.8 * wheelRpm) * 2 * Math.PI * R * 60) / 1e6 * 10) / 10;
  if (cfg.steering.kind !== 'skid') ctx.stats.turnRadius = Math.round(cfg.body.wheelbase / Math.tan((cfg.steering.maxAngle * Math.PI) / 180) + cfg.body.track / 2);
  const W = cfg.type === 'tank' ? cfg.body.track + cfg.tracks.width : screw ? cfg.body.track + cfg.augers.d + 2 * cfg.augers.bladeH : Math.max(trackOf(cfg, false) + cfg.wheels.w, trackOf(cfg, true) + rearW.w);
  const L = screw ? cfg.body.length : Math.max(cfg.body.length + (cfg.body.bumpers ? 30 : 0) + (cfg.body.bumpers && cfg.body.bumperMount === 'spring' ? 2 * (waveLen({ n: cfg.body.bumperWaves, t: cfg.body.bumperWaveT }) + 8) : 0), cfg.body.wheelbase + (cfg.type === 'tank' ? 2 * R : (cfg.wheels.d + rearW.d) / 2));
  // height needs the meshes: the worker replaces this with the measured box
  ctx.stats.overall = [Math.round(L), Math.round(W), 0];
  ctx.buy('material', `Филамент ${cfg.print.material}`, 'см. объём деталей', 1, 'катушка');
  return { parts: [...ctx.parts.values()], instances: ctx.instances, allow: ctx.allowed, explain: ctx.explained, steer: ctx.steer, linkage: ctx.linkage, ...(ctx.kin ? { kin: ctx.kin } : {}), ...(ctx.poses.length ? { poses: ctx.poses } : {}), ...(ctx.blocks.length ? { blocks: ctx.blocks } : {}), rolling: ctx.rolling, fixings: ctx.fixings, screwHead: ctx.cfg.print.screwHead, bom: ctx.bom, warnings: ctx.warnings, dims: ctx.dims, stats: ctx.stats };
}

