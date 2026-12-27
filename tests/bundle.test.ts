import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { box } from '../src/cad/csg';
import type { S3 } from '../src/cad/csg';
import { loadManifold, ManifoldEvaluator } from '../src/cad/evalManifold';
import { translation } from '../src/cad/transform';
import type { Assembly, BomItem, Instance, PartDef } from '../src/assembly/types';
import { LINEARS } from '../src/model/catalog';
import type { Config } from '../src/model/config';
import { bomToCsv, bomToMarkdown, printedQty } from '../src/export/bom';
import { buildBundle, bundleFileName, type BundleMesh } from '../src/export/bundle';
import { FINISH_HEX } from '../src/export/format';
import { meshToStl, parseStlTriangleCount } from '../src/export/stl';

const FOLDER = 'test_buggy';

// no default config in the repo yet — built by hand to fill every Config field
function makeConfig(): Config {
  return {
    v: 1,
    name: 'Test Buggy',
    variant: '',
    type: 'buggy',
    body: { frame: 'plate', wheelbase: 250, track: 220, trackRear: 0, clearance: 25, length: 300, width: 160, thickness: 2, lightening: 'none', bumpers: false, bumperMount: 'rigid', bumperWaves: 2, bumperWaveT: 1.6, compact: false },
    place: { battery: { on: false, x: 0, y: 0 }, deck: { on: false, x: 0, y: 0 } },
    drive: { layout: 'rwd', axle: 'spool', transfer: 'direct', motorAt: 'center', motorTurn: 'front', module: 0.5, pinion: 11, spur: 55, ring: 40, ringPinion: 12, axleD: 4, bearing: '', bearingCustom: { d: 5, D: 10, B: 4 }, motorsPerSide: 1, mountWall: 0, gearWidth: 0, bevelModule: 0, bevelFace: 0, knuckleJoint: 'single' },
    steering: { kind: 'servo', maxAngle: 35, ackermann: true, servoMount: 'bridge', linkage: 'rod', servoOrient: 'up', armLen: 0 },
    suspension: { kind: 'rigid', front: 'beam', travel: 0, spring: { id: 'spring-12', name: '12 mm soft', wireD: 1.2, od: 12, freeLen: 42, rate: 1.8 }, leaves: 3, leafWidth: 12, leafThickness: 2 },
    wheels: { d: 110, w: 40, dRear: 0, wRear: 0, rim: 'spoke5', tread: 'knobby', rimRatio: 0.65, hub: 'hex12', bearing: '', bearingCustom: { d: 4, D: 9, B: 4 } },
    tracks: { kind: 'links', width: 60, pitch: 12, sprocketTeeth: 12, roadWheels: 5, roadWheelD: 40, linkThickness: 4, pinD: 2, beltT: 2, tensioner: false, spring: { L0: 20, D: 5, d: 0.5, n: 0 } },
    augers: { count: 2, d: 60, lead: 90, starts: 3, bladeH: 8 },
    motor: { id: 'n20-6v', name: 'N20 6V 200rpm', kind: 'n20', d: 27.5, flat: 24, len: 32, shaftD: 2, shaftLen: 4, bossD: 0, bossH: 0, holeSpacing: 0, holeSpacing2: 0, screw: 2.5, gearbox: { len: 16, w: 24, h: 10, outX: 8, ratio: 75 }, voltage: '3–6 V', rpm: 200, mass: 40 },
    linear: structuredClone(LINEARS[0]),
    servo: { id: 'sg90', name: 'SG90', bodyL: 22, bodyW: 12.4, bodyH: 22.6, flangeL: 32.6, flangeT: 2.2, flangeZ: 12.4, holeSpacing: 25.4, holeD: 2, holeSpacingW: 0, shaftX: 9.3, shaftTopZ: 26, splineD: 5.9, splineT: 21, torque: 1.8, speed: 0.1, mass: 9 },
    battery: { id: '18650', name: '18650 cell', kind: 'cyl', d: 18.3, len: 65, voltage: 3.7, capacity: 3000, mass: 47, chemistry: 'Li-ion', series: 2, parallel: 2 },
    boards: [{ id: '30a-esc', name: '30A ESC', role: 'esc', l: 35, w: 25, h: 9, holes: [{ x: 3, y: 3 }], holeD: 3 }],
    make: { axles: 'print', tires: 'buy', leafSprings: 'print', driveshafts: 'print', links: 'print', gears: 'print', shocks: 'buy' },
    print: { bedX: 220, bedY: 220, bedZ: 250, tol: 0.2, screw: 3, screwHead: 'cap', material: 'PLA', color: '#1d6fb8', accent: '#ff8800', bearingKit: '' },
  };
}

function part(id: string, node: S3, over: Partial<PartDef> = {}): PartDef {
  return { id, name: id, role: 'print', group: 'chassis', node, finish: 'plastic', ...over };
}

/** 2 printed parts (the hub twice) + 1 bought part; the BOM has a comma and a quote. */
function makeAssembly(bom: BomItem[]): Assembly {
  const plate = part('plate', box(40, 20, 2), { name: 'Plate', finish: 'dark', material: 'PLA', note: 'печать плашмя' });
  const hub = part('hub', box(8, 8, 10), { name: 'Wheel hub', group: 'wheels', finish: 'alu', material: 'PETG' });
  const motor = part('motor', box(28, 24, 32), { name: 'N20 motor', role: 'buy', group: 'drive', finish: 'motor', spec: 'N20, 200 rpm' });
  const instances: Instance[] = [
    { part: 'plate', m: translation(0, 0, 25) },
    { part: 'hub', m: translation(0, 100, 5) },
    { part: 'hub', m: translation(0, -100, 5) },
    { part: 'motor', m: translation(20, 0, 27) },
  ];
  return {
    parts: [plate, hub, motor],
    instances,
    allow: [],
    steer: [],
    linkage: [],
    rolling: [],
    bom,
    warnings: [
      { level: 'warn', msg: 'Аккумулятор выступает за колёса' },
      { level: 'info', msg: 'Сервопривод не найден в каталоге' },
    ],
    dims: [{ label: 'wheelbase', a: [0, 0, 0], b: [250, 0, 0], value: 250 }],
    stats: { overall: [300, 220, 120], gearRatio: 5, topSpeedKmh: 12.5, turnRadius: 450, trackLinks: 84 },
  };
}

const BOM: BomItem[] = [
  { category: 'printed', name: 'Плита, 2 мм', spec: 'PLA 40×20', qty: 1 },
  { category: 'hardware', name: 'Винт М3 "папа"', spec: 'M3x10, DIN 912', qty: 8, unit: 'pcs', note: 'с шайбой' },
];

/** Real meshes: plate 40×20×2 = 1600 mm³, hub 8×8×10 = 640 mm³. */
async function makeMeshes(): Promise<Map<string, BundleMesh>> {
  const ev = new ManifoldEvaluator(await loadManifold());
  return new Map<string, BundleMesh>([
    ['plate', ev.toMesh(box(40, 20, 2))],
    ['hub', ev.toMesh(box(8, 8, 10))],
    ['motor', ev.toMesh(box(28, 24, 32))],
  ]);
}

async function bundle(asm: Assembly, cfg: Config = makeConfig()): Promise<Record<string, Uint8Array>> {
  return unzipSync(buildBundle({ cfg, asm, meshes: await makeMeshes() }));
}

const text = (bytes: Uint8Array): string => strFromU8(bytes);
const count = (haystack: string, needle: string): number => haystack.split(needle).length - 1;

describe('BOM writer', () => {
  it('writes a header, CRLF rows, an Excel BOM and RFC 4180 quoting', () => {
    expect(bomToCsv(BOM)).toBe(
      '\uFEFF' +
        'category,name,spec,qty,unit,note\r\n' +
        'printed,"Плита, 2 мм",PLA 40×20,1,pcs,\r\n' +
        'hardware,"Винт М3 ""папа""","M3x10, DIN 912",8,pcs,с шайбой\r\n',
    );
  });

  it('quotes a field holding a line break', () => {
    const csv = bomToCsv([{ category: 'material', name: 'PETG', spec: '1.75 mm', qty: 120, unit: 'g', note: 'dry\nbefore use' }]);
    expect(csv).toContain('"dry\nbefore use"');
  });

  it('groups the Markdown by category, one table per category', () => {
    const md = bomToMarkdown(BOM);
    expect(md).toContain('### Печатные детали');
    expect(md).toContain('### Крепёж');
    expect(md).not.toContain('### Электроника');
    expect(count(md, '| --- | --- | --- | --- | --- |')).toBe(2);
    expect(md).toContain('| Винт М3 "папа" | M3x10, DIN 912 | 8 | pcs | с шайбой |');
    expect(bomToMarkdown([])).toBe('_Позиции не заданы_');
  });

  it('counts printed instances, 1 when a part is not placed', () => {
    const asm = makeAssembly(BOM);
    expect([...printedQty(asm).entries()].sort()).toEqual([
      ['hub', 2],
      ['plate', 1],
    ]); // the bought motor is never printed
    asm.instances = [];
    expect(printedQty(asm).get('plate')).toBe(1);
  });
});

describe('export bundle', () => {
  it('names the zip after the model', () => {
    expect(bundleFileName(makeConfig())).toBe(`${FOLDER}.zip`);
    expect(bundleFileName({ ...makeConfig(), name: '2 Fast!!' })).toBe('p_2_fast.zip');
  });

  it('packs STLs, a 3MF plate, BOM, README, config and both macro sources', async () => {
    const meshes = await makeMeshes();
    const files = await bundle(makeAssembly(BOM));

    expect(Object.keys(files).sort()).toEqual(
      [
        `${FOLDER}/README.md`,
        `${FOLDER}/bom.csv`,
        `${FOLDER}/config.json`,
        `${FOLDER}/freecad/${FOLDER}.FCMacro`,
        `${FOLDER}/openscad/${FOLDER}.scad`,
        `${FOLDER}/stl/hub_x2.stl`,
        `${FOLDER}/stl/plate_x1.stl`,
        `${FOLDER}/${FOLDER}.3mf`,
      ].sort(),
    );

    // the two-instance part ships as <id>_x2.stl, the bought part ships no STL
    const hub = files[`${FOLDER}/stl/hub_x2.stl`];
    expect(hub).toEqual(meshToStl(meshes.get('hub')!, 'Wheel hub'));
    expect(parseStlTriangleCount(hub)).toBe(meshes.get('hub')!.indices.length / 3);
    expect(Object.keys(files).some((n) => n.includes('motor'))).toBe(false);
    expect(text(files[`${FOLDER}/stl/plate_x1.stl`]).replace(/\0.*$/, '')).toBe('RC Chassis Lab Plate');
  });

  it('ships the CSV with its Excel BOM', async () => {
    const csv = (await bundle(makeAssembly(BOM)))[`${FOLDER}/bom.csv`];
    expect([...csv.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // strFromU8 drops the BOM, bytes do not
    expect('\uFEFF' + text(csv)).toBe(bomToCsv(BOM));
  });

  it('lays the printed parts out on one 3MF plate with copies per instance', async () => {
    // the 3MF entry is itself an OPC zip: open it and read the model part
    const pkg = unzipSync((await bundle(makeAssembly(BOM)))[`${FOLDER}/${FOLDER}.3mf`]);
    expect(Object.keys(pkg).sort()).toEqual(['3D/3dmodel.model', '[Content_Types].xml', '_rels/.rels']);
    const model = text(pkg['3D/3dmodel.model']);
    expect(model).toContain('<object id="1" type="model" name="Plate"');
    expect(model).toContain('name="Wheel hub"');
    expect(model).not.toContain('N20 motor');
    expect(count(model, '<item ')).toBe(3); // 1 plate + 2 hubs
    // colours come from FINISH_HEX: plate is dark, the hub is alu
    expect(model).toContain(`displaycolor="${FINISH_HEX.dark.toUpperCase()}"`);
    expect(model).toContain(`displaycolor="${FINISH_HEX.alu.toUpperCase()}"`);
    expect(model).toContain('<object id="2" type="model" name="Wheel hub" pid="1" pindex="1">');
  });

  it('documents the print plan, BOM, warnings and stats in the README', async () => {
    const md = text((await bundle(makeAssembly(BOM)))[`${FOLDER}/README.md`]);
    expect(md).toContain('# Test Buggy');
    expect(md).toContain('## Печать');
    expect(md).toContain('| Plate | 1 | PLA | 1.6 | печать плашмя |');
    expect(md).toContain('| Wheel hub | 2 | PETG | 0.6 |  |');
    expect(md).toContain('### Крепёж');
    expect(md).toContain('- **warn**: Аккумулятор выступает за колёса');
    expect(md).toContain('- **info**: Сервопривод не найден в каталоге');
    expect(md).toContain('- Габариты (L × W × H): 300 × 220 × 120 мм');
    expect(md).toContain('- Передаточное число: 5');
    expect(md).toContain('- Макс. скорость: 12.5 км/ч');
    expect(md).toContain('- Радиус разворота: 450 мм');
    expect(md).toContain('- Звеньев гусеницы: 84 (по 42 на борт)');
    expect(md).toContain('Сгенерировано RC Chassis Lab');
  });

  it('snapshots the config and both CAD sources', async () => {
    const cfg = makeConfig();
    const files = await bundle(makeAssembly(BOM), cfg);
    expect(JSON.parse(text(files[`${FOLDER}/config.json`]))).toEqual(cfg);
    expect(text(files[`${FOLDER}/freecad/${FOLDER}.FCMacro`])).toMatch(/^# Test Buggy/m);
    expect(text(files[`${FOLDER}/freecad/${FOLDER}.FCMacro`])).toContain('def make_hub():');
    expect(text(files[`${FOLDER}/openscad/${FOLDER}.scad`])).toContain('// Test Buggy');
    expect(text(files[`${FOLDER}/openscad/${FOLDER}.scad`])).toContain('module hub()');
  });

  it('tolerates a printed part without an evaluated mesh', async () => {
    const asm = makeAssembly(BOM);
    asm.parts.push(part('link', box(10, 4, 2), { name: 'Track link', group: 'drive' }));
    const files = await bundle(asm);
    expect(Object.keys(files).filter((n) => n.startsWith(`${FOLDER}/stl/`)).sort()).toEqual([
      `${FOLDER}/stl/hub_x2.stl`,
      `${FOLDER}/stl/plate_x1.stl`,
    ]);
    expect(text(files[`${FOLDER}/README.md`])).toContain('| Track link | 1 | PLA | — |  |');
  });
});
