import type { Mat4 } from '../cad/transform';
import type { Finish } from '../assembly/types';

/** Number for text formats: max 4 decimals, no exponent, no "-0". */
export function fmt(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const r = Math.round(n * 10000) / 10000;
  if (Object.is(r, -0) || r === 0) return '0';
  let s = r.toFixed(4);
  s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s;
}

/** Column-major Mat4 -> rows [[a11,a12,a13,a14],...] */
export function mat4Rows(m: Mat4): number[][] {
  const rows: number[][] = [];
  for (let r = 0; r < 4; r++) rows.push([m[r], m[4 + r], m[8 + r], m[12 + r]]);
  return rows;
}

/** Display colours per finish (sRGB hex), shared by text emitters and the 3MF writer. */
export const FINISH_HEX: Record<Finish, string> = {
  plastic: '#f2a33a',
  accent: '#30343b',
  tpu: '#1d1f22',
  steel: '#b9bec5',
  alu: '#d4d8de',
  brass: '#c9a25a',
  rubber: '#1a1a1a',
  pcb: '#1f6b45',
  motor: '#a8adb4',
  battery: '#2a62c9',
  servo: '#2f3238',
  dark: '#3a3d42',
};

const CYR: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

/** ASCII identifier (Python/OpenSCAD names, file stems); Cyrillic is transliterated. */
export function ident(id: string): string {
  const s = [...id.toLowerCase()].map((ch) => CYR[ch] ?? ch).join('').replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  return /^[0-9]/.test(s) ? `p_${s}` : s || 'part';
}

/** Escape text for XML content / attribute values (3MF and other OPC parts). */
export function xmlEsc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
