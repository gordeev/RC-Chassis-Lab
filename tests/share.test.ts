import { describe, expect, it } from 'vitest';
import { LINEARS } from '../src/model/catalog';
import type { Config } from '../src/model/config';
import { normalizeConfig } from '../src/model/config';
import { decodeConfig, encodeConfig, fromBase64Url, toBase64Url } from '../src/model/share';

// no default config in the repo yet — built by hand to fill every Config field
function makeBaseConfig(): Config {
  return {
    v: 1,
    name: 'Buggy One',
    variant: '',
    type: 'buggy',
    body: {
      frame: 'plate',
      wheelbase: 250,
      track: 220,
      trackRear: 0,
      clearance: 25,
      length: 300,
      width: 160,
      thickness: 3,
      lightening: 'hex',
      bumpers: true,
      bumperMount: 'rigid',
      bumperWaves: 2,
      bumperWaveT: 1.6,
      compact: false,
    },
    place: { battery: { on: false, x: 0, y: 0 }, deck: { on: false, x: 0, y: 0 } },
    drive: {
      layout: 'rwd',
      axle: 'diff',
      transfer: 'direct',
      motorAt: 'center', motorTurn: 'front',
      module: 0.5,
      pinion: 11,
      spur: 55,
      ring: 40,
      ringPinion: 12,
      axleD: 4,
      bearing: 'MR84',
      bearingCustom: { d: 4, D: 9, B: 4 },
      motorsPerSide: 1,
      mountWall: 0,
      gearWidth: 0,
      bevelModule: 0,
      bevelFace: 0,
      knuckleJoint: 'double',
    },
    steering: { kind: 'servo', maxAngle: 35, ackermann: true, servoMount: 'bridge', linkage: 'rod', servoOrient: 'up', armLen: 0 },
    suspension: {
      kind: 'coil', front: 'beam',
      travel: 30,
      spring: { id: 'spring-12', name: '12 mm soft', wireD: 1.2, od: 12, freeLen: 42, rate: 1.8 },
      leaves: 3,
      leafWidth: 12,
      leafThickness: 2,
    },
    wheels: {
      d: 110,
      w: 40,
      dRear: 0,
      wRear: 0,
      rim: 'spoke5',
      tread: 'knobby',
      rimRatio: 0.65,
      hub: 'hex12',
      bearing: '',
      bearingCustom: { d: 4, D: 9, B: 4 },
    },
    tracks: {
      kind: 'links',
      width: 60,
      pitch: 12,
      sprocketTeeth: 12,
      roadWheels: 5,
      roadWheelD: 40,
      linkThickness: 4,
      pinD: 2,
      beltT: 2,
      tensioner: false,
      spring: { L0: 20, D: 5, d: 0.5, n: 0 },
    },
    augers: { count: 2, d: 60, lead: 90, starts: 3, bladeH: 8 },
    motor: {
      id: 'n20-6v',
      name: 'N20 6V 200rpm',
      kind: 'n20',
      d: 27.5,
      flat: 24,
      len: 32,
      shaftD: 2,
      shaftLen: 4,
      bossD: 0,
      bossH: 0,
      holeSpacing: 0,
      holeSpacing2: 0,
      screw: 2.5,
      gearbox: { len: 16, w: 24, h: 10, outX: 8, ratio: 75, mountHoles: [{ x: -8, z: -3 }, { x: -8, z: 3 }] },
      voltage: '3–6 V',
      rpm: 200,
      mass: 40,
    },
    linear: structuredClone(LINEARS[0]),
    servo: {
      id: 'sg90',
      name: 'SG90',
      bodyL: 22,
      bodyW: 12.4,
      bodyH: 22.6,
      flangeL: 32.6,
      flangeT: 2.2,
      flangeZ: 12.4,
      holeSpacing: 25.4,
      holeD: 2,
      holeSpacingW: 0,
      shaftX: 9.3,
      shaftTopZ: 26,
      splineD: 5.9,
      splineT: 21,
      torque: 1.8,
      speed: 0.1,
      mass: 9,
    },
    battery: {
      id: '18650',
      name: '18650 cell',
      kind: 'cyl',
      d: 18.3,
      len: 65,
      voltage: 3.7,
      capacity: 3000,
      mass: 47,
      chemistry: 'Li-ion',
      series: 2,
      parallel: 2,
    },
    boards: [
      {
        id: '30a-esc',
        name: '30A ESC',
        role: 'esc',
        l: 35,
        w: 25,
        h: 9,
        holes: [{ x: 3, y: 3 }, { x: 32, y: 22 }],
        holeD: 3,
      },
      { id: 'f16a-rx', name: 'F16A RX', role: 'rx', l: 30, w: 18, h: 12, holes: [], holeD: 2 },
    ],
    make: {
      axles: 'print',
      tires: 'buy',
      leafSprings: 'print',
      driveshafts: 'print',
      links: 'print',
      gears: 'print',
      shocks: 'buy',
    },
    print: {
      bedX: 220,
      bedY: 220,
      bedZ: 250,
      tol: 0.2,
      screwHead: 'cap',
      screw: 3,
      material: 'PLA',
      color: '#1d6fb8',
      accent: '#ff8800',
      bearingKit: '',
    },
  };
}

describe('config share codec', () => {
  const base = makeBaseConfig();

  it('round trips through encode/decode', () => {
    const code = encodeConfig(base);
    expect(decodeConfig(code, base)).toEqual(normalizeConfig(base, base));
  });

  it('round trips a customised config over a different base', () => {
    const cfg: Config = { ...base, name: 'Crawler', type: 'crawler', body: { ...base.body, wheelbase: 320 } };
    expect(decodeConfig(encodeConfig(cfg), base)).toEqual(normalizeConfig(cfg, base));
  });

  it('returns null on garbage input', () => {
    expect(decodeConfig('garbage', base)).toBeNull();
    expect(decodeConfig('v1.' + toBase64Url(new Uint8Array([1, 2, 3])), base)).toBeNull();
    expect(decodeConfig('', base)).toBeNull();
    expect(decodeConfig('v1.', base)).toBeNull();
    expect(decodeConfig('#c=notbase64!!', base)).toBeNull();
  });

  it('clamps out-of-range values on decode', () => {
    const cfg: Config = { ...base, body: { ...base.body, wheelbase: 99999 } };
    const decoded = decodeConfig(encodeConfig(cfg), base);
    expect(decoded).not.toBeNull();
    expect(decoded!.body.wheelbase).toBeLessThanOrEqual(600);
    expect(decoded!.body.wheelbase).toBe(600);
  });

  it('accepts the leading #c= prefix', () => {
    const code = encodeConfig(base);
    expect(decodeConfig('#c=' + code, base)).toEqual(decodeConfig(code, base));
  });

  it('encoded string is URL-safe and matches the v1 format', () => {
    expect(encodeConfig(base)).toMatch(/^v1\.[A-Za-z0-9_-]+$/);
  });

  it('base64url round trips random byte arrays', () => {
    for (let n = 0; n <= 1000; n += 37) {
      const bytes = new Uint8Array(n);
      crypto.getRandomValues(bytes);
      const enc = toBase64Url(bytes);
      expect(enc).toMatch(/^[A-Za-z0-9_-]*$/);
      expect(fromBase64Url(enc)).toEqual(bytes);
    }
    // full 0..255 byte range
    const all = new Uint8Array(Array.from({ length: 256 }, (_, i) => i));
    expect(fromBase64Url(toBase64Url(all))).toEqual(all);
  });
});
