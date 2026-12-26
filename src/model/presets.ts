import { cloneSpec, getBattery, getBoard, getLinear, getMotor, getServo, getSpring } from './catalog';
import type { BoardSpec } from './catalog/types';
import type { ChassisType, Config, ConfigPatch } from './config';
import { DEFAULT_BEARING_CUSTOM, DEFAULT_TENSION_SPRING, mergeDeep, normalizeConfig } from './config';

function must<T>(v: T | undefined, what: string): T {
  if (!v) throw new Error(`catalog entry missing: ${what}`);
  return cloneSpec(v);
}

const boards = (...ids: string[]): BoardSpec[] => ids.map((id) => must(getBoard(id), id));

/** Base design: 1/12-ish 2WD buggy on a plate. Every preset is a patch over this. */
export function baseConfig(): Config {
  return {
    v: 1,
    name: 'Моё шасси',
    variant: '',
    type: 'buggy',
    body: { frame: 'plate', wheelbase: 200, track: 160, trackRear: 0, clearance: 18, length: 250, width: 96, thickness: 4, lightening: 'hex', bumpers: true, bumperMount: 'rigid', bumperWaves: 2, bumperWaveT: 1.6, compact: false },
    place: { battery: { on: false, x: 0, y: 0 }, deck: { on: false, x: 0, y: 0 } },
    drive: { layout: 'rwd', axle: 'spool', transfer: 'direct', motorAt: 'center', motorTurn: 'front', module: 1, pinion: 10, spur: 48, ring: 30, ringPinion: 10, axleD: 5, bearing: '', bearingCustom: { ...DEFAULT_BEARING_CUSTOM }, motorsPerSide: 1, mountWall: 0, gearWidth: 0, bevelModule: 0, bevelFace: 0, knuckleJoint: 'single' },
    steering: { kind: 'servo', maxAngle: 30, ackermann: true, servoMount: 'bridge', linkage: 'rod', servoOrient: 'up', armLen: 0 },
    suspension: { kind: 'rigid', front: 'beam', travel: 10, spring: must(getSpring('std-35-med'), 'spring'), leaves: 3, leafWidth: 10, leafThickness: 1.6 },
    wheels: { d: 80, w: 34, dRear: 0, wRear: 0, rim: 'spoke5', tread: 'knobby', rimRatio: 0.62, hub: 'hex12', bearing: '', bearingCustom: { ...DEFAULT_BEARING_CUSTOM } },
    tracks: { kind: 'links', width: 36, pitch: 12, sprocketTeeth: 11, roadWheels: 4, roadWheelD: 30, linkThickness: 4, pinD: 1.75, beltT: 2, tensioner: false, spring: { ...DEFAULT_TENSION_SPRING } },
    augers: { count: 2, d: 54, lead: 80, starts: 2, bladeH: 9 },
    motor: must(getMotor('370'), 'motor'),
    servo: must(getServo('mg996r'), 'servo'),
    linear: must(getLinear('ls5-12'), 'linear'),
    battery: { ...must(getBattery('lipo-2s-1000'), 'battery'), series: 2, parallel: 1 },
    boards: boards('esc-brushed-30a', 'rx-4ch'),
    make: { axles: 'buy', tires: 'print', leafSprings: 'print', driveshafts: 'print', links: 'print', gears: 'print', shocks: 'buy' },
    print: { bedX: 220, bedY: 220, bedZ: 256, tol: 0.2, screw: 3, screwHead: 'cap', material: 'PETG', color: '#f2a33a', accent: '#dfe3e6', bearingKit: '' },
  };
}

export interface Preset {
  id: ChassisType;
  title: string;
  subtitle: string;
  tags: string[];
  patch: (base: Config) => ConfigPatch;
}

export const PRESETS: Preset[] = [
  {
    id: 'buggy',
    title: 'Багги 2WD',
    subtitle: 'Плита, задний привод напрямую на ось, рулевое серво',
    tags: ['прямой привод', 'плита', 'серво'],
    patch: () => ({ name: 'Багги 2WD', type: 'buggy' }),
  },
  {
    id: 'truck',
    title: 'Трак 2WD',
    subtitle: 'Лонжероны, задний мост с дифференциалом, кардан, пружины',
    tags: ['дифференциал', 'кардан', 'амортизаторы'],
    patch: () => ({
      name: 'Трак 2WD',
      type: 'truck',
      body: { frame: 'ladder', wheelbase: 260, track: 190, clearance: 60, length: 330, width: 70, lightening: 'circles' },
      drive: { layout: 'rwd', axle: 'diff', transfer: 'shaft', module: 1, pinion: 13, spur: 45, ring: 30, ringPinion: 10, axleD: 5 },
      suspension: { kind: 'coil', travel: 18 },
      wheels: { d: 100, w: 40, rim: 'dish', tread: 'chevron', rimRatio: 0.6, hub: 'hex12' },
      motor: cloneSpec(getMotor('540')!),
      battery: { ...cloneSpec(getBattery('18650')!), series: 2, parallel: 1 },
    }),
  },
  {
    id: 'crawler',
    title: 'Краулер 4×4',
    subtitle: 'Лонжероны, два моста, раздатка и карданы, рессоры',
    tags: ['4×4', 'кардан', 'рессоры'],
    patch: () => ({
      name: 'Краулер 4×4',
      type: 'crawler',
      body: { frame: 'ladder', wheelbase: 250, track: 180, clearance: 71, length: 380, width: 76, lightening: 'circles', bumpers: true },
      drive: { layout: 'awd', axle: 'spool', transfer: 'shaft', module: 0.8, pinion: 11, spur: 54, ring: 32, ringPinion: 9, axleD: 5 },
      suspension: { kind: 'leaf', travel: 25, leaves: 4, leafWidth: 10, leafThickness: 1.4 },
      wheels: { d: 108, w: 42, rim: 'beadlock', tread: 'crawler', rimRatio: 0.52, hub: 'hex12' },
      motor: cloneSpec(getMotor('540')!),
      steering: { maxAngle: 35 },
      battery: { ...cloneSpec(getBattery('18650')!), series: 2, parallel: 1 },
    }),
  },
  {
    id: 'tank',
    title: 'Танк',
    subtitle: 'Гусеницы, два мотора, поворот разностью скоростей',
    tags: ['гусеницы', '2 мотора', 'без серво'],
    patch: () => ({
      name: 'Гусеничная платформа',
      type: 'tank',
      body: { frame: 'plate', wheelbase: 180, track: 150, clearance: 22, length: 210, width: 96, lightening: 'slots', bumpers: false },
      drive: { layout: 'dual', axle: 'spool', transfer: 'direct', axleD: 4, motorsPerSide: 1 },
      tracks: { width: 34, pitch: 12, sprocketTeeth: 11, roadWheels: 4, roadWheelD: 30, linkThickness: 4, pinD: 1.75 },
      motor: cloneSpec(getMotor('tt')!),
      battery: { ...cloneSpec(getBattery('18650')!), series: 2, parallel: 1 },
      boards: boards('esp32-devkit', 'l298n'),
    }),
  },
  {
    id: 'skid',
    title: 'Скид-стир 4×4',
    subtitle: 'Мотор на каждое колесо, поворот как у танка',
    tags: ['4 мотора', 'без серво', 'робот'],
    patch: () => ({
      name: 'Скид-стир 4×4',
      type: 'skid',
      body: { frame: 'plate', wheelbase: 150, track: 170, clearance: 16, length: 200, width: 104, lightening: 'hex', bumpers: true },
      drive: { layout: 'dual', axle: 'spool', transfer: 'direct', axleD: 4, motorsPerSide: 2 },
      wheels: { d: 66, w: 28, rim: 'mesh', tread: 'knobby', rimRatio: 0.66, hub: 'bearing' },
      motor: cloneSpec(getMotor('tt')!),
      battery: { ...cloneSpec(getBattery('18650')!), series: 2, parallel: 1 },
      boards: boards('nano', 'l298n'),
    }),
  },
  // everything that is not a car or a tank; its own preset is the screw-propelled vehicle
  {
    id: 'screw',
    title: 'Разное',
    subtitle: 'Шнекоход: два винтовых барабана вместо колёс — для снега, песка, грязи и воды',
    tags: ['шнекоход', 'снег и грязь'],
    patch: () => ({
      name: 'Шнекоход',
      type: 'screw',
      body: { frame: 'plate', wheelbase: 180, track: 172, clearance: 18, length: 204, width: 94, lightening: 'slots', bumpers: false },
      drive: { layout: 'dual', axle: 'spool', transfer: 'direct', axleD: 4, motorsPerSide: 1, module: 0.8, pinion: 10, spur: 60 },
      augers: { count: 2, d: 54, lead: 80, starts: 2, bladeH: 9 },
      motor: cloneSpec(getMotor('tt')!),
      battery: { ...cloneSpec(getBattery('18650')!), series: 2, parallel: 1 },
      boards: boards('esp32-devkit', 'l298n'),
    }),
  },
];

/**
 * Presets inside a chassis type: a patch over the type preset. Each one must build with no clash
 * and no error and fit the 220 mm bed (tests/variants.test.ts runs them all).
 */
export interface Variant {
  type: ChassisType;
  id: string;
  title: string;
  hint: string;
  patch: (base: Config) => ConfigPatch;
}

const smallElectronics = () => ({
  battery: { ...must(getBattery('lipo-1s-600'), 'battery'), series: 1, parallel: 1 },
  boards: boards('xiao', 'tb6612'),
});

/** The small N20 buggy: Ø55 wheels, m0.4 stage on a Ø2 axle, micro servo on the plate. */
const miniBuggy = (): ConfigPatch => ({
  body: { wheelbase: 129, track: 113, clearance: 8, length: 166, width: 63, lightening: 'none', bumpers: true },
  wheels: { d: 55, w: 28, rim: 'spoke5', tread: 'knobby', rimRatio: 0.62, hub: 'hex7' },
  drive: { module: 0.4, pinion: 9, spur: 23, axleD: 2 },
  steering: { kind: 'servo', maxAngle: 30, servoMount: 'plate' },
  motor: must(getMotor('n20'), 'motor'),
  servo: must(getServo('sg90'), 'servo'),
  ...smallElectronics(),
});

export const VARIANTS: Variant[] = [
  {
    type: 'buggy', id: 'mini-n20', title: 'Мини на N20',
    hint: 'Колёса Ø55, мотор-редуктор N20, микро-серво на плите, 1S LiPo, XIAO + TB6612',
    patch: () => ({ name: 'Мини-багги N20', ...miniBuggy() }),
  },
  {
    type: 'buggy', id: 'linear-micro', title: 'Микро с линейным рулём',
    hint: 'Мини на N20, руль — линейный шаговый привод (ход 12 мм) вместо серво',
    patch: () => ({ name: 'Микро-багги, линейный руль', ...miniBuggy(), steering: { kind: 'linear', maxAngle: 30 } }),
  },
  {
    type: 'buggy', id: 'onroad', title: 'Шоссейная 1:10',
    hint: 'Низкий клиренс, широкие слики, мелкий модуль шестерён, серво на плите',
    patch: () => ({
      name: 'Шоссейная багги',
      body: { wheelbase: 220, track: 170, clearance: 10, length: 270, width: 96, lightening: 'slots' },
      wheels: { d: 64, w: 26, rim: 'mesh', tread: 'slick', rimRatio: 0.7, hub: 'hex12' },
      drive: { module: 0.6, pinion: 12, spur: 56 },
      steering: { maxAngle: 35, servoMount: 'plate' },
    }),
  },
  {
    type: 'buggy', id: 'dragster', title: 'Драгстер',
    hint: 'Узкие передние колёса, большие и широкие задние (Ø100×44)',
    patch: () => ({
      name: 'Драгстер',
      body: { wheelbase: 230, track: 150, trackRear: 170, clearance: 14, length: 290, width: 90, lightening: 'circles' },
      wheels: { d: 66, w: 24, dRear: 100, wRear: 44, rim: 'spoke5', tread: 'slick', rimRatio: 0.62, hub: 'hex12' },
      steering: { maxAngle: 25, servoMount: 'plate' },
    }),
  },
  {
    type: 'buggy', id: 'drift', title: 'Дрифт 1:10',
    hint: 'Низкая плита, слики Ø64, вынос ±50°, серво лежит на боку, спереди двойные рычаги с амортизаторами, бесколлекторный 3650',
    patch: () => ({
      name: 'Дрифт-кар',
      body: { wheelbase: 257, track: 178, clearance: 10, length: 330, width: 100, lightening: 'slots' },
      wheels: { d: 64, w: 26, rim: 'mesh', tread: 'slick', rimRatio: 0.7, hub: 'hex12' },
      drive: { module: 0.6, pinion: 18, spur: 74 },
      steering: { maxAngle: 50, servoOrient: 'side-left' },
      suspension: { front: 'wishbone', travel: 8, spring: must(getSpring('buggy-16'), 'spring') },
      motor: must(getMotor('bl3650'), 'motor'),
      servo: must(getServo('ds3218'), 'servo'),
      battery: { ...must(getBattery('lipo-2s-5000'), 'battery'), series: 1, parallel: 1 },
      boards: boards('esc-bl-60a', 'rx-4ch'),
    }),
  },
  {
    type: 'buggy', id: 'prerunner', title: 'Прераннер',
    hint: 'Высокая машина для бездорожья: колёса Ø100 с бедлоками, спереди двойные рычаги с ходом 20 мм, мотор 540',
    patch: () => ({
      name: 'Прераннер',
      body: { wheelbase: 240, track: 206, clearance: 28, length: 300, width: 96, lightening: 'hex' },
      wheels: { d: 100, w: 40, rim: 'beadlock', tread: 'crawler', rimRatio: 0.55, hub: 'hex12' },
      drive: { module: 1, pinion: 10, spur: 56 },
      steering: { maxAngle: 35 },
      suspension: { front: 'wishbone', travel: 20, spring: must(getSpring('long-50'), 'spring') },
      motor: must(getMotor('540'), 'motor'),
    }),
  },
  {
    type: 'truck', id: 'short', title: 'Короткий трак',
    hint: 'База 230 мм, колёса Ø90, рама короче',
    patch: () => ({
      name: 'Короткий трак',
      body: { wheelbase: 230, track: 180, clearance: 55, length: 300, width: 70 },
      wheels: { d: 90, w: 36 },
    }),
  },
  {
    type: 'truck', id: 'wide-rear', title: 'Трак с широкими задними',
    hint: 'Задние шины шире передних (48 против 40 мм)',
    patch: () => ({ name: 'Трак, широкие задние', wheels: { wRear: 48 }, body: { trackRear: 200 } }),
  },
  {
    type: 'crawler', id: 'short', title: 'Короткий краулер',
    hint: 'База 220 мм, колёса Ø100 — проходимее в узких местах',
    patch: () => ({
      name: 'Короткий краулер',
      body: { wheelbase: 220, length: 340 },
      wheels: { d: 100, w: 40 },
    }),
  },
  {
    type: 'crawler', id: 'links', title: 'Краулер на тягах',
    hint: 'Мосты на продольных тягах с пружинными амортизаторами вместо рессор, длинная база — карданы стоят ровнее',
    patch: () => ({
      name: 'Краулер на тягах',
      body: { wheelbase: 270, length: 350, track: 188, width: 76 },
      wheels: { d: 100, w: 38 },
      steering: { maxAngle: 30 },
      suspension: { kind: 'coil', spring: must(getSpring('crawler-45'), 'spring') },
    }),
  },
  {
    type: 'crawler', id: 'micro', title: 'Микро 1:24',
    hint: 'База 130 мм, колёса Ø55, на каждом мосту свой мотор-редуктор N20, серво на переднем мосту, рама из двух бортов, 1S LiPo, XIAO + TB6612',
    patch: () => ({
      name: 'Микро-краулер 1:24',
      body: { wheelbase: 130, track: 104, clearance: 19, length: 170, width: 44, thickness: 3, lightening: 'slots' },
      wheels: { d: 55, w: 18, rim: 'mesh', tread: 'crawler', rimRatio: 0.62, hub: 'hex7' },
      drive: { motorAt: 'axle', module: 0.5, pinion: 14, spur: 24, axleD: 3 },
      steering: { maxAngle: 30 },
      suspension: { kind: 'coil', travel: 6, spring: must(getSpring('mini-24'), 'spring') },
      motor: must(getMotor('n20-3v-171'), 'motor'),
      servo: must(getServo('sg90'), 'servo'),
      ...smallElectronics(),
    }),
  },
  {
    type: 'tank', id: 'mini-n20', title: 'Мини на N20',
    hint: 'Два N20, база 103, узкие гусеницы 20 мм, 1S LiPo, ESP32-C3 + TB6612',
    patch: () => ({
      name: 'Мини-танк N20',
      body: { wheelbase: 103, track: 102, clearance: 12, length: 134, width: 96, lightening: 'slots' },
      tracks: { width: 20, pitch: 12.5, sprocketTeeth: 11, roadWheels: 2, roadWheelD: 19, linkThickness: 3.5 },
      motor: must(getMotor('n20'), 'motor'),
      battery: { ...must(getBattery('lipo-1s-600'), 'battery'), series: 1, parallel: 1 },
      boards: boards('esp32-c3-supermini', 'tb6612'),
    }),
  },
  {
    type: 'tank', id: 'm130', title: 'На моторах 130',
    hint: 'Два мотора 130 с шестернями, колея 160',
    patch: () => ({ name: 'Танк на 130', body: { width: 120, track: 160, length: 186 }, motor: must(getMotor('130'), 'motor') }),
  },
  {
    type: 'skid', id: 'mini-n20', title: 'Мини на N20',
    hint: 'Четыре N20, колёса Ø50, 1S LiPo, XIAO + TB6612',
    patch: () => ({
      name: 'Мини скид-стир N20',
      body: { wheelbase: 115, track: 120, clearance: 10, length: 165, width: 74 },
      wheels: { d: 50, w: 22, rim: 'mesh', tread: 'knobby', rimRatio: 0.66 },
      motor: must(getMotor('n20'), 'motor'),
      ...smallElectronics(),
    }),
  },
  {
    type: 'screw', id: 'mini-n20', title: 'Мини-шнекоход на N20',
    hint: 'Моторы N20 спрятаны в барабанах Ø36, 1S LiPo, XIAO + TB6612',
    patch: () => ({
      name: 'Мини-шнекоход N20',
      body: { track: 118, clearance: 11, length: 150, width: 64 },
      augers: { d: 36, lead: 56, starts: 2, bladeH: 6 },
      drive: { axleD: 3 },
      motor: must(getMotor('n20'), 'motor'),
      ...smallElectronics(),
    }),
  },
  {
    type: 'screw', id: 'quad', title: 'На четырёх шнеках',
    hint: 'По два коротких на борт, крест-накрест, четыре мотора TT: разворот на месте и на твёрдом полу, ход боком',
    patch: () => ({
      name: 'Шнекоход на четырёх шнеках',
      body: { length: 210 },
      augers: { count: 4 },
      boards: boards('esp32-devkit', 'tb6612', 'tb6612'),
    }),
  },
  {
    type: 'screw', id: 'm370', title: 'Шнекоход на 370',
    hint: 'Два мотора 370 и венцы на барабанах 6:1 — быстрее, для снега и мокрой грязи',
    patch: () => ({
      name: 'Шнекоход на 370',
      augers: { d: 58, lead: 90, starts: 2, bladeH: 10 },
      body: { track: 184 },
      motor: must(getMotor('370'), 'motor'),
      battery: { ...must(getBattery('lipo-2s-1000'), 'battery'), series: 2, parallel: 1 },
    }),
  },
];

/** The type preset with one of its variants on top ('' or unknown = the type preset itself). */
export function variantConfig(type: ChassisType, id: string, keep?: Partial<Pick<Config, 'print'>>): Config {
  const base = presetConfig(type, keep);
  const v = VARIANTS.find((x) => x.type === type && x.id === id);
  if (!v) return base;
  return normalizeConfig({ ...mergeDeep(base, v.patch(base)), variant: v.id }, base);
}

export function presetConfig(id: ChassisType, keep?: Partial<Pick<Config, 'print'>>): Config {
  const base = baseConfig();
  const p = PRESETS.find((x) => x.id === id) ?? PRESETS[0];
  const merged = mergeDeep(base, p.patch(base));
  if (keep?.print) merged.print = { ...merged.print, ...keep.print };
  return normalizeConfig(merged, base);
}

export function defaultConfig(): Config {
  return presetConfig('buggy');
}
