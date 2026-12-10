import { bearingForShaft } from './catalog/hardware';
import { gearSizes, trackOf, type Config } from './config';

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

  const wheeled = c.type !== 'tank';
  const steered = c.type === 'buggy' || c.type === 'truck' || c.type === 'crawler';
  const buggy = c.type === 'buggy';
  const shaftAxle = c.type === 'truck' || c.type === 'crawler';

  if (wheeled) {
    const R = c.wheels.d / 2;
    const wb = c.body.wheelbase;

    // 1. Tyres must not touch front-to-rear.
    setMax('wheels.d', wb - 12, `Передние и задние колёса заденут друг друга при базе ${mm(wb)} мм`);
    setMin('body.wheelbase', c.wheels.d + 12, `Колёса Ø${mm(c.wheels.d)} заденут друг друга`);

    // 2. Chassis must reach both axles.
    setMin('body.length', wb + 30, `Короче базы ${mm(wb)} мм + 30: оси окажутся вне шасси`);
    setMax('body.wheelbase', c.body.length - 30, `Длина шасси ${mm(c.body.length)} мм`);

    // 3. Chassis must fit between the wheels.
    const trackPlain = c.body.width + c.wheels.w + 6;
    const trackIn = Math.min(trackOf(c, false), trackOf(c, true));
    setMax('body.width', trackIn - c.wheels.w - 6, `Шире пространства между колёсами (колея ${mm(trackIn)}, шина ${mm(c.wheels.w)})`);
    const whyTrack = `Шасси ${mm(c.body.width)} мм не помещается между колёсами`;
    setMin('body.track', trackPlain, whyTrack);
    // a separate rear track is bounded by the same chassis width
    if (c.body.trackRear > 0) setMin('body.trackRear', c.body.width + c.wheels.w + 6, 'Шасси не помещается между задними колёсами');
    // a coaxial gearmotor (N20) on a skid plate: its shaft must reach into the wheel hub
    if (c.type === 'skid' && c.motor.kind === 'n20' && c.motor.gearbox) {
      const wall = c.drive.mountWall > 0 ? c.drive.mountWall : 3;
      setMax('body.track', c.body.width + 2 * (2 - wall + c.motor.shaftLen) + c.wheels.w, `Вал ${c.motor.name} (${mm(c.motor.shaftLen)} мм) не достанет до колеса при шасси ${mm(c.body.width)} мм`);
      setMin('body.width', c.body.track - c.wheels.w - 2 * (2 - wall + c.motor.shaftLen), `Вал ${c.motor.name} не достанет до колеса при колее ${mm(c.body.track)} мм`);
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
      if (c.drive.module > 0) setMax('drive.spur', Math.floor((2 * (R - g)) / c.drive.module - 2), whyGear);
      if (c.drive.spur + 2 > 0) setMax('drive.module', floorModule((2 * (R - g)) / (c.drive.spur + 2)), whyGear);

      // 6. The axle (on its bearing/kingpin carrier) must stay above the plate.
      const t = c.body.thickness;
      const b = bearingForShaft(c.drive.axleD);
      const kingR = Math.max(5, c.drive.axleD / 2 + 3.5);
      const gap = Math.max(14, 2 * kingR + 4);
      const maxClear = Math.floor(Math.min(R - t - b.D / 2 - 5, R - gap / 2 - 4 - t - 2));
      setMax('body.clearance', maxClear, `Колёса Ø${mm(c.wheels.d)}: ось должна быть выше плиты`);
    }

    // 6b. Skid plate: the drive units (and the idler axle blocks) stand on the plate under the axle line.
    if (c.type === 'skid') {
      const t = c.body.thickness;
      const m = c.motor;
      const unit = m.kind === 'tt' && m.gearbox ? m.gearbox.w / 2 + 1 : m.kind === 'n20' && m.gearbox ? m.d / 2 + 2 : bearingForShaft(c.drive.axleD).D / 2 + 5;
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
      // 10. 4×4: the motor hangs over the rear output shaft; its can must clear the driveshaft yoke there.
      //     Yoke radius mirrors uJoint() (printed) and driveshaft() (bought) in src/parts/drivetrain.ts.
      if (c.drive.layout === 'awd' && m > 0) {
        const pin = c.drive.axleD < 4 ? 1.5 : 2;
        const dsD = Math.max(5, c.drive.axleD + 1);
        const yokeR = c.make.driveshafts === 'print' ? Math.max(c.drive.axleD / 2 + 2.4, Math.hypot((pin + 4.6) / 2 + 2.2, (pin + 4) / 2)) : Math.hypot(0.9 * dsD, 0.65 * dsD + 1.1);
        const need = c.motor.d / 2 + yokeR + 1;
        const why = `Мотор Ø${mm(c.motor.d)} задевает кардан: между осями мотора и вала нужно ≥ ${need.toFixed(1)} мм`;
        setMin('drive.spur', Math.ceil((2 * need) / m - c.drive.pinion - 1e-9), why);
        setMin('drive.pinion', Math.ceil((2 * need) / m - c.drive.spur - 1e-9), why);
        setMin('drive.module', (Math.ceil((2 * need) / (c.drive.pinion + c.drive.spur) / 0.05 - 1e-9) * 5) / 100, why);
        setMax('motor.d', Math.floor((m * (c.drive.pinion + c.drive.spur) - 2 * yokeR - 2) * 10) / 10, `Мотор толще — заденет кардан при шестернях ${c.drive.pinion}/${c.drive.spur} m${m}`);
      }
      // 9. Leaf springs need overhang past each axle for the rear hanger.
      if (c.suspension.kind === 'leaf') {
        setMin('body.length', c.body.wheelbase + 80, `Рессорам нужен свес рамы ≥ 40 мм за каждым мостом`);
        setMax('body.wheelbase', c.body.length - 80, `Рессорам нужен свес рамы ≥ 40 мм за каждым мостом`);
      }
    }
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
