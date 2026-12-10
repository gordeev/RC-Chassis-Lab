import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';
import { normalizeConfig, type Config } from './config';

/**
 * Config <-> short URL-safe share string (`#c=<code>` in share links,
 * also used for saved projects).
 *
 * Format: `'v1.' + base64url(deflate(utf8(JSON.stringify(cfg)), level 9))`.
 * Pure TS + `btoa`/`atob` only: runs in browser, Node and the worker without
 * `Buffer`.
 */
const PREFIX = 'v1.';
const HASH_PREFIX = '#c=';
/** max `String.fromCharCode` argument count (safe in engines + call-stack limits) */
const CHUNK = 0x8000;

/** Base64url alphabet, no padding (`-` `_`, no `+` `/` `=`). */
export function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(i + CHUNK, bytes.length)));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Inverse of {@link toBase64Url}; throws on invalid base64url input. */
export function fromBase64Url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function encodeConfig(cfg: Config): string {
  return PREFIX + toBase64Url(deflateSync(strToU8(JSON.stringify(cfg)), { level: 9 }));
}

/**
 * Decodes a share code (with or without a leading `#c=`) and merges it over
 * `base` via {@link normalizeConfig}, so old/truncated codes stay safe.
 * Returns `null` on any error (bad prefix, bad base64, corrupt deflate, bad JSON).
 */
export function decodeConfig(code: string, base: Config): Config | null {
  try {
    let s = code;
    if (s.startsWith(HASH_PREFIX)) s = s.slice(HASH_PREFIX.length);
    if (!s.startsWith(PREFIX)) return null;
    const json = strFromU8(inflateSync(fromBase64Url(s.slice(PREFIX.length))));
    return normalizeConfig(JSON.parse(json), base);
  } catch {
    return null;
  }
}
