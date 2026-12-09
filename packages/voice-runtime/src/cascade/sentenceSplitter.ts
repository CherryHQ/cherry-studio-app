export interface SentenceSplitterOptions {
  /** Minimum characters before flushing the very first clause (low TTFA). Default: 12. */
  readonly firstMinChars?: number;
  /** Minimum characters for subsequent sentence boundaries. Default: 24. */
  readonly minChars?: number;
  /** Hard upper bound forcing a split even without punctuation. Default: 180. */
  readonly maxChars?: number;
}

export interface SentenceSplitter {
  push(delta: string): string[];
  flush(): string[];
  reset(): void;
}

const FIRST_CLAUSE_PUNCT = new Set([
  '，',
  '、',
  ',',
  '；',
  ';',
  '：',
  ':',
  '。',
  '！',
  '？',
  '.',
  '!',
  '?',
  '\n',
]);
const SENTENCE_END_PUNCT = new Set(['。', '！', '？', '.', '!', '?', '；', ';', '\n']);
const CLOSING_QUOTES = new Set(['"', "'", '”', '’', '」', '』', ')', '）', ']']);
const ABBREVIATIONS = /(?:^|[\s(])(Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|v\d+)\.$/i;

function sanitizeLineMarkdown(line: string): string {
  return line
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/, '')
    .replace(/^\s{0,3}(?:[-*+]|\d+\.)\s+/, '')
    .replace(/^\s{0,3}>\s?/, '')
    .replace(/[*_~]{1,3}/g, '');
}

function isProtectedPeriod(buffer: string, periodIndex: number): boolean {
  const prev = periodIndex > 0 ? buffer[periodIndex - 1] : '';
  const next = periodIndex + 1 < buffer.length ? buffer[periodIndex + 1] : '';
  if (prev && /\d/.test(prev) && next && /\d/.test(next)) {
    return true;
  }
  const before = buffer.slice(0, periodIndex + 1);
  if (ABBREVIATIONS.test(before)) {
    return true;
  }
  if (/https?:\/\/\S*$/.test(before)) {
    return true;
  }
  // Single ASCII period followed immediately by non-whitespace (e.g. domain/filename)
  if (next && !/\s/.test(next) && !CLOSING_QUOTES.has(next)) {
    return true;
  }
  return false;
}

export function createSentenceSplitter(options?: SentenceSplitterOptions): SentenceSplitter {
  const firstMinChars = options?.firstMinChars ?? 12;
  const minChars = options?.minChars ?? 24;
  const maxChars = options?.maxChars ?? 180;

  let rawBuffer = '';
  let speakBuffer = '';
  let emittedAny = false;
  let inCodeFence = false;

  const consumeMarkdownLines = (flushPartial: boolean) => {
    while (true) {
      const nlIndex = rawBuffer.indexOf('\n');
      if (nlIndex === -1) break;
      const line = rawBuffer.slice(0, nlIndex);
      rawBuffer = rawBuffer.slice(nlIndex + 1);
      const trimmed = line.trimStart();
      if (trimmed.startsWith('```')) {
        inCodeFence = !inCodeFence;
        continue;
      }
      if (!inCodeFence) {
        const cleaned = sanitizeLineMarkdown(line);
        if (cleaned.trim()) {
          speakBuffer += (speakBuffer ? '\n' : '') + cleaned;
        }
      }
    }
    if (
      flushPartial &&
      rawBuffer.length > 0 &&
      !inCodeFence &&
      !rawBuffer.trimStart().startsWith('```')
    ) {
      // Wait for complete inline link/code syntax if unclosed `[` or `` ` `` at tail unless flushing.
      const cleaned = sanitizeLineMarkdown(rawBuffer);
      rawBuffer = '';
      if (cleaned) {
        speakBuffer += (speakBuffer && !speakBuffer.endsWith('\n') ? '' : '') + cleaned;
      }
    }
  };

  const findSplitIndex = (): number => {
    const punctSet = emittedAny ? SENTENCE_END_PUNCT : FIRST_CLAUSE_PUNCT;
    const threshold = emittedAny ? minChars : firstMinChars;

    for (let i = 0; i < speakBuffer.length; i += 1) {
      const ch = speakBuffer[i]!;
      if (!punctSet.has(ch)) continue;
      if (ch === '.' && isProtectedPeriod(speakBuffer, i)) continue;
      let end = i + 1;
      while (end < speakBuffer.length && CLOSING_QUOTES.has(speakBuffer[end]!)) {
        end += 1;
      }
      const candidate = speakBuffer.slice(0, end).trim();
      if (candidate.length >= threshold) {
        return end;
      }
    }

    if (speakBuffer.length >= maxChars) {
      const softLimit = Math.min(speakBuffer.length, maxChars);
      for (let i = softLimit - 1; i >= Math.floor(maxChars / 2); i -= 1) {
        const ch = speakBuffer[i]!;
        if (FIRST_CLAUSE_PUNCT.has(ch) || ch === ' ') {
          return i + 1;
        }
      }
      return softLimit;
    }

    return -1;
  };

  const drainReady = (): string[] => {
    const out: string[] = [];
    while (true) {
      const splitAt = findSplitIndex();
      if (splitAt <= 0) break;
      const chunk = speakBuffer.slice(0, splitAt).trim();
      speakBuffer = speakBuffer.slice(splitAt).trimStart();
      if (chunk) {
        emittedAny = true;
        out.push(chunk);
      }
    }
    return out;
  };

  return {
    push(delta: string): string[] {
      if (!delta) return [];
      rawBuffer += delta;
      // Only flush trailing line early when it has no unclosed markdown brackets/fences.
      const hasPendingLineSyntax =
        inCodeFence ||
        rawBuffer.includes('```') ||
        /\[[^\]]*$/.test(rawBuffer) ||
        /`[^`]*$/.test(rawBuffer);
      consumeMarkdownLines(!hasPendingLineSyntax);
      return drainReady();
    },
    flush(): string[] {
      consumeMarkdownLines(true);
      const out = drainReady();
      const tail = speakBuffer.trim();
      speakBuffer = '';
      if (tail) {
        emittedAny = true;
        out.push(tail);
      }
      return out;
    },
    reset(): void {
      rawBuffer = '';
      speakBuffer = '';
      emittedAny = false;
      inCodeFence = false;
    },
  };
}
