/**
 * 3MF writer: several objects (with copies) laid out on one build plate.
 * Pure TypeScript + fflate; runs in the geometry worker (no DOM, no Node APIs).
 */
import { strToU8, zipSync } from 'fflate';
import { fmt, xmlEsc } from './format';
import type { MeshLike } from './stl';

export interface ThreeMfObject {
  name: string;
  mesh: MeshLike;
  /** how many copies to place on the plate, default 1 */
  copies?: number;
  /** optional display colour, #rgb or #rrggbb */
  color?: string;
}

export interface ThreeMfOptions {
  /** bed size in mm, default 220x220; overflow along Y is allowed (the slicer re-arranges) */
  bedX?: number;
  bedY?: number;
  title?: string;
}

const CORE_NS = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
const MATERIALS_NS = 'http://schemas.microsoft.com/3dmanufacturing/material/2015/02';
const MODEL_REL = 'http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel';
const GAP = 5;
const DEFAULT_BED = 220;

interface Bounds {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

function bounds(mesh: MeshLike): Bounds {
  const p = mesh.positions;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i + 2 < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 };
  return { minX, minY, minZ, maxX, maxY, maxZ };
}

/** #rgb / #rrggbb in either case -> #RRGGBB, or null when unusable. */
function toDisplayColor(color?: string): string | null {
  if (!color) return null;
  const s = color.trim().replace(/^#/, '');
  const hex = /^[0-9a-fA-F]{3}$/.test(s) ? s.split('').map((c) => c + c).join('') : s;
  return /^[0-9a-fA-F]{6}$/.test(hex) ? `#${hex.toUpperCase()}` : null;
}

/** Identity rotation plus translation, row-major 3x4 as 3MF expects. */
function transform(tx: number, ty: number, tz: number): string {
  return `1 0 0 0 1 0 0 0 1 ${fmt(tx)} ${fmt(ty)} ${fmt(tz)}`;
}

interface Placement {
  object: number;
  x: number;
  y: number;
  z: number;
}

/** Copies left-to-right in rows, rows wrap once the next copy would pass bedX. */
function place(box: Bounds[], copies: number[], bedX: number): Placement[] {
  const items: Placement[] = [];
  let x = 0;
  let y = 0;
  let rowDepth = 0;
  for (let o = 0; o < box.length; o++) {
    const b = box[o];
    const w = Math.max(0, b.maxX - b.minX);
    const d = Math.max(0, b.maxY - b.minY);
    for (let c = 0; c < copies[o]; c++) {
      if (x > 0 && x + w > bedX) {
        y += rowDepth + GAP;
        x = 0;
        rowDepth = 0;
      }
      items.push({ object: o, x: x - b.minX, y: y - b.minY, z: -b.minZ });
      x += w + GAP;
      if (d > rowDepth) rowDepth = d;
    }
  }
  return items;
}

/** Objects -> a 3MF package (OPC zip) with one build plate. */
export function meshesTo3mf(objects: ThreeMfObject[], opts?: ThreeMfOptions): Uint8Array {
  const bedX = opts?.bedX && opts.bedX > 0 ? opts.bedX : DEFAULT_BED;
  const title = opts?.title ?? 'RC Chassis Lab model';

  const box = objects.map((o) => bounds(o.mesh));
  const copies = objects.map((o) => Math.max(1, Math.floor(o.copies ?? 1)));
  const items = place(box, copies, bedX);

  // distinct colours -> one basematerials resource, referenced from objects by pid/pindex
  const colors: string[] = [];
  const colorIndex = objects.map((o) => {
    const hex = toDisplayColor(o.color);
    if (!hex) return -1;
    const known = colors.indexOf(hex);
    if (known >= 0) return known;
    colors.push(hex);
    return colors.length - 1;
  });

  const xml: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<model unit="millimeter" xml:lang="en-US" xmlns="${CORE_NS}">`,
    `<metadata name="Title">${xmlEsc(title)}</metadata>`,
    '<resources>',
  ];
  if (colors.length) {
    xml.push(`<basematerials id="1" xmlns="${MATERIALS_NS}">`);
    for (const hex of colors) xml.push(`<base name="color ${hex}" displaycolor="${hex}"/>`);
    xml.push('</basematerials>');
  }
  objects.forEach((o, oi) => {
    const p = o.mesh.positions;
    const idx = o.mesh.indices;
    const material = colorIndex[oi] >= 0 ? ` pid="1" pindex="${colorIndex[oi]}"` : '';
    xml.push(`<object id="${oi + 1}" type="model" name="${xmlEsc(o.name)}"${material}>`);
    xml.push('<mesh>');
    xml.push('<vertices>');
    for (let i = 0; i + 2 < p.length; i += 3) {
      xml.push(`<vertex x="${fmt(p[i])}" y="${fmt(p[i + 1])}" z="${fmt(p[i + 2])}"/>`);
    }
    xml.push('</vertices>');
    xml.push('<triangles>');
    for (let i = 0; i + 2 < idx.length; i += 3) {
      xml.push(`<triangle v1="${idx[i]}" v2="${idx[i + 1]}" v3="${idx[i + 2]}"/>`);
    }
    xml.push('</triangles>');
    xml.push('</mesh>');
    xml.push('</object>');
  });
  xml.push('</resources>');
  xml.push('<build>');
  for (const it of items) {
    xml.push(`<item objectid="${it.object + 1}" transform="${transform(it.x, it.y, it.z)}"/>`);
  }
  xml.push('</build>');
  xml.push('</model>');

  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>' +
    '</Types>';
  const rels =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    `<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="${MODEL_REL}"/>` +
    '</Relationships>';

  return zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rels),
    '3D/3dmodel.model': strToU8(xml.join('\n')),
  });
}
