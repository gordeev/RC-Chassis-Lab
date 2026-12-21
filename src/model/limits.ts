import { MICRO_FORK, microLayout } from '../parts/microaxle';
import { sideShaftGears, sideShaftReach } from '../parts/components';
import { AUGER_BEAM_T, AUGER_GAP, axleBearing, axleMotors, gearSizes, hasWheels, sideShaftMotor, trackOf, wheelsOf, wishboned, type Config } from './config';

/**
 * Allowed range of the parameters whose sensible range depends on other
 * parameters, with a human reason per side, so the UI can paint forbidden
 * zones red. Formulas mirror `src/assembly/build.ts`; this module must not
 * import from `src/assembly`.
 */
export interface Limit {
  min?: number;
  max?: number;
  whyMin?: string;
  whyMax?: string;
}

const mm = (n: number): number => Math.round(n);

/** Round down to a whole 0.05 module step without float noise. */
function floorModule(x: number): number {
  const k = Math.floor(x / 0.05 + 1e-9);
  return (k * 5) / 100;
}

/**
 * Bounds keyed by config path, e.g. 'wheels.d'. Only paths with at least one
 * bound appear. When several rules bound the same side of a path, the tightest
 * bound and its reason win.
 */
export function paramLimits(c: Config): Record<string, Limit> {
  const out: Record<string, Limit> = {};
  const setMin = (path: string, v: number, why: string): void => {
    const l = (out[path] ??= {});
    if (l.min === undefined || v > l.min) {
      l.min = v;
      l.whyMin = why;
    }
  };
  const setMax = (path: string, v: number, why: string): void => {
    const l = (out[path] ??= {});
    if (l.max === undefined || v < l.max) {
      l.max = v;
      l.whyMax = why;
    }
  };

  const wheeled = hasWheels(c);
  const steered = c.type === 'buggy' || c.type === 'truck' || c.type === 'crawler';
  const buggy = c.type === 'buggy';
  const motorAxle = axleMotors(c);
  const shaftAxle = (c.type === 'truck' || c.type === 'crawler') && !motorAxle;

  if (wheeled) {
    const R = c.wheels.d / 2;
    const wb = c.body.wheelbase;
    // the rear wheels (wheels.dRear / wRear, buggy diameter): same as the front ones when unset
    const rw = wheelsOf(c, true).wheels;
    const RR = rw.d / 2;

    // 1. Tyres must not touch front-to-rear.
    // with no separate rear diameter both ends grow together
    setMax('wheels.d', rw.d === c.wheels.d && !(c.wheels.dRear > 0 && buggy) ? wb - 12 : 2 * wb - rw.d - 24, `Передние и задние колёса заденут друг друга при базе ${mm(wb)} мм`);
    if (c.wheels.dRear > 0 && buggy) setMax('wheels.dRear', 2 * wb - c.wheels.d - 24, `Передние и задние колёса заденут друг друга при базе ${mm(wb)} мм`);
    setMin('body.wheelbase', (c.wheels.d + rw.d) / 2 + 12, `Колёса Ø${mm(c.wheels.d)}${rw.d !== c.wheels.d ? `/${mm(rw.d)}` : ''} заденут друг друга`);

    // 2. Chassis must reach both axles.
    setMin('body.length', wb + 30, `Короче базы ${mm(wb)} мм + 30: оси окажутся вне шасси`);
    setMax('body.wheelbase', c.body.length - 30, `Длина шасси ${mm(c.body.length)} мм`);

    // 3. Chassis must fit between the wheels.
    const trackPlain = c.body.width + c.wheels.w + 6;
    const trackIn = Math.min(trackOf(c, false), trackOf(c, true));
    setMax('body.width', Math.min(trackOf(c, false) - c.wheels.w, trackOf(c, true) - rw.w) - 6, `Шире пространства между колёсами (колея ${mm(trackIn)}, шина ${mm(c.wheels.w)})`);
    const whyTrack = `Шасси ${mm(c.body.width)} мм не помещается между колёсами`;
    setMin('body.track', trackPlain, whyTrack);
    // a separate rear track is bounded by the same chassis width
    if (c.body.trackRear > 0) setMin('body.trackRear', c.body.width + rw.w + 6, 'Шасси не помещается между задними колёсами');
    if (c.wheels.wRear > 0 && rw.w !== c.wheels.w) setMax('wheels.wRear', trackOf(c, true) - c.body.width - 6, `Задняя шина шире места между шасси ${mm(c.body.width)} мм и задней колеёй ${mm(trackOf(c, true))} мм`);
    // a coaxial gearmotor (N20) on a skid plate: the wheel hub grows a boss to its short shaft, up to 25 mm
    // (buildSkid: mount face at W/2 + 6, boss = wheel inner face − face − 0.5)
    if (c.type === 'skid' && c.motor.kind === 'n20' && c.motor.gearbox) {
      const reach = 2 * (6 + 0.5 + 25);
      setMax('body.track', c.body.width + c.wheels.w + reach, `Ступица колеса не дотянется до вала ${c.motor.name} при шасси ${mm(c.body.width)} мм`);
      setMin('body.width', c.body.track - c.wheels.w - reach, `Ступица колеса не дотянется до вала ${c.motor.name} при колее ${mm(c.body.track)} мм`);
    }
    // the same rule seen from the tyre: it grows inward from the track line
    setMax('wheels.w', c.body.track - c.body.width - 6, `Шина шире места между шасси ${mm(c.body.width)} мм и колеёй ${mm(c.body.track)} мм — расширьте колею или сузьте шасси`);

    // 4. Steered wheels: the front tyre swings about the kingpin.
    if (steered) {
      const swing = 2 * R * Math.sin((c.steering.maxAngle * Math.PI) / 180) * 0.5;
      setMin('body.track', trackPlain + swing, `${whyTrack} с поворотом ±${mm(c.steering.maxAngle)}°`);
    }

    if (buggy) {
      // 5. Spur gear on the rear axle at height R must keep a ground gap.
      const g = Math.max(5, c.body.clearance * 0.5);
      const whyGear = `Ведомая шестерня больше колеса: её край опустится ниже ${mm(g)} мм над землёй`;
      if (c.drive.module > 0) setMax('drive.spur', Math.floor((2 * (RR - g)) / c.drive.module - 2), whyGear);
      if (c.drive.spur + 2 > 0) setMax('drive.module', floorModule((2 * (RR - g)) / (c.drive.spur + 2)), whyGear);

      // 5b. A TT gearmotor beside the axle: its gearbox needs room between pinion and axle
      if (sideShaftMotor(c) && c.drive.module > 0) {
        const { module: m, pinion, spur, motorTurn: turn } = c.drive;
        const need = sideShaftGears(c.motor, { turn, tol: c.print.tol, axleD: c.drive.axleD, module: m, axleZ: RR, baseZ: c.body.clearance + c.body.thickness });
        const why = `${c.motor.name} заденет ось: шестерни слишком малы`;
        setMin('drive.spur', need.teeth - pinion, why);
        setMin('drive.pinion', need.teeth - spur, why);
        setMin('drive.module', Math.ceil((20 * need.C) / (pinion + spur)) / 10, why);
        const C = Math.max(need.C, (m * (pinion + spur)) / 2);
        if (turn === 'back') setMin('body.length', Math.ceil(wb + 2 * (Math.sqrt(C * C - need.dz * need.dz) + sideShaftReach(c.motor, turn, c.print.tol).far + 1)), 'Мотор за осью торчит из плиты');
      }

      // 6. The axle (on its bearing/kingpin carrier) must stay above the plate.
      const t = c.body.thickness;
      const b = axleBearing(c);
      const kingR = Math.max(5, c.drive.axleD / 2 + 3.5);
      const gap = Math.max(14, 2 * kingR + 4);
      let front = R - gap / 2 - 4 - t - 2;
      if (wishboned(c)) {
        // the arms' inner pins stand 5.2 mm over the plate and at most a fifth of the arm above the outer ones
        // (src/parts/wishbone.ts: outer pins kingR + 4.7 inboard of the kingpins, inner ones at 11 mm)
        const fixed = 2 * (7 + kingR + 4.7 + 11) + c.wheels.w;
        setMin('body.track', Math.ceil(fixed + 2 * 22), 'Нижний рычаг подвески короче 22 мм: колёсам не хватит хода');
        front = R - gap / 2 - 1 + Math.max(0, (c.body.track - fixed) / 2) * 0.2 - 5.2 - t;
      }
      const maxClear = Math.floor(Math.min(RR - t - b.D / 2 - 5, front));
      setMax('body.clearance', maxClear, `Колёса Ø${mm(Math.min(c.wheels.d, rw.d))}: ось должна быть выше плиты`);
    }

    // 6b. Skid plate: the drive units (and the idler axle blocks) stand on the plate under the axle line.
    if (c.type === 'skid') {
      const t = c.body.thickness;
      const m = c.motor;
      const unit = m.kind === 'tt' && m.gearbox ? m.gearbox.w / 2 + 1 : m.kind === 'n20' && m.gearbox ? m.d / 2 + 2 : axleBearing(c).D / 2 + 5;
      const idler = c.drive.motorsPerSide === 1 ? c.drive.axleD / 2 + 6 : 0;
      setMax('body.clearance', Math.floor(R - t - Math.max(unit, idler)), `Колёса Ø${mm(c.wheels.d)}: моторы и оси стоят на плите под осью колёс`);
      // side gear drives: the spur hangs at the axle height
      if (!m.gearbox && c.drive.module > 0) {
        const g = Math.max(5, c.body.clearance * 0.5);
        const whyGear = `Ведомая шестерня опустится ниже ${mm(g)} мм над землёй`;
        setMax('drive.spur', Math.floor((2 * (R - g)) / c.drive.module - 2), whyGear);
        if (c.drive.spur + 2 > 0) setMax('drive.module', floorModule((2 * (R - g)) / (c.drive.spur + 2)), whyGear);
      }
    }

    // 7. The axle ring gear must not drag on the ground.
    if (shaftAxle) {
      const ringR = (gearSizes(c).bevelM * (c.drive.ring + 2)) / 2;
      setMin('wheels.d', 2 * (ringR + 10), 'Коронная шестерня моста цепляет землю');
      // 8. The centre transmission sits on the tray between the bottom rail flanges
      //    (inner gap = width - 17); its case is as wide as the spur + 6.
      const m = c.drive.module;
      setMax('drive.spur', Math.floor((c.body.width - 23) / m - 2), `Редуктор с такой шестернёй шире рамы ${mm(c.body.width)} мм между полками лонжеронов`);
      setMin('body.width', Math.ceil(Math.max(m * (c.drive.spur + 2), c.motor.d, 26 - 6) + 23), `Редуктор (шестерня ${c.drive.spur}T m${m}, мотор Ø${mm(c.motor.d)}) не встаёт между лонжеронами`);
      // 10. 4×4: the motor hangs over the rear output shaft; when pinion + spur leave its can on the
      //     driveshaft yoke, an idler in the transmission lifts it (src/parts/drivetrain.ts
      //     transmissionLayout), so gears and motor size are not bounded by the yoke.
      // 9. Leaf springs need overhang past each axle for the rear hanger.
      if (c.suspension.kind === 'leaf') {
        setMin('body.length', c.body.wheelbase + 80, `Рессорам нужен свес рамы ≥ 40 мм за каждым мостом`);
        setMax('body.wheelbase', c.body.length - 80, `Рессорам нужен свес рамы ≥ 40 мм за каждым мостом`);
      }
    }
  }

  // Small crawler with a gearmotor on each axle: everything follows from the axle's layout.
  if (motorAxle) {
    const l = microLayout(c);
    const { module: m, pinion, spur } = c.drive;
    setMin('body.track', l.minTrack, `На мосту не помещаются мотор ${c.motor.name} с шестернями и серво ${c.servo.name}`);
    setMax('body.width', l.maxW, `Колёса на упоре ±${mm(c.steering.maxAngle)}° заденут тяги подвески`);
    if (m > 0) {
      const cd = l.cd + Math.max(0, l.short.gears);
      if (l.short.gears > 0.05) {
        const why = 'Мотор заденет подшипник оси: шестерни слишком малы';
        setMin('drive.spur', Math.ceil((2 * cd) / m - pinion), why);
        setMin('drive.pinion', Math.ceil((2 * cd) / m - spur), why);
      }
      // the housing: 1.3 mm over the teeth
      for (const [half, why] of [[l.R - 5, 'Мост с такой шестернёй цепляет землю'], [l.barZ - l.short.spur, 'Балка вокруг такой шестерни не даёт кулакам повернуться']] as const) {
        setMax('drive.spur', Math.floor((2 * (half - 1.3)) / m - 2), why);
        setMax('drive.module', floorModule((2 * (half - 1.3)) / (spur + 2)), why);
      }
    }
    // the knuckles' forks hang under the axle whatever the frame's height (cf. the ground check)
    const fork = l.gap / 2 + MICRO_FORK;
    const free = l.R - fork;
    setMin('wheels.d', Math.ceil(2 * (fork + Math.max(5, Math.min(0.6 * c.body.clearance, c.body.clearance - 6)))), 'Вилки поворотных кулаков цепляют землю');
    setMax('body.clearance', Math.floor(Math.max(free / 0.6, free + 6)), `Мосты всё равно висят в ${mm(free)} мм от земли: выше поднимется только рама`);
  }

  // Screw-propelled vehicle: the hull between the drums, below their axes, the drums as tall as they print.
  if (c.type === 'screw') {
    const D = c.augers.d + 2 * c.augers.bladeH;
    setMax('body.width', Math.floor(c.body.track - D - 6), `Шире пространства между шнеками (колея ${mm(c.body.track)}, шнек Ø${mm(D)} с лопастями)`);
    setMin('body.track', D + c.body.width + 6, `Корпус ${mm(c.body.width)} мм не помещается между шнеками Ø${mm(D)}`);
    setMax('augers.d', c.body.track - c.body.width - 6 - 2 * c.augers.bladeH, `Шнеки заденут корпус ${mm(c.body.width)} мм при колее ${mm(c.body.track)} мм`);
    setMax('augers.bladeH', (c.body.track - c.body.width - 6 - c.augers.d) / 2, `Лопасти заденут корпус ${mm(c.body.width)} мм при колее ${mm(c.body.track)} мм`);
    setMax('body.clearance', Math.floor(D / 2 - c.body.thickness - 4), `Днище висит под осями шнеков (ось на высоте ${mm(D / 2)} мм)`);
    setMax('body.length', Math.floor(c.print.bedZ + 2 * (AUGER_BEAM_T + AUGER_GAP)), `Шнек печатается стоя: выше ${mm(c.print.bedZ)} мм стол по Z не даёт`);
  }

  return out;
}

/** Value outside [min, max] for a config path -> the reason, else null. */
export function limitViolation(c: Config, path: string, value: number): string | null {
  const l = paramLimits(c)[path];
  if (!l) return null;
  if (l.min !== undefined && value < l.min) return l.whyMin ?? null;
  if (l.max !== undefined && value > l.max) return l.whyMax ?? null;
  return null;
}
