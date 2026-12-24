import { splitMarkdownBlocks } from '@cherrystudio/ui/markdown';

import type { Translate, LocaleFormat } from '@/frontend/i18n';
import type { AgentMessagePart } from '@/shared/contracts/agent';
import type { CherryMessagePart } from '@/shared/data/types/message';
import { escapeMarkdown } from '@/shared/utils/documentExportMarkdown';

import { toAgentMessageDisplayParts } from '../agentParts';
import { omitGeneratedImageReferences } from '../parts/omitGeneratedImageReferences';
import { partitionMessageParts } from '../parts/partitionMessageParts';

export type AnswerLabels = {
  format: LocaleFormat;
  missing: string;
  on: string;
  off: string;
  incomplete: string;
};
export type AnswerContext = {
  sessionId: string;
  labels: AnswerLabels;
  partKeys?: readonly string[];
  cardRevision?: import('@/shared/data/types/cardRevision').SavedCardRevision | null;
  publicOnly?: boolean;
};

export function answerLabels(t: Translate, format: LocaleFormat): AnswerLabels {
  return {
    format,
    missing: t('chat.interactive.missing'),
    on: t('chat.interactive.on'),
    off: t('chat.interactive.off'),
    incomplete: t('chat.interactive.incomplete'),
  };
}

export function cardScope(sessionId: string, messageId: string, partKey: string, blockKey: string) {
  return JSON.stringify([sessionId, messageId, partKey, blockKey]);
}

// Loading a conversation or rendering a toolbar must not initialize a second
// OpenUI parser. A synchronous projection is required by the export codecs.
function summaries() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- defer headless evaluation until an interactive result needs text
  return require('./summary') as typeof import('./summary');
}

export function interruptedSummary(source: string, incomplete: string) {
  return summaries().interruptedSummary(source, incomplete);
}

// The same normalized body slots as MessageParts. Code samples inside lists,
// quotes or other fences never become interactive answers.
export function answerBlocks(parts: readonly CherryMessagePart[]) {
  if (!parts.some((part) => part.type === 'text' && /openui-lang/i.test(part.text))) return [];
  const { body } = partitionMessageParts(omitGeneratedImageReferences(parts));
  return body.flatMap(({ part, index }, bodyIndex) => {
    if (part.type !== 'text' || !/openui-lang/i.test(part.text)) return [];
    const blocks = splitMarkdownBlocks(part.text, false, { 'openui-lang': true }, 'source');
    return blocks.some((block) => block.kind === 'block')
      ? [{ index, partKey: 'answer:' + bodyIndex, blocks }]
      : [];
  });
}

export function hasInteractiveAnswer(parts: readonly CherryMessagePart[]) {
  return answerBlocks(parts).some(({ blocks }) =>
    blocks.some((block) => block.kind === 'block' && !block.pending),
  );
}

// Use the same original part indices when rendering a folded preview or
// resolving citations for a copy.
export function replaceAnswerText(
  parts: readonly CherryMessagePart[],
  replacements?: ReadonlyMap<number, string>,
): readonly CherryMessagePart[] {
  if (!replacements?.size) return parts;
  return parts.map((part, index) => {
    const text = replacements.get(index);
    return part.type === 'text' && text !== undefined ? { ...part, text } : part;
  });
}

// A folded answer is read-only. Keep the native renderer and its tools in the
// full reader, while reacting to accepted edits made there.
export function observeAnswerPreview(
  parts: readonly CherryMessagePart[],
  messageId: string,
  context: AnswerContext,
) {
  const groups = answerBlocks(parts);
  if (!groups.length) return;
  const cards = groups.flatMap(({ partKey, blocks }) =>
    blocks.flatMap((block) =>
      block.kind === 'block'
        ? [
            {
              scope: cardScope(context.sessionId, messageId, partKey, block.key),
              source: block.source,
            },
          ]
        : [],
    ),
  );
  return summaries().observeCardInputs(cards, () =>
    replaceAnswerText(parts, projectBlocks(groups, messageId, context, 'markdown').replacements),
  );
}

// Read after the user action. Preserve the original prose and reference
// definitions once across independent regions.
export function projectAnswer(
  parts: readonly CherryMessagePart[],
  messageId: string,
  context: AnswerContext,
  format: 'plain' | 'markdown',
) {
  return projectBlocks(answerBlocks(parts), messageId, context, format);
}

function projectBlocks(
  groups: ReturnType<typeof answerBlocks>,
  messageId: string,
  context: AnswerContext,
  format: 'plain' | 'markdown',
) {
  const replacements = new Map<number, string>();
  const results: string[] = [];
  for (const { index, partKey, blocks } of groups) {
    const rendered = blocks
      .map((block) => {
        if (block.kind === 'markdown') return block.markdown;
        const scope = cardScope(context.sessionId, messageId, partKey, block.key);
        const partId = context.partKeys?.[index];
        const answer = block.pending
          ? undefined
          : summaries().summarizeCard(
              { scope, source: block.source },
              context.labels,
              partId
                ? {
                    sessionId: context.sessionId,
                    messageId,
                    partId,
                    blockKey: block.key,
                    revision: context.cardRevision,
                  }
                : undefined,
              context.publicOnly,
            );
        if (answer) results.push(answer);
        const summary = answer ?? interruptedSummary(block.source, context.labels.incomplete);
        const content =
          format === 'markdown' ? summary.split('\n').map(escapeMarkdown).join('  \n') : summary;
        return content + (block.markdown.endsWith('\n') ? '\n' : '');
      })
      .join('');
    replacements.set(index, rendered);
  }
  return { replacements, quote: results.join('\n\n') };
}

// Map saved part IDs to display indices before converting back to transcript
// records. Export order and all non-answer records stay unchanged.
type TranscriptPart =
  | AgentMessagePart
  | { type: 'tool-summary'; id: string }
  | { type: 'prepared-file'; id: string };

export function projectTranscriptParts<T extends TranscriptPart>(
  parts: readonly T[],
  messageId: string,
  context: AnswerContext,
) {
  if (!parts.some((part) => part.type === 'text' && /openui-lang/i.test(part.text))) return parts;
  const records: readonly TranscriptPart[] = parts;
  const display = toAgentMessageDisplayParts(
    records.filter((part) => part.type !== 'tool-summary' && part.type !== 'prepared-file'),
  );
  const { replacements } = projectAnswer(
    display.parts ?? [],
    messageId,
    { ...context, partKeys: display.partKeys, publicOnly: true },
    'markdown',
  );
  return parts.map((part) => {
    if (part.type !== 'text') return part;
    const text = replacements.get(display.partKeys?.indexOf(part.id) ?? -1);
    return text === undefined ? part : { ...part, text };
  });
}
