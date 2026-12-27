/**
 * Declarative UI schema: which Config fields the panel shows, with labels,
 * units, ranges and visibility rules. The UI renders this; nothing here
 * touches the DOM.
 */
import { BATTERIES, BOARDS, LINEARS, MOTORS, SERVOS, SPRINGS } from './catalog';
import { VARIANTS } from './presets';
import { BEARINGS, bearingBore, bearingForShaft, bearingLabel, wheelBearingFor } from './catalog/hardware';
import { augerLength, axleBearing, axleMotors, hasWheels, sideShaftMotor, tankSideShaft, wishboned, type Config } from './config';

type Show = (c: Config) => boolean;

/** The axles run in bearings: not on a tank or skid driven straight by TT / N20 gearmotors. */
const axleBearings: Show = (c) => !((c.type === 'tank' || c.type === 'skid') && (c.motor.kind === 'tt' || c.motor.kind === 'n20') && !!c.motor.gearbox);
export interface Opt { value: string | number; label: string }

export type Field =
  | { kind: 'number'; path: string; label: string; unit?: string; min: number; max: number; step: number; hint?: string; show?: Show }
  | { kind: 'select'; path: string; label: string; options: Opt[]; hint?: string; show?: Show }
  | { kind: 'segmented'; path: string; label: string; options: Opt[]; hint?: string; show?: Show }
  | { kind: 'toggle'; path: string; label: string; hint?: string; show?: Show }
  | { kind: 'color'; path: string; label: string; show?: Show }
  | { kind: 'catalog'; path: string; label: string; items: { id: string; name: string }[]; describe: (c: Config) => string; show?: Show }
  | { kind: 'boards'; path: string; label: string; show?: Show }
  /** quarter-turn buttons for the battery pack (src/model/orient.ts) */
  | { kind: 'turn'; path: 'battery'; label: string; hint?: string; show?: Show }
  | { kind: 'info'; text: (c: Config) => string; show?: Show };

export interface Section {
  id: string;
  title: string;
  icon: string;
  fields: Field[];
  /** custom-spec sub fields, collapsed under "Размеры вручную" */
  advanced?: Field[];
  show?: Show;
}

const wheeled: Show = hasWheels;
const augers: Show = (c) => c.type === 'screw';
const hasBumpers: Show = (c) => c.body.bumpers && !augers(c);
const bumperSprings: Show = (c) => hasBumpers(c) && c.body.bumperMount === 'spring';
/** a pinion on the motor's shaft: not with a gearmotor in the screw vehicle's drum */
const gearStage: Show = (c) => (c.motor.kind !== 'tt' || sideShaftMotor(c)) && !(augers(c) && !!c.motor.gearbox);
const solidAxle: Show = (c) => c.type === 'truck' || c.type === 'crawler';
/** a solid axle turned by a driveshaft from the frame: housing with a bevel pair, no motor of its own */
const shaftDriven: Show = (c) => solidAxle(c) && !axleMotors(c);
/** springs on the front wishbones or on the solid axles */
const sprung: Show = (c) => wishboned(c) || (solidAxle(c) && c.suspension.kind === 'coil');
const servoSteer: Show = (c) => c.steering.kind === 'servo';
const linearSteer: Show = (c) => c.steering.kind === 'linear';
const MAKE: Opt[] = [{ value: 'print', label: 'Печать' }, { value: 'buy', label: 'Покупка' }];

/** The place of the battery or the boards set by hand (`Config.place`), also dragged in the 3D view. */
const handPlace = (id: 'battery' | 'deck', of: string, show: Show): Field[] => [
  { kind: 'toggle', path: `place.${id}.on`, label: `Место ${of} вручную`, hint: 'Выключено — подбирается само. Проще всего перетащить мышью: кнопка «Двигать» над моделью', show },
  { kind: 'number', path: `place.${id}.x`, label: 'Вперёд от середины', unit: 'мм', min: -400, max: 400, step: 1, hint: 'Середина — между осями; минус — назад. Встанет в ближайшее свободное место', show: (c) => show(c) && c.place[id].on },
  { kind: 'number', path: `place.${id}.y`, label: 'Влево от середины', unit: 'мм', min: -200, max: 200, step: 1, hint: 'Минус — вправо', show: (c) => show(c) && c.place[id].on },
];

/** Bores the hub-bearing selectors are grouped by, ascending (1 … 6). */
const BORES = [...new Set(BEARINGS.map((b) => b.d))].sort((a, b) => a - b);

export const SECTIONS: Section[] = [
  {
    id: 'dims',
    title: 'Габариты',
    icon: 'ruler',
    fields: [
      // first row: another preset of the same chassis type (picking one applies it; see variantConfig)
      ...(['buggy', 'truck', 'crawler', 'tank', 'skid', 'screw'] as const).map((t) => ({
        kind: 'select' as const,
        path: 'variant',
        label: 'Пресет',
        options: [{ value: '', label: t === 'screw' ? 'Шнекоход' : 'Стандарт' }, ...VARIANTS.filter((v) => v.type === t).map((v) => ({ value: v.id, label: v.title }))],
        hint: 'Готовая сборка этого типа: выберите и меняйте параметры дальше. Печать и стол сохраняются',
        show: (c: Config) => c.type === t,
      })),
      { kind: 'number', path: 'body.wheelbase', label: 'Колёсная база', unit: 'мм', min: 60, max: 600, step: 1, hint: 'Между осями (танк: звезда–ленивец)', show: (c) => !augers(c) },
      { kind: 'number', path: 'body.track', label: 'Колея', unit: 'мм', min: 50, max: 500, step: 1, hint: 'Между центрами колёс, гусениц или шнеков' },
      { kind: 'toggle', path: 'body.compact', label: 'Суперкомпакт', hint: 'Площадка электроники над аккумулятором и мотором с шестернями: шасси можно сделать короче', show: (c) => c.type === 'buggy' },
      { kind: 'number', path: 'body.trackRear', label: 'Колея сзади', unit: 'мм', min: 0, max: 500, step: 1, hint: '0 — как спереди', show: (c) => c.type !== 'skid' && hasWheels(c) },
      { kind: 'number', path: 'body.clearance', label: 'Клиренс', unit: 'мм', min: 3, max: 150, step: 1, hint: 'От земли до днища шасси/рамы' },
      { kind: 'number', path: 'body.length', label: 'Длина шасси', unit: 'мм', min: 60, max: 800, step: 1 },
      { kind: 'number', path: 'body.width', label: 'Ширина шасси', unit: 'мм', min: 30, max: 400, step: 1, hint: 'Плита или рама по наружным лонжеронам' },
      { kind: 'number', path: 'body.thickness', label: 'Толщина плиты', unit: 'мм', min: 2, max: 10, step: 0.5 },
      { kind: 'segmented', path: 'body.lightening', label: 'Облегчение', options: [{ value: 'none', label: 'Нет' }, { value: 'hex', label: 'Соты' }, { value: 'circles', label: 'Круги' }, { value: 'slots', label: 'Пазы' }] },
      { kind: 'toggle', path: 'body.bumpers', label: 'Бамперы', show: (c) => !augers(c) },
      { kind: 'segmented', path: 'body.bumperMount', label: 'Крепление бамперов', options: [{ value: 'rigid', label: 'Жёсткое' }, { value: 'spring', label: 'Пружины' }], hint: 'Пружины — печатные волны между шасси и бампером: гасят удар. Это отдельные детали: сломалась или нужна мягче — меняется одна пружина, бампер остаётся', show: hasBumpers },
      { kind: 'number', path: 'body.bumperWaves', label: 'Волн в пружине', min: 1, max: 3, step: 1, hint: 'Больше волн — мягче и длиннее ход, но бампер дальше от шасси', show: bumperSprings },
      { kind: 'number', path: 'body.bumperWaveT', label: 'Толщина волны', unit: 'мм', min: 1.2, max: 3, step: 0.2, hint: 'Толще — жёстче, примерно в кубе: 2 мм жёстче 1,6 почти вдвое', show: bumperSprings },
    ],
  },
  {
    id: 'wheels',
    title: 'Колёса',
    icon: 'wheel',
    show: wheeled,
    fields: [
      { kind: 'number', path: 'wheels.d', label: 'Диаметр', unit: 'мм', min: 30, max: 250, step: 1 },
      { kind: 'number', path: 'wheels.w', label: 'Ширина', unit: 'мм', min: 8, max: 120, step: 1 },
      { kind: 'number', path: 'wheels.dRear', label: 'Диаметр сзади', unit: 'мм', min: 0, max: 250, step: 1, hint: '0 — как спереди', show: (c) => c.type === 'buggy' },
      { kind: 'number', path: 'wheels.wRear', label: 'Ширина сзади', unit: 'мм', min: 0, max: 120, step: 1, hint: '0 — как спереди', show: (c) => c.type !== 'skid' && hasWheels(c) },
      { kind: 'segmented', path: 'wheels.rim', label: 'Диск', options: [{ value: 'spoke5', label: '5 спиц' }, { value: 'dish', label: 'Колпак' }, { value: 'beadlock', label: 'Бедлок' }, { value: 'mesh', label: 'Сетка' }] },
      { kind: 'segmented', path: 'wheels.tread', label: 'Протектор', options: [{ value: 'knobby', label: 'Шипы' }, { value: 'crawler', label: 'Краулер' }, { value: 'chevron', label: 'Ёлка' }, { value: 'slick', label: 'Слик' }] },
      { kind: 'number', path: 'wheels.rimRatio', label: 'Диск / шина', min: 0.4, max: 0.9, step: 0.01, hint: 'Отношение диаметра диска к диаметру шины' },
      { kind: 'segmented', path: 'wheels.hub', label: 'Ступица', options: [{ value: 'hex12', label: 'Шестигр. 12' }, { value: 'hex7', label: 'Шестигр. 7' }, { value: 'bearing', label: 'Подшипники' }] },
      // one selector per bearing bore in the catalogue: the options (and the auto choice) depend on it
      ...BORES.map((D) => ({
        kind: 'select' as const,
        path: 'wheels.bearing',
        label: 'Подшипник ступицы',
        options: [
          { value: '', label: `Авто (${bearingLabel(bearingForShaft(D))})` },
          ...BEARINGS.filter((b) => b.d === D).map((b) => ({ value: b.id, label: bearingLabel(b) })),
          { value: 'custom', label: 'Свой размер…' },
        ],
        show: (c: Config) => hasWheels(c) && c.wheels.hub === 'bearing' && bearingBore(c.drive.axleD) === D,
      })),
      // the typed size behind the "Свой размер…" option
      ...([
        { path: 'wheels.bearingCustom.d', label: 'Внутр. Ø', min: 1, max: 20 },
        { path: 'wheels.bearingCustom.D', label: 'Наружн. Ø', min: 3, max: 60 },
        { path: 'wheels.bearingCustom.B', label: 'Ширина', min: 1, max: 20 },
      ] as const).map((f) => ({
        kind: 'number' as const,
        path: f.path,
        label: f.label,
        unit: 'мм' as const,
        min: f.min,
        max: f.max,
        step: 0.1,
        show: (c: Config) => c.wheels.hub === 'bearing' && c.wheels.bearing === 'custom',
      })),
      {
        kind: 'info',
        text: (c) => {
          const b = wheelBearingFor(c.wheels.bearing, c.drive.axleD, c.wheels.bearingCustom, c.print.bearingKit);
          const name = b.id === 'custom' ? `свой ${b.d}×${b.D}×${b.B}` : bearingLabel(b);
          const smallBore = b.d < c.drive.axleD ? ' — внутренний Ø меньше оси!' : '';
          return `Ступица на 2 подшипниках ${name} (внутр. Ø${b.d}, наружн. Ø${b.D}, ширина ${b.B} мм) на колесо; посадка в диск с натягом, снаружи — шайба и стопорное кольцо.${smallBore}`;
        },
        show: (c) => c.wheels.hub === 'bearing',
      },
    ],
  },
  {
    id: 'tracks',
    title: 'Гусеницы',
    icon: 'track',
    show: (c) => c.type === 'tank',
    fields: [
      { kind: 'segmented', path: 'tracks.kind', label: 'Гусеница', hint: 'Траки — звенья на пальцах. Ремень — цельная лента из TPU с зубьями под звезду: печатается стоя на ребре сразу в форме гусеницы; длиннее стола — частями на шарнирах', options: [{ value: 'links', label: 'Траки' }, { value: 'belt', label: 'Ремень TPU' }] },
      { kind: 'number', path: 'tracks.width', label: 'Ширина гусеницы', unit: 'мм', min: 10, max: 120, step: 1 },
      { kind: 'number', path: 'tracks.pitch', label: 'Шаг', unit: 'мм', min: 6, max: 30, step: 0.5, hint: 'Шаг зубьев звезды: у траков — длина звена, у ремня — шаг его зубьев' },
      { kind: 'number', path: 'tracks.sprocketTeeth', label: 'Зубья звезды', min: 7, max: 24, step: 1 },
      { kind: 'number', path: 'tracks.roadWheels', label: 'Катков на борт', min: 2, max: 8, step: 1 },
      { kind: 'number', path: 'tracks.roadWheelD', label: 'Диаметр катка', unit: 'мм', min: 10, max: 100, step: 1 },
      { kind: 'number', path: 'tracks.linkThickness', label: 'Толщина трака', unit: 'мм', min: 2, max: 8, step: 0.5, show: (c) => c.tracks.kind !== 'belt' },
      { kind: 'number', path: 'tracks.beltT', label: 'Толщина ремня', unit: 'мм', min: 1.2, max: 4, step: 0.1, hint: 'Лента без зубьев и грунтозацепов: тоньше — гибче, толще — прочнее', show: (c) => c.tracks.kind === 'belt' },
      { kind: 'number', path: 'tracks.pinD', label: 'Палец', unit: 'мм', min: 1, max: 4, step: 0.05, hint: '1.75 — кусок филамента. У траков — палец звеньев, у ремня — ось шарниров между частями, если он длиннее стола' },
      { kind: 'toggle', path: 'tracks.tensioner', label: 'Натяжитель ленивца', hint: 'Ось ленивца — в ползуне, он ходит в пазу борта; пружина сжатия толкает его вперёд и держит гусеницу натянутой, когда она вытягивается. Регулировочный винт M3 спереди: им ленивец оттягивают назад, чтобы надеть гусеницу. Выключено — ось ленивца неподвижна', show: (c) => c.type === 'tank' },
      { kind: 'number', path: 'tracks.spring.L0', label: 'Пружина: длина', unit: 'мм', min: 6, max: 60, step: 0.5, hint: 'Длина пружины в свободном состоянии', show: (c) => c.type === 'tank' && c.tracks.tensioner },
      { kind: 'number', path: 'tracks.spring.D', label: 'Пружина: наружный Ø', unit: 'мм', min: 3, max: 12, step: 0.1, hint: 'Надевается на винт M3: внутренний Ø (наружный минус две проволоки) не меньше 3,4 мм', show: (c) => c.type === 'tank' && c.tracks.tensioner },
      { kind: 'number', path: 'tracks.spring.d', label: 'Пружина: проволока', unit: 'мм', min: 0.2, max: 1.5, step: 0.05, hint: 'Толще проволока — жёстче пружина (жёсткость растёт как d⁴)', show: (c) => c.type === 'tank' && c.tracks.tensioner },
      { kind: 'number', path: 'tracks.spring.n', label: 'Пружина: витков', min: 0, max: 40, step: 0.5, hint: 'Рабочих витков; 0 — оценить по шагу навивки', show: (c) => c.type === 'tank' && c.tracks.tensioner },
    ],
  },
  {
    id: 'augers',
    title: 'Шнеки',
    icon: 'auger',
    show: augers,
    fields: [
      { kind: 'segmented', path: 'augers.count', label: 'Сколько шнеков', options: [{ value: 2, label: '2' }, { value: 4, label: '4' }], hint: 'Четыре коротких, по два на борт, у каждого свой мотор: навивка крест-накрест, машина разворачивается на месте и на твёрдом полу. Два длинных проще и дешевле, но поворачивают только на рыхлом' },
      { kind: 'number', path: 'augers.d', label: 'Диаметр барабана', unit: 'мм', min: 24, max: 160, step: 1, hint: 'Без лопастей. Чем толще барабан, тем меньше тонет в снегу и грязи' },
      { kind: 'number', path: 'augers.bladeH', label: 'Высота лопасти', unit: 'мм', min: 2, max: 40, step: 0.5, hint: 'Выше — цепче в рыхлом, но больше нужен момент' },
      { kind: 'number', path: 'augers.lead', label: 'Шаг спирали', unit: 'мм', min: 20, max: 300, step: 1, hint: 'Сколько машина проходит за оборот шнека без пробуксовки. Меньше шаг — больше тяга, ниже скорость' },
      { kind: 'number', path: 'augers.starts', label: 'Лопастей на шнек', min: 1, max: 4, step: 1 },
      { kind: 'info', text: (c) => `Длина шнека ${Math.round(augerLength(c.body.length, c.augers.count))} мм — от длины шасси; печатается стоя. Левый и правый — зеркальные${c.augers.count === 4 ? ', спереди стоят крест-накрест. Машина разворачивается на месте и на снегу, и на твёрдом полу; по твёрдому едет и боком, если у каждого мотора свой канал (два двухканальных драйвера).' : '. На снегу, песке и ковре машина разворачивается на месте; на твёрдом полу два шнека катят её боком, а не поворачивают.'}` },
    ],
  },
  {
    id: 'drive',
    title: 'Трансмиссия',
    icon: 'gear',
    fields: [
      { kind: 'segmented', path: 'drive.motorAt', label: 'Моторы', show: (c) => c.type === 'crawler', options: [{ value: 'center', label: 'Один на раме' }, { value: 'axle', label: 'На каждом мосту' }], hint: 'Один на раме — раздатка и карданы, для базы от 200 мм. На каждом мосту — маленький мотор-редуктор (N20) лежит прямо на мосту, карданов между рамой и мостами нет: для машинок 1:24' },
      { kind: 'segmented', path: 'drive.layout', label: 'Привод', show: shaftDriven, options: [{ value: 'rwd', label: 'Задний' }, { value: 'fwd', label: 'Передний' }, { value: 'awd', label: '4×4' }] },
      { kind: 'segmented', path: 'drive.axle', label: 'Мост', show: shaftDriven, options: [{ value: 'spool', label: 'Блокировка' }, { value: 'diff', label: 'Дифференциал' }] },
      {
        kind: 'segmented',
        path: 'drive.knuckleJoint',
        label: 'Шарнир в кулаке',
        options: [{ value: 'single', label: 'Кардан' }, { value: 'double', label: 'Сдвоенный' }],
        hint: 'Одна крестовина на упоре руля крутит колесо рывками (дважды за оборот). Сдвоенный кардан — две крестовины по бокам шкворня, почти ШРУС; кулак и C-хаб крупнее',
        show: (c) => shaftDriven(c) && (c.drive.layout === 'awd' || c.drive.layout === 'fwd') && c.make.driveshafts === 'print',
      },
      { kind: 'info', text: (c) => axleMotors(c) ? 'На каждом мосту свой мотор-редуктор, пара шестерён крутит ось моста. Серво руля лежит на переднем мосту.' : c.drive.transfer === 'shaft' ? 'Мотор в раздатке на раме, момент на мосты через карданы.' : c.type === 'buggy' ? 'Прямой привод: шестерня мотора на ведомой шестерне сплошной оси.' : augers(c) ? (c.motor.gearbox ? 'Мотор-редуктор крутит шнек прямо своим валом.' : 'Пиньон мотора крутит венец на торце шнека.') : 'Независимые моторы бортов, поворот разностью скоростей.' },
      { kind: 'number', path: 'drive.motorsPerSide', label: 'Моторов на борт', min: 1, max: 2, step: 1, show: (c) => c.type === 'skid' },
      { kind: 'number', path: 'drive.mountWall', label: 'Стенка моторамы', unit: 'мм', min: 0, max: 8, step: 0.2, hint: '0 — авто (по подшипнику в стенке). Для микро-машинок 2–3 мм', show: (c) => (c.type === 'skid' || c.type === 'buggy' || c.type === 'tank') && c.motor.kind !== 'tt' },
      { kind: 'number', path: 'drive.module', label: 'Модуль шестерён', unit: 'm', min: 0.3, max: 2, step: 0.1, show: gearStage },
      { kind: 'number', path: 'drive.pinion', label: 'Пиньон', unit: 'зуб', min: 8, max: 40, step: 1, show: gearStage },
      { kind: 'number', path: 'drive.spur', label: 'Ведомая', unit: 'зуб', min: 15, max: 120, step: 1, show: gearStage },
      { kind: 'number', path: 'drive.ring', label: 'Коронная', unit: 'зуб', min: 15, max: 60, step: 1, show: shaftDriven },
      { kind: 'number', path: 'drive.ringPinion', label: 'Ведущая моста', unit: 'зуб', min: 6, max: 20, step: 1, show: shaftDriven },
      { kind: 'number', path: 'drive.gearWidth', label: 'Ширина шестерён', unit: 'мм', min: 0, max: 20, step: 0.5, hint: 'Ширина зуба ваших покупных шестерён; 0 — авто', show: (c) => c.make.gears === 'buy' && (c.motor.kind !== 'tt' || sideShaftMotor(c)) },
      { kind: 'number', path: 'drive.bevelModule', label: 'Модуль конической пары', min: 0, max: 3, step: 0.05, hint: '0 — как у редуктора', show: (c) => c.make.gears === 'buy' && shaftDriven(c) },
      { kind: 'number', path: 'drive.bevelFace', label: 'Ширина зуба конической', unit: 'мм', min: 0, max: 20, step: 0.5, hint: '0 — авто', show: (c) => c.make.gears === 'buy' && shaftDriven(c) },
      { kind: 'number', path: 'drive.axleD', label: 'Диаметр осей', unit: 'мм', min: 1.5, max: 8, step: 0.1, hint: 'Стальной пруток или спица; подшипники и стопорные кольца подбираются под него', show: (c) => !augers(c) },
      { kind: 'segmented', path: 'drive.axleD', label: 'Винт-ось шнека', options: [{ value: 3, label: 'M3' }, { value: 4, label: 'M4' }], hint: 'Шнек крутится на подшипнике на этом винте', show: augers },
      // the bearings the axles run in: one selector per bore, as for the wheel hubs
      ...BORES.map((D) => ({
        kind: 'select' as const,
        path: 'drive.bearing',
        label: 'Подшипники осей',
        options: [
          { value: '', label: `Авто (${bearingLabel(bearingForShaft(D))})` },
          ...BEARINGS.filter((b) => b.d === D).map((b) => ({ value: b.id, label: bearingLabel(b) })),
          { value: 'custom', label: 'Свой размер…' },
        ],
        hint: 'Подшипники, в которых вращаются оси: опоры оси и моторама у багги, мосты и редуктор у трака и краулера',
        show: (c: Config) => axleBearings(c) && bearingBore(c.drive.axleD) === D,
      })),
      ...([
        { path: 'drive.bearingCustom.d', label: 'Внутр. Ø', min: 1, max: 20 },
        { path: 'drive.bearingCustom.D', label: 'Наружн. Ø', min: 3, max: 60 },
        { path: 'drive.bearingCustom.B', label: 'Ширина', min: 1, max: 20 },
      ] as const).map((f) => ({
        kind: 'number' as const,
        path: f.path,
        label: f.label,
        unit: 'мм' as const,
        min: f.min,
        max: f.max,
        step: 0.1,
        show: (c: Config) => axleBearings(c) && c.drive.bearing === 'custom',
      })),
      {
        kind: 'info',
        text: (c) => {
          const b = axleBearing(c);
          const name = b.id === 'custom' ? `свой ${b.d}×${b.D}×${b.B}` : bearingLabel(b);
          const where = axleMotors(c) ? 'в мостах' : solidAxle(c) ? 'в мостах и редукторе' : c.type === 'buggy' ? 'в опорах задней оси и мотораме' : augers(c) ? 'в торцах шнеков' : 'в моторамах';
          const smallBore = b.d < c.drive.axleD ? ' — внутренний Ø меньше оси!' : '';
          return `Оси вращаются в подшипниках ${name} (внутр. Ø${b.d}, наружн. Ø${b.D}, ширина ${b.B} мм) ${where}.${smallBore}`;
        },
        show: axleBearings,
      },
    ],
  },
  {
    id: 'suspension',
    title: 'Подвеска',
    icon: 'spring',
    show: (c) => solidAxle(c) || c.type === 'buggy',
    fields: [
      { kind: 'segmented', path: 'suspension.front', label: 'Спереди', options: [{ value: 'beam', label: 'Балка' }, { value: 'wishbone', label: 'Двойные рычаги' }], hint: 'Двойные рычаги: каждое переднее колесо на своих двух рычагах с амортизатором, серво на плите, тяга к каждому кулаку. Нужна колея пошире и колёса от Ø60', show: (c) => c.type === 'buggy' },
      { kind: 'segmented', path: 'suspension.kind', label: 'Тип', options: [{ value: 'leaf', label: 'Рессоры' }, { value: 'coil', label: 'Пружины' }, { value: 'rigid', label: 'Жёсткая' }], show: shaftDriven },
      { kind: 'number', path: 'suspension.travel', label: 'Ход колеса', unit: 'мм', min: 4, max: 30, step: 1, hint: 'Полный ход вверх и вниз вместе; больше, чем сжимается амортизатор, не будет', show: (c) => wishboned(c) || axleMotors(c) },
      { kind: 'number', path: 'suspension.leaves', label: 'Листов', min: 1, max: 6, step: 1, show: (c) => solidAxle(c) && c.suspension.kind === 'leaf' },
      { kind: 'number', path: 'suspension.leafWidth', label: 'Ширина листа', unit: 'мм', min: 4, max: 30, step: 0.5, show: (c) => solidAxle(c) && c.suspension.kind === 'leaf' },
      { kind: 'number', path: 'suspension.leafThickness', label: 'Толщина листа', unit: 'мм', min: 0.6, max: 4, step: 0.1, show: (c) => solidAxle(c) && c.suspension.kind === 'leaf' },
      { kind: 'catalog', path: 'suspension.spring', label: 'Пружина', items: SPRINGS, describe: (c) => `${c.suspension.spring.wireD}×Ø${c.suspension.spring.od}×${c.suspension.spring.freeLen} мм, ${c.suspension.spring.rate} Н/мм`, show: sprung },
      { kind: 'number', path: 'suspension.spring.wireD', label: 'Проволока', unit: 'мм', min: 0.3, max: 3, step: 0.05, show: sprung },
      { kind: 'number', path: 'suspension.spring.od', label: 'Наружный Ø', unit: 'мм', min: 4, max: 30, step: 0.5, show: sprung },
      { kind: 'number', path: 'suspension.spring.freeLen', label: 'Длина своб.', unit: 'мм', min: 10, max: 120, step: 1, show: sprung },
    ],
  },
  {
    id: 'steering',
    title: 'Рулевое',
    icon: 'steer',
    show: (c) => c.steering.kind !== 'skid',
    fields: [
      { kind: 'segmented', path: 'steering.kind', label: 'Привод руля', options: [{ value: 'servo', label: 'Серво' }, { value: 'linear', label: 'Линейный шаговый' }], hint: 'Линейный: ползун микро-актуатора толкает цельную рулевую тягу; рычаги кулаков по ходу ползуна', show: (c) => c.type === 'buggy' && !wishboned(c) },
      { kind: 'number', path: 'steering.maxAngle', label: 'Угол поворота', unit: '°', min: 10, max: 60, step: 1 },
      { kind: 'toggle', path: 'steering.ackermann', label: 'Аккерман', hint: 'Рычаги кулаков направлены на центр задней оси' },
      { kind: 'number', path: 'steering.armLen', label: 'Рычаг кулака', unit: 'мм', min: 0, max: 40, step: 0.5, hint: 'От шкворня до пальца тяги; 0 — авто: без касаний на полном повороте и в пределах хода серво/ползуна. Длиннее — меньше усилие на привод, но больше ход' },
      { kind: 'segmented', path: 'steering.servoMount', label: 'Серво', options: [{ value: 'bridge', label: 'Над балкой' }, { value: 'plate', label: 'На плите' }], hint: 'Над балкой: серво вниз качалкой, вал на линии шкворней — качалка ходит как рычаги кулаков. На плите: серво стоит за балкой, качалка вперёд; тяги поднимаются к ней на проставках', show: (c) => c.type === 'buggy' && !wishboned(c) && servoSteer(c) },
      { kind: 'segmented', path: 'steering.servoOrient', label: 'Серво на плите', options: [{ value: 'up', label: 'Стоя' }, { value: 'side-left', label: 'На боку, влево' }, { value: 'side-right', label: 'На боку, вправо' }], hint: 'Стоя: вал вверх, качалка ходит над плитой. На боку: серво лежит за тягой валом вперёд, корпус поперёк машины влево или вправо — низко, около толщины серво; качалка смотрит вверх, её штифт ходит в вертикальном пазу стойки на цельной тяге, а при двойных рычагах на штифте висят две тяги к кулакам', show: (c) => c.type === 'buggy' && servoSteer(c) && c.steering.servoMount === 'plate' },
      { kind: 'segmented', path: 'steering.linkage', label: 'Тяги', options: [{ value: 'rod', label: 'Цельная' }, { value: 'split', label: 'Две от качалки' }], hint: 'Цельная: одна тяга между кулаками, штифт качалки ходит в её пазу — жёстко, люфт только в пазу. Две от качалки: каждая тяга на своём винте к кулаку, обе на одном винте качалки; все шарниры — винты, тяги печатные', show: (c) => c.type === 'buggy' && !wishboned(c) && servoSteer(c) && !(c.steering.servoMount === 'plate' && c.steering.servoOrient !== 'up') },
      { kind: 'catalog', path: 'servo', label: 'Сервопривод', items: SERVOS, describe: (c) => `${c.servo.bodyL}×${c.servo.bodyW}×${c.servo.bodyH} мм, уши ${c.servo.flangeL} мм, ${c.servo.torque} кг·см`, show: servoSteer },
      { kind: 'catalog', path: 'linear', label: 'Актуатор', items: LINEARS, describe: (c) => `${c.linear.len}×${c.linear.frameW}×${c.linear.h} мм, ход ${c.linear.stroke} мм, ${c.linear.voltage} В, ${c.linear.ohm} Ом${c.linear.approx ? ' · размеры примерные — измерьте свой' : ''}`, show: linearSteer },
    ],
    advanced: [
      { kind: 'number', path: 'linear.len', label: 'Длина', unit: 'мм', min: 15, max: 80, step: 0.1, show: linearSteer },
      { kind: 'number', path: 'linear.frameW', label: 'Ширина рамки', unit: 'мм', min: 3, max: 20, step: 0.1, show: linearSteer },
      { kind: 'number', path: 'linear.h', label: 'Высота до ползуна', unit: 'мм', min: 3, max: 20, step: 0.1, show: linearSteer },
      { kind: 'number', path: 'linear.motorD', label: 'Мотор Ø', unit: 'мм', min: 3, max: 20, step: 0.1, show: linearSteer },
      { kind: 'number', path: 'linear.motorL', label: 'Мотор, длина', unit: 'мм', min: 4, max: 40, step: 0.1, show: linearSteer },
      { kind: 'number', path: 'linear.stroke', label: 'Ход ползуна', unit: 'мм', min: 4, max: 40, step: 0.5, show: linearSteer },
      { kind: 'number', path: 'linear.holeSpacing', label: 'Шаг крепёжных отв.', unit: 'мм', min: 5, max: 60, step: 0.1, show: linearSteer },
      { kind: 'number', path: 'linear.holeD', label: 'Крепёжное отв.', unit: 'мм', min: 1, max: 3, step: 0.1, show: linearSteer },
      { kind: 'number', path: 'linear.pinD', label: 'Отверстие ползуна', unit: 'мм', min: 0.8, max: 3, step: 0.1, show: linearSteer },
      { kind: 'number', show: servoSteer, path: 'servo.mass', label: 'Вес', unit: 'г', min: 1, max: 300, step: 1 },
      { kind: 'number', show: servoSteer, path: 'servo.bodyL', label: 'Корпус L', unit: 'мм', min: 10, max: 80, step: 0.1 },
      { kind: 'number', show: servoSteer, path: 'servo.bodyW', label: 'Корпус W', unit: 'мм', min: 6, max: 40, step: 0.1 },
      { kind: 'number', show: servoSteer, path: 'servo.bodyH', label: 'Корпус H', unit: 'мм', min: 8, max: 60, step: 0.1 },
      { kind: 'number', show: servoSteer, path: 'servo.flangeL', label: 'Ушки, длина', unit: 'мм', min: 12, max: 90, step: 0.1 },
      { kind: 'number', show: servoSteer, path: 'servo.flangeZ', label: 'Ушки, высота', unit: 'мм', min: 2, max: 50, step: 0.1 },
      { kind: 'number', show: servoSteer, path: 'servo.holeSpacing', label: 'Шаг отверстий', unit: 'мм', min: 10, max: 80, step: 0.1 },
      { kind: 'number', show: servoSteer, path: 'servo.holeD', label: 'Отверстие', unit: 'мм', min: 1, max: 6, step: 0.1 },
      { kind: 'number', show: servoSteer, path: 'servo.shaftX', label: 'Вал от торца', unit: 'мм', min: 2, max: 30, step: 0.1 },
      { kind: 'number', show: servoSteer, path: 'servo.shaftTopZ', label: 'Высота вала', unit: 'мм', min: 8, max: 70, step: 0.1 },
    ],
  },
  {
    id: 'motor',
    title: 'Мотор',
    icon: 'motor',
    fields: [
      { kind: 'catalog', path: 'motor', label: 'Модель', items: MOTORS, describe: (c) => `Ø${c.motor.d}${c.motor.flat ? ` / срез ${c.motor.flat}` : ''} × ${c.motor.len} мм, вал ${c.motor.shaftD} мм${c.motor.holeSpacing ? `, крепёж M${c.motor.screw} шаг ${c.motor.holeSpacing}` : ''}` },
      { kind: 'segmented', path: 'drive.motorTurn', label: 'Куда смотрит мотор', options: [{ value: 'front', label: 'Вперёд' }, { value: 'up', label: 'Вверх' }, { value: 'back', label: 'Назад' }], hint: 'Вал у TT сбоку, корпус поворачивается вокруг него. Вперёд — лежит на плите перед осью; вверх — стоит, занимает меньше длины; назад — лежит за задней осью, нужен хвост плиты', show: sideShaftMotor },
      { kind: 'segmented', path: 'drive.motorTurn', label: 'Куда смотрят моторы', options: [{ value: 'front', label: 'Внутрь' }, { value: 'back', label: 'Назад' }], hint: 'Вал у TT сбоку, корпус поворачивается вокруг него. Внутрь — моторы лежат в корпусе, сзади ничего не торчит (в коротком корпусе, где им нет места, остаются сзади); назад — висят за кормой, зато внутри просторнее', show: tankSideShaft },
    ],
    advanced: [
      { kind: 'number', path: 'motor.mass', label: 'Вес', unit: 'г', min: 1, max: 1000, step: 1, hint: 'Одного мотора вместе с редуктором. По нему считается вес машины, а в тест-драйве и мощность мотора' },
      { kind: 'number', path: 'motor.d', label: 'Диаметр', unit: 'мм', min: 6, max: 60, step: 0.1 },
      { kind: 'number', path: 'motor.flat', label: 'Срез боковин', unit: 'мм', min: 0, max: 60, step: 0.1, hint: 'Расстояние между лысками, 0 — круглый' },
      { kind: 'number', path: 'motor.len', label: 'Длина корпуса', unit: 'мм', min: 8, max: 120, step: 0.1 },
      { kind: 'number', path: 'motor.shaftD', label: 'Вал Ø', unit: 'мм', min: 1, max: 8, step: 0.05 },
      { kind: 'number', path: 'motor.shaftLen', label: 'Вал, длина', unit: 'мм', min: 2, max: 40, step: 0.5 },
      { kind: 'number', path: 'motor.bossD', label: 'Буртик Ø', unit: 'мм', min: 0, max: 20, step: 0.1 },
      { kind: 'number', path: 'motor.holeSpacing', label: 'Шаг крепежа', unit: 'мм', min: 0, max: 50, step: 0.1 },
      { kind: 'number', path: 'motor.holeSpacing2', label: 'Шаг крепежа 2', unit: 'мм', min: 0, max: 50, step: 0.1 },
      { kind: 'select', path: 'motor.screw', label: 'Винты', options: [1.6, 2, 2.5, 3].map((m) => ({ value: m, label: `M${m}` })) },
      { kind: 'number', path: 'motor.thread', label: 'Глубина резьбы', unit: 'мм', min: 1, max: 10, step: 0.1, hint: 'На сколько винт может войти в торец мотора: глубже обмотка или шестерни. Длина винтов считается по ней', show: (c) => c.motor.kind !== 'tt' },
      { kind: 'number', path: 'motor.gearbox.mount.back', label: 'Отверстия от вала', unit: 'мм', min: 12, max: 30, step: 0.1, hint: 'От оси вала до двух сквозных отверстий редуктора TT. У разных продавцов 20,0–20,6: промерьте свой', show: (c) => c.motor.kind === 'tt' },
      { kind: 'number', path: 'motor.gearbox.mount.apart', label: 'Между отверстиями', unit: 'мм', min: 10, max: 22, step: 0.1, hint: 'Между осями двух сквозных отверстий редуктора TT, обычно 17,5', show: (c) => c.motor.kind === 'tt' },
    ],
  },
  {
    id: 'battery',
    title: 'Аккумулятор',
    icon: 'battery',
    fields: [
      { kind: 'catalog', path: 'battery', label: 'Тип', items: BATTERIES, describe: (c) => c.battery.kind === 'cyl' ? `Ячейки Ø${c.battery.d}×${c.battery.len} мм, сборка ${c.battery.series}S${c.battery.parallel}P = ${(c.battery.series * c.battery.voltage).toFixed(1)} В` : `Плоский ${c.battery.l}×${c.battery.w}×${c.battery.h} мм, ${c.battery.voltage} В` },
      { kind: 'number', path: 'battery.series', label: 'Последовательно (S)', min: 1, max: 6, step: 1, show: (c) => c.battery.kind === 'cyl' },
      { kind: 'number', path: 'battery.parallel', label: 'Параллельно (P)', min: 1, max: 4, step: 1, show: (c) => c.battery.kind === 'cyl' },
      { kind: 'turn', path: 'battery', label: 'Положение', hint: 'Поворот на 90°: вокруг вертикали — вдоль или поперёк машины, вокруг длинной стороны — на бок (ячейки стопкой), вокруг короткой — на торец. Держатель и площадка над ним подстраиваются' },
      ...handPlace('battery', 'аккумулятора', () => true),
    ],
    advanced: [
      { kind: 'number', path: 'battery.mass', label: 'Вес', unit: 'г', min: 1, max: 3000, step: 1, hint: 'Одной ячейки, а у плоского — всего пакета. По нему считаются вес машины и тест-драйв' },
      { kind: 'number', path: 'battery.d', label: 'Ячейка Ø', unit: 'мм', min: 8, max: 40, step: 0.1, show: (c) => c.battery.kind === 'cyl' },
      { kind: 'number', path: 'battery.len', label: 'Ячейка L', unit: 'мм', min: 20, max: 100, step: 0.1, show: (c) => c.battery.kind === 'cyl' },
      { kind: 'number', path: 'battery.l', label: 'Длина', unit: 'мм', min: 20, max: 200, step: 0.5, show: (c) => c.battery.kind === 'flat' },
      { kind: 'number', path: 'battery.w', label: 'Ширина', unit: 'мм', min: 10, max: 100, step: 0.5, show: (c) => c.battery.kind === 'flat' },
      { kind: 'number', path: 'battery.h', label: 'Высота', unit: 'мм', min: 4, max: 60, step: 0.5, show: (c) => c.battery.kind === 'flat' },
    ],
  },
  {
    id: 'electronics',
    title: 'Электроника',
    icon: 'chip',
    fields: [{ kind: 'boards', path: 'boards', label: 'Платы' }, ...handPlace('deck', 'плат', (c) => c.boards.length > 0)],
  },
  {
    id: 'make',
    title: 'Печать и сборка',
    icon: 'printer',
    fields: [
      { kind: 'segmented', path: 'make.tires', label: 'Шины', options: MAKE, show: wheeled },
      { kind: 'segmented', path: 'make.axles', label: 'Оси', options: MAKE, hint: 'Покупка = стальной пруток', show: (c) => !augers(c) },
      { kind: 'segmented', path: 'make.gears', label: 'Шестерни', options: MAKE },
      { kind: 'segmented', path: 'make.links', label: 'Тяги', options: MAKE, show: (c) => hasWheels(c) && c.type !== 'skid' },
      { kind: 'segmented', path: 'make.leafSprings', label: 'Рессоры', options: MAKE, show: (c) => solidAxle(c) && c.suspension.kind === 'leaf' },
      { kind: 'segmented', path: 'make.shocks', label: 'Амортизаторы', options: MAKE, show: sprung },
      { kind: 'segmented', path: 'make.driveshafts', label: 'Карданы', options: MAKE, show: (c) => c.drive.transfer === 'shaft' && !axleMotors(c) },
      {
        kind: 'segmented',
        path: 'print.bearingKit',
        label: 'Подшипники',
        options: [{ value: '', label: 'Любые' }, { value: 'kit42', label: 'Из набора 42 шт.' }],
        hint: 'Автоматический выбор подшипников берёт размеры из набора: 623, 627, 693, 685, 624, 687',
      },
      { kind: 'select', path: 'print.material', label: 'Пластик', options: ['PLA', 'PETG', 'ABS', 'ASA'].map((m) => ({ value: m, label: m })) },
      { kind: 'color', path: 'print.color', label: 'Цвет деталей' },
      { kind: 'color', path: 'print.accent', label: 'Цвет акцентов' },
      { kind: 'number', path: 'print.tol', label: 'Допуск посадок', unit: 'мм', min: 0, max: 0.8, step: 0.05 },
      { kind: 'select', path: 'print.screw', label: 'Основной крепёж', options: [2.5, 3, 4].map((m) => ({ value: m, label: `M${m}` })) },
      {
        kind: 'select',
        path: 'print.screwHead',
        label: 'Головки винтов',
        options: [
          { value: 'cap', label: 'Цилиндр, шестигранник (DIN 912)' },
          { value: 'button', label: 'Полукруглая, шестигранник (ISO 7380)' },
          { value: 'pan', label: 'Полукруглая, крест (DIN 7985)' },
          { value: 'hex', label: 'Шестигранная, под ключ (DIN 933)' },
        ],
        hint: 'От головки зависит, чем и откуда крутить: Г-образный ключ пролезет и сбоку, отвёртке нужно прямое место, гаечному ключу — место вокруг. Проверка и слой «Винты» считают по выбранной',
      },
      { kind: 'number', path: 'print.bedX', label: 'Стол X', unit: 'мм', min: 80, max: 1000, step: 1 },
      { kind: 'number', path: 'print.bedY', label: 'Стол Y', unit: 'мм', min: 80, max: 1000, step: 1 },
      { kind: 'number', path: 'print.bedZ', label: 'Стол Z', unit: 'мм', min: 50, max: 1000, step: 1 },
    ],
  },
];

export const BOARD_CATALOG = BOARDS;

// ------------------------------------------------------------------ path helpers

export function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const k of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}

export function setPath<T>(obj: T, path: string, value: unknown): T {
  const keys = path.split('.');
  const root = structuredClone(obj) as Record<string, unknown>;
  let cur = root;
  for (let i = 0; i < keys.length - 1; i++) {
    const next = cur[keys[i]];
    if (next === null || typeof next !== 'object') return obj;
    cur = next as Record<string, unknown>;
  }
  cur[keys[keys.length - 1]] = value;
  return root as T;
}

const SPEC_PATHS = ['suspension.spring', 'motor', 'servo', 'battery', 'linear'];
const NOT_SPEC = new Set(['battery.series', 'battery.parallel']);

/**
 * Config after a user edit of one field (not yet normalised): a hand-edited
 * catalog spec (motor, servo, battery, spring) is no longer the catalog item.
 */
export function editPath(cfg: Config, path: string, value: unknown): Config {
  let next = setPath(cfg, path, value);
  const spec = SPEC_PATHS.find((p) => path.startsWith(p + '.'));
  if (spec && !NOT_SPEC.has(path) && !path.endsWith('.id')) {
    const cur = getPath(cfg, spec) as { id: string; name: string };
    next = setPath(next, `${spec}.id`, 'custom');
    if (!cur.name.endsWith(' (изм.)')) next = setPath(next, `${spec}.name`, `${cur.name} (изм.)`);
  }
  return next;
}

/** Every field path in the schema (used by tests). */
export function allPaths(): string[] {
  const out: string[] = [];
  for (const s of SECTIONS) for (const f of [...s.fields, ...(s.advanced ?? [])]) if ('path' in f) out.push(f.path);
  return out;
}
