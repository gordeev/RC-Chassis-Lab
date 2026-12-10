/**
 * BOM (bill of materials) -> CSV and Markdown.
 * Pure TypeScript, browser-safe: text in, text out, no DOM and no Node APIs.
 *
 * CSV is the machine-readable export (Excel-friendly: UTF-8 BOM, CRLF,
 * RFC 4180 quoting); Markdown is the human-readable section reused by the
 * bundle README.
 */
import type { Assembly, BomItem } from '../assembly/types';

const HEADER = ['category', 'name', 'spec', 'qty', 'unit', 'note'];
/** Excel only reads a UTF-8 CSV when the byte-order mark is present. */
const CSV_BOM = '\uFEFF';
/** BomItem.unit is optional; `pcs` is the documented default. */
const DEFAULT_UNIT = 'pcs';

/** Stable section order plus the labels the README shows. */
const CATEGORY_LABEL: Record<BomItem['category'], string> = {
  printed: 'Печатные детали',
  electronics: 'Электроника',
  drivetrain: 'Трансмиссия',
  hardware: 'Крепёж',
  material: 'Материалы',
};
const CATEGORY_ORDER = Object.keys(CATEGORY_LABEL) as BomItem['category'][];

/** RFC 4180: quote a field that holds a comma, a quote or a line break; double inner quotes. */
function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Escape text for a Markdown table cell (pipes would split the row). */
export function mdCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ').trim();
}

/** `category,name,spec,qty,unit,note` rows, CRLF, UTF-8 BOM prefix. */
export function bomToCsv(items: BomItem[]): string {
  const rows = [HEADER.join(',')];
  for (const it of items) {
    rows.push([it.category, it.name, it.spec, String(it.qty), it.unit ?? DEFAULT_UNIT, it.note ?? ''].map(csvField).join(','));
  }
  return CSV_BOM + rows.join('\r\n') + '\r\n';
}

/** One Markdown table per category, in catalog order. */
export function bomToMarkdown(items: BomItem[]): string {
  const out: string[] = [];
  for (const category of CATEGORY_ORDER) {
    const group = items.filter((i) => i.category === category);
    if (group.length === 0) continue;
    out.push(
      `### ${CATEGORY_LABEL[category]}`,
      '',
      '| Наименование | Спецификация | Кол-во | Ед. | Примечание |',
      '| --- | --- | --- | --- | --- |',
    );
    for (const it of group) {
      out.push(
        `| ${mdCell(it.name)} | ${mdCell(it.spec)} | ${it.qty} | ${mdCell(it.unit ?? DEFAULT_UNIT)} | ${mdCell(it.note ?? '')} |`,
      );
    }
    out.push('');
  }
  return out.length > 0 ? out.join('\n').trimEnd() : '_Позиции не заданы_';
}

/** Printed parts -> copies to make: instance count, 1 when a part is not placed. */
export function printedQty(asm: Assembly): Map<string, number> {
  const qty = new Map<string, number>();
  for (const p of asm.parts) {
    if (p.role !== 'print') continue;
    const placed = asm.instances.reduce((n, i) => n + (i.part === p.id ? 1 : 0), 0);
    qty.set(p.id, placed > 0 ? placed : 1);
  }
  return qty;
}
