const DEFAULT_MAX_VALUE_LENGTH = 4000;
const MAX_PREVIEW_DEPTH = 10;
const MAX_PREVIEW_NODES = 1_000;
const TRUNCATED_JSON = '\n... truncated';

export function hasMessagePartValue(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (!isRecord(value)) return true;
  for (const key in value) {
    if (Object.hasOwn(value, key)) return true;
  }
  return false;
}

export function formatMessagePartValue(
  value: unknown,
  maxLength = DEFAULT_MAX_VALUE_LENGTH,
  format: 'text' | 'json' = 'text',
): string {
  if (format === 'text') {
    if (value === undefined) return '';
    if (typeof value === 'string') return truncateText(value, maxLength);
    if (typeof value === 'bigint') return truncateText(value.toString(), maxLength);
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  }

  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
    return truncateText(String(value), maxLength);
  }

  try {
    return maxLength === Number.POSITIVE_INFINITY
      ? (JSON.stringify(value, null, 2) ?? String(value))
      : formatJsonPreview(value, maxLength);
  } catch {
    return truncateText(String(value), maxLength);
  }
}

function formatJsonPreview(value: unknown, maxLength: number): string {
  const budget = Math.max(0, maxLength - TRUNCATED_JSON.length);
  let preview = '';
  let nodes = 0;
  let truncated = false;
  const ancestors = new Set<object>();

  function write(text: string) {
    if (text.length > budget - preview.length) truncated = true;
    else preview += text;
  }

  function writeString(text: string) {
    const remaining = budget - preview.length;
    if (text.length <= remaining) {
      const encoded = JSON.stringify(text);
      if (encoded.length <= remaining) {
        write(encoded);
        return;
      }
    }
    const prefix = text.slice(0, remaining).replace(/[\uD800-\uDBFF]$/, '');
    // Escapes can use six characters per code unit. Keep a complete quoted value.
    const encoded = JSON.stringify(prefix);
    write(
      encoded.length <= remaining
        ? encoded
        : JSON.stringify(
            prefix.slice(0, Math.max(0, (remaining - 2) / 6)).replace(/[\uD800-\uDBFF]$/, ''),
          ),
    );
    truncated = true;
  }

  function visit(node: unknown, depth: number) {
    if (truncated) return;
    if (++nodes > MAX_PREVIEW_NODES || depth > MAX_PREVIEW_DEPTH) {
      truncated = true;
      return;
    }

    if (typeof node === 'string') {
      writeString(node);
    } else if (node === null || typeof node !== 'object') {
      write(JSON.stringify(node) ?? 'null');
    } else if (node instanceof Date) {
      write(JSON.stringify(Number.isNaN(node.getTime()) ? null : node.toISOString()));
    } else if (ancestors.has(node)) {
      writeString('[Circular]');
    } else {
      const array = Array.isArray(node);
      ancestors.add(node);
      write(array ? '[' : '{');
      let count = 0;
      if (array) {
        for (let index = 0; index < node.length && !truncated; index++) {
          write(`${count++ ? ',' : ''}\n${'  '.repeat(depth + 1)}`);
          visit(node[index], depth + 1);
        }
      } else {
        for (const key in node) {
          if (truncated || ++nodes > MAX_PREVIEW_NODES) {
            truncated = true;
            break;
          }
          if (!Object.hasOwn(node, key)) continue;
          const entry = (node as Record<string, unknown>)[key];
          if (entry === undefined || typeof entry === 'function' || typeof entry === 'symbol')
            continue;
          write(`${count++ ? ',' : ''}\n${'  '.repeat(depth + 1)}`);
          if (truncated) break;
          writeString(key);
          if (truncated) break;
          write(': ');
          visit(entry, depth + 1);
        }
      }
      if (!truncated) write(`${count ? `\n${'  '.repeat(depth)}` : ''}${array ? ']' : '}'}`);
      ancestors.delete(node);
    }
  }

  visit(value, 0);
  return truncated ? preview + TRUNCATED_JSON.slice(0, maxLength) : preview;
}

export function getMessagePartValueEntries(value: unknown): [string, unknown][] {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return [['value', value]];
  if (isRecord(value)) return Object.entries(value);
  return [['value', value]];
}

function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const prefix = text.slice(0, maxLength);
  const lineEnd = prefix.lastIndexOf('\n');
  const end = lineEnd > maxLength * 0.9 ? lineEnd : maxLength;
  return `${prefix.slice(0, end).replace(/[\r\uD800-\uDBFF]$/, '')}\n... truncated (${text.length} chars)`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
