/**
 * Turn material assembly: the protocol transcript and the admitted input parts
 * become the normalized Runtime request. This direction is the Host's write
 * side; `runtimeProjection.ts` owns the read side that turns Runtime output
 * back into protocol views.
 */

import { createCodeBlockMarkdown } from '@cherrystudio/ui/markdown';

import {
  AgentMessagePartSchema,
  AgentInputPartSchema,
  AgentToolResultSchema,
  type AgentInputPart,
  type AgentMessagePart,
  type MessageQuote,
  type AgentMessageView,
} from '@/shared/contracts/agent';
import type { PluginTextReference } from '@/shared/data/types/plugin';
import type { SelectionTextReference } from '@/shared/data/types/selectionReference';
import type { SkillTextReference } from '@/shared/data/types/skill';
import type { SshTextReference } from '@/shared/data/types/ssh';

import type { TurnResourceLedger } from '../resources/managedFileResolver';
import type {
  RuntimeHistoryTurn,
  RuntimeInputPart,
  RuntimeMessage,
  RuntimeMessagePart,
} from '../runtime';

export type RuntimeAttachmentContents = ReadonlyMap<string, RuntimeInputPart>;

export type DelegatedTask = { sessionId: string; description?: string };

// Apply labels after expanding references. Persisted text and offsets must survive retry unchanged.
function taskLabel(task: DelegatedTask, sessionId = task.sessionId): RuntimeInputPart {
  if (sessionId !== task.sessionId) return { type: 'text', text: '[Parent context]' };
  const title = task.description ? ' ' + JSON.stringify(task.description) : '';
  return { type: 'text', text: `[Delegated task${title}]` };
}

export function toRuntimeInputParts(
  parts: AgentInputPart[],
  resources?: Pick<TurnResourceLedger, 'fileEntryIds'>,
  attachments?: RuntimeAttachmentContents,
  task?: DelegatedTask,
): RuntimeInputPart[] {
  const input = parts.flatMap((part): RuntimeInputPart[] => {
    if (part.type === 'file') {
      if (!resources?.fileEntryIds.has(part.fileEntryId)) {
        throw new Error('Managed file input is outside the turn resource ledger.');
      }
      const attachment = attachments?.get(part.fileEntryId);
      if (!attachment) {
        throw new Error('Managed file input has no resolved Runtime content.');
      }
      return [attachment];
    }
    return [{ type: 'text', text: runtimeUserText(part) }];
  });
  if (task) input.unshift(taskLabel(task));
  return input;
}

/**
 * Maps nested receipt part IDs to their parent call IDs. A null parent marks
 * a legacy Pi receipt whose parent cannot be recovered from the message.
 */
export function collectNestedToolParents(
  parts: readonly AgentMessagePart[],
): ReadonlyMap<string, string | null> {
  // A legacy /cN child's possible parent has a shorter call ID. Classify it first,
  // so a nested receipt can never establish the parentage of another legacy call.
  const tools = parts
    .filter((part) => part.type === 'dynamic-tool')
    .sort((left, right) => left.toolCallId.length - right.toolCallId.length);
  const topLevelCodemodeCallIds = new Set<string>();
  const parentsByPartId = new Map<string, string | null>();
  for (const part of tools) {
    if (part.parentToolCallId !== undefined) {
      parentsByPartId.set(part.id, part.parentToolCallId);
      continue;
    }
    const legacyPrefix = /^(.+)\/c\d+$/.exec(part.toolCallId)?.[1];
    const parent =
      legacyPrefix !== undefined && topLevelCodemodeCallIds.has(legacyPrefix) ? legacyPrefix : null;
    if (
      /^pi:\d+:mcp-result$/.test(part.id) ||
      (parent !== null && part.toolRef.source === 'mcp' && !/^pi:\d+:block:\d+$/.test(part.id))
    ) {
      parentsByPartId.set(part.id, parent);
    } else if (
      (part.toolRef.source === 'builtin' && part.toolRef.capabilityId === 'run_js') ||
      part.toolName === 'run_js' ||
      part.toolName === 'codemode'
    ) {
      topLevelCodemodeCallIds.add(part.toolCallId);
    }
  }
  return parentsByPartId;
}

/**
 * Persisted protocol transcript to normalized runtime history. Top-level tool
 * parts expand into `tool-call` + `tool-result` pairs. Errors and nested receipts
 * belong to the transcript display.
 * A terminal tool part that never received its input (the stream ended while
 * the provider was still sending arguments) has no replayable call, so the
 * pair is omitted rather than sent back as a call with `null` arguments.
 */
export function toRuntimeHistory(
  messages: AgentMessageView[],
  attachments: RuntimeAttachmentContents = new Map(),
  /** The turn's model: a context anchor measured by another model's tokenizer is not used. */
  anchorModelId?: string,
  task?: DelegatedTask,
): RuntimeHistoryTurn[] {
  const history: RuntimeHistoryTurn[] = [];
  const anchor = contextAnchor(messages, anchorModelId);
  for (const message of messages) {
    const nestedToolParents = collectNestedToolParents(message.parts);
    const parts: RuntimeMessagePart[] = [];
    for (const part of message.parts) {
      switch (part.type) {
        case 'source-url':
          parts.push({
            type: 'text',
            text: `Source [cite:${part.sourceId}]: ${JSON.stringify({ title: part.title, url: part.url })}`,
          });
          break;
        case 'text':
          parts.push({
            type: 'text',
            text: message.role === 'user' ? runtimeUserText(part) : part.text,
          });
          break;
        case 'reasoning':
          parts.push({
            type: part.type,
            text: part.text,
            ...(message.role === 'assistant' && message.modelId
              ? { sourceModelId: message.modelId }
              : {}),
          });
          break;
        case 'file':
          if (message.role === 'user' && part.purpose === 'input-attachment') {
            const attachment = attachments.get(part.fileEntryId);
            if (attachment) {
              parts.push(attachment);
            }
          }
          // Missing historical input content is omitted. Assistant artifacts
          // never become implicit model attachments.
          break;
        case 'dynamic-tool': {
          if (nestedToolParents.has(part.id)) break;
          // Only Pi can resume a delegation. A rebuilt branch imports neither half of the call.
          if (
            part.toolRef.source === 'meta' &&
            [
              'subagent',
              'message_subagent',
              'stop_subagent',
              'retry_subagent',
              'list_subagents',
            ].includes(part.toolRef.name)
          )
            break;
          const validPart = AgentMessagePartSchema.safeParse(part);
          const output = AgentToolResultSchema.safeParse(part.output);
          if (
            validPart.success &&
            (part.state === 'output-available' ||
              part.state === 'denied' ||
              part.state === 'error' ||
              part.state === 'interrupted') &&
            part.input !== undefined &&
            output.success
          ) {
            parts.push({
              type: 'tool-call',
              toolCallId: part.toolCallId,
              toolRef: part.toolRef,
              providerName: part.toolName,
              input: part.input,
            });
            parts.push({
              type: 'tool-result',
              toolCallId: part.toolCallId,
              output: {
                ...output.data,
                ...(output.data.modelContent?.some((block) => block.type === 'image')
                  ? {
                      modelImages: output.data.modelContent.flatMap((block) => {
                        if (block.type !== 'image') return [];
                        const image = attachments.get(block.fileEntryId);
                        const prefix = `data:${block.mimeType};base64,`;
                        return image?.type === 'file' && image.uri.startsWith(prefix)
                          ? [
                              {
                                fileEntryId: block.fileEntryId,
                                data: image.uri.slice(prefix.length),
                                mediaType: block.mimeType,
                              },
                            ]
                          : [];
                      }),
                    }
                  : {}),
              },
              isError: part.state === 'error' || part.state === 'interrupted',
            });
          }
          break;
        }
        default:
          break;
      }
    }
    const currentTurn = history.at(-1);
    const runtimeTurn: RuntimeHistoryTurn =
      message.turnId !== null && currentTurn?.turnId === message.turnId
        ? currentTurn
        : { turnId: message.turnId, messages: [] };
    if (runtimeTurn !== currentTurn) {
      history.push(runtimeTurn);
    }
    if (parts.length > 0) {
      if (task && message.role === 'user') parts.unshift(taskLabel(task, message.sessionId));
      const runtimeMessage: RuntimeMessage = {
        role: message.role,
        parts,
        ...(message === anchor.message ? { contextTokens: anchor.contextTokens } : {}),
      };
      runtimeTurn.messages.push(runtimeMessage);
    }
  }
  return history;
}

/**
 * Only the newest assistant message may anchor the estimate: it follows any
 * context checkpoint, and its measurement already covers everything before it.
 * A failed, cancelled, or retried answer carries no measurement, so the next
 * turn falls back to estimating by content.
 */
function contextAnchor(
  messages: readonly AgentMessageView[],
  modelId: string | undefined,
): { message?: AgentMessageView; contextTokens?: number } {
  const newest = messages.findLast((message) => message.role === 'assistant');
  const contextTokens = newest?.stats?.contextTokens;
  if (!newest || modelId === undefined || newest.modelId !== modelId) return {};
  if (typeof contextTokens !== 'number' || !Number.isFinite(contextTokens) || contextTokens <= 0) {
    return {};
  }
  return { message: newest, contextTokens };
}

/** Preserve message-scoped composer intent as user content, without changing the stored text. */
export function runtimeUserText(part: {
  text: string;
  quotes?: MessageQuote[];
  pluginReferences?: PluginTextReference[];
  selectionReferences?: SelectionTextReference[];
  skillReferences?: SkillTextReference[];
  sshReferences?: SshTextReference[];
}): string {
  AgentInputPartSchema.parse({
    type: 'text',
    text: part.text,
    ...(part.quotes ? { quotes: part.quotes, quoteAuthor: { role: 'assistant' } } : {}),
    ...(part.pluginReferences ? { pluginReferences: part.pluginReferences } : {}),
    ...(part.skillReferences ? { skillReferences: part.skillReferences } : {}),
    ...(part.selectionReferences ? { selectionReferences: part.selectionReferences } : {}),
    ...(part.sshReferences ? { sshReferences: part.sshReferences } : {}),
  });
  let text = part.text;
  // Expand recorded ranges from the end so quote and Office references cannot shift each other.
  const expansions = [
    ...(part.selectionReferences ?? []).map((reference) => ({
      start: reference.offset + reference.label.length,
      end: reference.offset + reference.label.length,
      text: `\n${createCodeBlockMarkdown(JSON.stringify(reference.selection), 'selection-ref')}\n`,
    })),
    ...(part.quotes ?? []).flatMap((quote) =>
      quote.reference
        ? [
            {
              start: quote.reference.offset,
              end: quote.reference.offset + quote.reference.label.length,
              text: `\n\n${quoteBlock(quote.text)}\n\n`,
            },
          ]
        : [],
    ),
  ];
  for (const expansion of expansions.sort(
    (left, right) => right.start - left.start || right.end - left.end,
  )) {
    text = `${text.slice(0, expansion.start)}${expansion.text}${text.slice(expansion.end)}`;
  }
  if (part.pluginReferences?.length) {
    const pluginIds = [...new Set(part.pluginReferences.map((reference) => reference.pluginId))];
    text = `${text}\n\nFor this message, use the plugins explicitly selected in the composer: ${JSON.stringify(pluginIds)}. Other connected plugins remain available if needed.`;
  }
  return formatMessageQuote(
    text,
    part.quotes?.filter((quote) => !quote.reference),
  );
}

export function formatMessageQuote(
  expandedRequest: string,
  quotes?: readonly MessageQuote[],
): string {
  if (!quotes?.length) return expandedRequest;
  // The quoted passage leads as a Markdown blockquote, the way chat apps send a selection.
  return `${quotes.map((quote) => quoteBlock(quote.text)).join('\n\n')}\n\n${expandedRequest}`;
}

function quoteBlock(text: string): string {
  return text
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');
}
