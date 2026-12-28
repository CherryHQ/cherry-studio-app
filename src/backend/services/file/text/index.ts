export type ManagedTextFailure = 'file-bytes' | 'invalid-utf8' | 'nul-byte';

export class ManagedTextError extends Error {
  constructor(readonly failure: ManagedTextFailure) {
    super(failure);
    this.name = 'ManagedTextError';
  }
}

/** A model-facing explanation of why a managed file could not be read as text. */
export function describeManagedTextFailure(failure: ManagedTextFailure, maxBytes: number): string {
  switch (failure) {
    case 'file-bytes':
      return `The managed file exceeds the ${maxBytes}-byte limit.`;
    case 'invalid-utf8':
      return 'The managed file is not valid UTF-8 text.';
    case 'nul-byte':
      return 'The managed file contains NUL bytes and appears to be binary.';
  }
}

/**
 * At most `maxCharacters` code points. Character caps exist to bound what the
 * model receives, so they cut on a code point: slicing by UTF-16 unit can split
 * a surrogate pair and hand the model a lone half of an emoji.
 */
export function takeCodePoints(
  value: string,
  maxCharacters: number,
): { characters: number; didTruncate: boolean; value: string } {
  let characters = 0;
  let end = 0;
  while (end < value.length && characters < maxCharacters) {
    end += value.codePointAt(end)! > 0xffff ? 2 : 1;
    characters += 1;
  }
  return { characters, didTruncate: end < value.length, value: value.slice(0, end) };
}

/** Unicode code points in `value`, the unit every model-facing character offset uses. */
export function countCodePoints(value: string): number {
  // A document may contain millions of pairs. Count without allocating a match array.
  let count = value.length;
  const first = value.search(/[\ud800-\udbff]/);
  for (let i = first; i !== -1 && i < value.length; i++) {
    if (value.codePointAt(i)! > 0xffff) {
      count--;
      i++;
    }
  }
  return count;
}

/** Moves a slice start off the trailing half of a surrogate pair. */
export function codePointStart(text: string, index: number): number {
  const code = text.charCodeAt(index);
  return code >= 0xdc00 && code <= 0xdfff ? index + 1 : index;
}

export type DecodedManagedText = {
  hasBom: boolean;
  text: string;
};

/**
 * Strict RN-safe UTF-8 decoding shared by attachment projection and file tools.
 * Strict decoding already rejects nearly every binary format, so NUL is the only
 * extra binary signal: other control characters occur in real text (ANSI colors
 * in logs, form feeds in source), and refusing them would also make text the
 * file tools wrote unreadable.
 */
export function decodeManagedUtf8(bytes: Uint8Array, maxBytes: number): DecodedManagedText {
  if (bytes.byteLength > maxBytes) {
    throw new ManagedTextError('file-bytes');
  }
  if (bytes.includes(0)) {
    throw new ManagedTextError('nul-byte');
  }

  // The native decoder rejects malformed sequences and consumes exactly one leading BOM.
  const hasBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  try {
    return { hasBom, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
  } catch {
    throw new ManagedTextError('invalid-utf8');
  }
}
