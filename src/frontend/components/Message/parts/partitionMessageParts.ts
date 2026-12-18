import type { CherryMessagePart } from '@/shared/data/types/message';
import { readCherryMeta } from '@/shared/data/types/uiParts';

import {
  isAgentMutationToolPart,
  isDesktopDispatchToolPart,
  isGeneratingImageToolPart,
  isProviderWebSearchToolPart,
  isToolMessagePart,
  isUserQuestionToolPart,
  isSkillAdaptationToolPart,
  type ToolMessagePart,
} from './tools/toolPartState';

type MessageFilePart = Extract<CherryMessagePart, { type: 'file' }>;
export type MessageProcessItem = {
  index: number;
  part: CherryMessagePart;
};

export type MessageProcessGroup<TItem extends MessageProcessItem> =
  | { kind: 'part'; item: TItem }
  | { kind: 'tools'; items: TItem[]; tools: ToolMessagePart[] };

/** The newest text, reasoning, or tool part; only it can still be thinking or answering. */
export function findLatestActivityPart(parts: readonly CherryMessagePart[]) {
  return parts.findLast(
    (part) => part.type === 'text' || part.type === 'reasoning' || isToolMessagePart(part),
  );
}

/** Keep narration between tool calls inside the same disclosure. */
export function groupMessageProcessItems<TItem extends MessageProcessItem>(
  items: readonly TItem[],
): MessageProcessGroup<TItem>[] {
  const groups: MessageProcessGroup<TItem>[] = [];
  let run: TItem[] = [];
  let tools: ToolMessagePart[] = [];
  const flush = () => {
    if (tools.length) groups.push({ kind: 'tools', items: run, tools });
    else groups.push(...run.map((item) => ({ kind: 'part' as const, item })));
    run = [];
    tools = [];
  };
  for (const item of items) {
    if (isToolMessagePart(item.part)) {
      run.push(item);
      tools.push(item.part);
    } else if (
      item.part.type === 'reasoning' ||
      item.part.type === 'text' ||
      item.part.type === 'data-compaction-anchor'
    ) {
      run.push(item);
    } else {
      flush();
      groups.push({ kind: 'part', item });
    }
  }
  flush();
  return groups;
}

export type MessageBodyItem = { kind: 'part'; index: number; part: CherryMessagePart };

export type PartitionedMessageParts = {
  /** Turn-boundary compaction markers stay visible before the process disclosure. */
  boundaries: readonly MessageBodyItem[];
  /** Images and final result text in transcript order, retaining their original indices. */
  body: readonly MessageBodyItem[];
  /** Completed desktop task dispatches, anchored at the bottom alongside deliverables. */
  dispatches: readonly MessageBodyItem[];
  /** Non-image files, shown as one row after the body. */
  files: readonly MessageFilePart[];
  /** Intermediate prose, reasoning, and tools. */
  process: readonly MessageProcessItem[];
};

/**
 * Splits a message into its timed process, illustrated answer, and downloadable
 * files. The trailing run of visible text parts remains in the article body.
 * Metadata, invisible parts, and files after the last text do not interrupt
 * the run. Visible reasoning, tool calls, and files between texts end the run
 * and leave earlier prose in the process disclosure.
 *
 * Images retain their position relative to the answer: a tool can produce an
 * image before the model explains it. Other files collect after the answer.
 *
 * The split keys on part and media type, never on a file's declared purpose: a
 * transcript replayed from a peer that has no purpose field of its own must lay
 * out identically to a locally produced one. Nothing is lost by ignoring it,
 * because only assistant messages reach here with files at all — the user row
 * lifts its own attachments out before rendering the bubble.
 *
 * Source parts drop out too; `SourceGroup` collects them separately.
 *
 * Provider-owned invisible parts do not create an empty process row. Source
 * and file parts remain dedicated result affordances outside this split.
 */
export function partitionMessageParts(
  parts: readonly CherryMessagePart[],
): PartitionedMessageParts {
  const boundaries: MessageBodyItem[] = [];
  const body: MessageBodyItem[] = [];
  const dispatches: MessageBodyItem[] = [];
  const files: MessageFilePart[] = [];
  const process: MessageProcessItem[] = [];
  const resultTextStartIndex = findResultTextStartIndex(parts);

  parts.forEach((part, index) => {
    if (part.type === 'source-url' || part.type === 'data-search-suggestions') {
      return;
    }

    if (part.type === 'file') {
      if (part.mediaType.toLowerCase().startsWith('image/')) {
        body.push({ index, kind: 'part', part });
      } else {
        files.push(part);
      }
      return;
    }

    if (isInvisiblePart(part)) {
      return;
    }

    if (
      (part.type === 'data-compaction-anchor' && part.data.phase !== 'in-loop') ||
      part.type === 'data-scheduled-run-report'
    ) {
      boundaries.push({ index, kind: 'part', part });
      return;
    }

    // A transcript failure is the outcome, not hidden execution process. Keep
    // it inline even when reasoning or partial answer text came before it.
    if (part.type === 'data-error') {
      body.push({ index, kind: 'part', part });
      return;
    }

    // Completed desktop dispatches live in the message footer alongside files so a long reply never pushes them out of view.
    if (
      isToolMessagePart(part) &&
      isDesktopDispatchToolPart(part) &&
      part.state === 'output-available'
    ) {
      dispatches.push({ index, kind: 'part', part });
      return;
    }

    // Keep questions, image progress, and actionable outcomes in the transcript.
    if (
      isToolMessagePart(part) &&
      (isUserQuestionToolPart(part) ||
        isGeneratingImageToolPart(part) ||
        ((isAgentMutationToolPart(part) || isSkillAdaptationToolPart(part)) &&
          part.state === 'output-available'))
    ) {
      body.push({ index, kind: 'part', part });
      return;
    }

    if (
      part.type !== 'text' ||
      resultTextStartIndex === undefined ||
      index < resultTextStartIndex
    ) {
      process.push({ index, part });
      return;
    }

    body.push({ index, kind: 'part', part });
  });

  return { boundaries, body, dispatches, files, process };
}

function findResultTextStartIndex(parts: readonly CherryMessagePart[]): number | undefined {
  let startIndex: number | undefined;

  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index];
    if (!part) continue;
    if (
      part.type === 'source-url' ||
      part.type === 'data-search-suggestions' ||
      part.type === 'data-error' ||
      part.type === 'data-compaction-anchor' ||
      part.type === 'data-scheduled-run-report' ||
      (part.type === 'file' && startIndex === undefined) ||
      isInvisiblePart(part)
    ) {
      continue;
    }

    if (part.type !== 'text') break;
    startIndex = index;
  }

  return startIndex;
}

function isInvisiblePart(part: CherryMessagePart) {
  return (
    (part.type === 'text' && !part.text.trim()) ||
    (part.type === 'reasoning' &&
      part.state !== 'streaming' &&
      !part.text.trim() &&
      !readCherryMeta(part)?.hasText) ||
    part.type === 'step-start' ||
    part.type === 'source-document' ||
    part.type === 'data-video' ||
    (part.type === 'data-compaction-anchor' && part.data.status === 'skipped') ||
    (isToolMessagePart(part) && isProviderWebSearchToolPart(part))
  );
}
