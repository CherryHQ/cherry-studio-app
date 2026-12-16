/** Non-cryptographic FNV-1a over UTF-16 code units, including both halves of a surrogate pair. */
export function fnv1a32(value: string): number {
  let hash = 0x811c9dc5;

  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }

  return hash >>> 0;
}

/** Preserve JSON key order and the eight-digit hex format used by journals and export paths. */
export function fnv1a32HexOfJson(value: object): string {
  return fnv1a32(JSON.stringify(value)).toString(16).padStart(8, '0');
}
