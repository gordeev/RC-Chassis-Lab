import { cloneSpec, getBattery, getBoard, getLinear, getMotor, getServo, getSpring } from './catalog';
import type { BoardSpec } from './catalog/types';
import type { ChassisType, Config, ConfigPatch } from './config';
import { DEFAULT_BEARING_CUSTOM, mergeDeep, normalizeConfig } from './config';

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
    type: 'buggy',
    body: { frame: 'plate', wheelbase: 200, track: 160, trackRear: 0, clearance: 18, length: 250, width: 96, thickness: 4, lightening: 'hex', bumpers: true, compact: false },
    drive: { layout: 'rwd', axle: 'spool', transfer: 'direct', module: 1, pinion: 10, spur: 48, ring: 30, ringPinion: 10, axleD: 5, motorsPerSide: 1, mountWall: 0, gearWidth: 0, bevelModule: 0, bevelFace: 0 },
    steering: { kind: 'servo', maxAngle: 30, ackermann: true, servoMount: 'bridge' },
    suspension: { kind: 'rigid', travel: 10, spring: must(getSpring('std-35-med'), 'spring'), leaves: 3, leafWidth: 10, leafThickness: 1.6 },
    wheels: { d: 80, w: 34, dRear: 0, wRear: 0, rim: 'spoke5', tread: 'knobby', rimRatio: 0.62, hub: 'hex12', bearing: '', bearingCustom: { ...DEFAULT_BEARING_CUSTOM } },
    tracks: { width: 36, pitch: 12, sprocketTeeth: 11, roadWheels: 4, roadWheelD: 30, linkThickness: 4, pinD: 1.75 },
    motor: must(getMotor('370'), 'motor'),
    servo: must(getServo('mg996r'), 'servo'),
    linear: must(getLinear('ls5-12'), 'linear'),
    battery: { ...must(getBattery('lipo-2s-1000'), 'battery'), series: 2, parallel: 1 },
    boards: boards('esc-brushed-30a', 'rx-4ch'),
    make: { axles: 'buy', tires: 'print', leafSprings: 'print', driveshafts: 'print', links: 'print', gears: 'print', shocks: 'buy' },
    print: { bedX: 220, bedY: 220, bedZ: 256, tol: 0.2, screw: 3, material: 'PETG', color: '#f2a33a', accent: '#dfe3e6', bearingKit: '' },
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
];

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
