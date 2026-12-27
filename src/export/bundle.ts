/**
 * Export bundle: one zip with everything a maker needs for a build.
 *
 * The bundle only assembles what the other writers already produce — STL per
 * printed part (`stl.ts`), one 3MF plate (`threemf.ts`), BOM (`bom.ts`), the
 * FreeCAD / OpenSCAD sources and a README that carries the print plan, the
 * BOM, the warnings and the key stats. Everything is keyed by the model name
 * (`ident(cfg.name)`), so several bundles can sit next to each other.
 *
 * Pure TypeScript + fflate: runs in the geometry worker and in Node tests.
 */
import { strToU8, zipSync } from 'fflate';
import type { Assembly } from '../assembly/types';
import type { Config } from '../model/config';
import { bomToCsv, bomToMarkdown, mdCell, printedQty } from './bom';
import { emitFreecadMacro } from './freecad';
import { weightText } from '../assembly/weight';
import { FINISH_HEX, fmt, ident } from './format';
import { emitOpenScad } from './openscad';
import { meshToStl, type MeshLike } from './stl';
import { meshesTo3mf, type ThreeMfObject } from './threemf';

/** Evaluated mesh of one printed part (the bundle-relevant part of MeshData). */
export interface BundleMesh extends MeshLike {
  /** mm^3 */
  volume: number;
}

export interface BundleInput {
  cfg: Config;
  asm: Assembly;
  /** printed parts by part id; a part without a mesh is skipped */
  meshes: Map<string, BundleMesh>;
}

/** Folder / file stem of the bundle, from the model name. */
function folderName(cfg: Config): string {
  return ident(cfg.name) || 'rc_chassis';
}

/** `<folder>.zip` — the name to hand to the browser download. */
export function bundleFileName(cfg: Config): string {
  return `${folderName(cfg)}.zip`;
}

/** mm^3 -> cm^3 with one decimal (what a slicer reports). */
const cm3 = (mm3: number): string => (mm3 / 1000).toFixed(1);

/** README: print plan, BOM, warnings, stats. */
function readme(cfg: Config, asm: Assembly, qty: Map<string, number>, meshes: Map<string, BundleMesh>): string {
  const out: string[] = [`# ${cfg.name}`, ''];

  out.push('## Печать', '', '| Деталь | Кол-во | Материал | Объём, см³ | Примечание |', '| --- | --- | --- | ---: | --- |');
  for (const p of asm.parts) {
    if (p.role !== 'print') continue;
    const mesh = meshes.get(p.id);
    out.push(
      `| ${mdCell(p.name)} | ${qty.get(p.id) ?? 1} | ${p.material ?? cfg.print.material} | ${mesh ? cm3(mesh.volume) : '—'} | ${mdCell(p.note ?? '')} |`,
    );
  }
  out.push('', '## Комплект', '', bomToMarkdown(asm.bom), '');

  out.push('## Замечания', '');
  out.push(...(asm.warnings.length > 0 ? asm.warnings.map((w) => `- **${w.level}**: ${w.msg}`) : ['- Замечаний нет']));
  out.push('');

  const st = asm.stats;
  out.push('## Характеристики', '');
  out.push(`- Габариты (L × W × H): ${st.overall.map(fmt).join(' × ')} мм`);
  if (st.weight) out.push(`- Вес готовой машины: ≈ ${Math.round(st.weight.total)} г (${weightText(st.weight)})`);
  out.push(`- Передаточное число: ${fmt(st.gearRatio)}`);
  if (st.topSpeedKmh !== undefined) out.push(`- Макс. скорость: ${fmt(st.topSpeedKmh)} км/ч`);
  if (st.turnRadius !== undefined) out.push(`- Радиус разворота: ${fmt(st.turnRadius)} мм`);
  if (st.trackLinks !== undefined) out.push(`- Звеньев гусеницы: ${st.trackLinks} (по ${st.trackLinks / 2} на борт)`);
  if (st.beltTeeth !== undefined) out.push(`- Зубьев ремня гусеницы: ${st.beltTeeth}`);

  out.push('', 'Сгенерировано RC Chassis Lab');
  return out.join('\n') + '\n';
}

/** Assembly + evaluated meshes -> the bundle zip bytes. */
export function buildBundle(input: BundleInput): Uint8Array {
  const { cfg, asm, meshes } = input;
  const folder = folderName(cfg);
  const qty = printedQty(asm);
  const files: Record<string, Uint8Array> = {};

  const objects: ThreeMfObject[] = [];
  for (const p of asm.parts) {
    if (p.role !== 'print') continue;
    const mesh = meshes.get(p.id);
    if (!mesh) continue;
    const copies = qty.get(p.id) ?? 1;
    files[`${folder}/stl/${p.id}_x${copies}.stl`] = meshToStl(mesh, p.name);
    objects.push({ name: p.name, mesh, copies, color: FINISH_HEX[p.finish] });
  }

  files[`${folder}/${folder}.3mf`] = meshesTo3mf(objects, { bedX: cfg.print.bedX, bedY: cfg.print.bedY, title: cfg.name });
  files[`${folder}/bom.csv`] = strToU8(bomToCsv(asm.bom));
  files[`${folder}/README.md`] = strToU8(readme(cfg, asm, qty, meshes));
  files[`${folder}/config.json`] = strToU8(JSON.stringify(cfg, null, 2));
  files[`${folder}/freecad/${folder}.FCMacro`] = strToU8(emitFreecadMacro(asm.parts, asm.instances, { title: cfg.name }));
  files[`${folder}/openscad/${folder}.scad`] = strToU8(emitOpenScad(asm.parts, asm.instances, { title: cfg.name }));

  return zipSync(files);
}
