import { readToolResult, unwrapToolOutput } from '@/frontend/utils/agentToolOutput';
import {
  type AgentErrorView,
  type AgentMessagePart,
  collectTextReferences,
  type DeferredToolOutput,
  hasTextReferences,
  isDeferredToolOutput,
} from '@/shared/contracts/agent';
import { WEB_FETCH_TOOL_NAME, WEB_SEARCH_TOOL_NAME } from '@/shared/data/types/builtInToolNames';
import { type FileEntryId, fileEntryUrl } from '@/shared/data/types/file';
import type { CherryMessagePart } from '@/shared/data/types/message';
import { withCherryMeta } from '@/shared/data/types/uiParts';
import { webSearchOutputSchema } from '@/shared/data/types/webToolOutput';
import { classifyAgentFailureReason } from '@/shared/utils/agentFailure';

import type { ToolMessagePart } from './parts/tools/toolPartState';
import type { MessageListItem } from './types';

type SourceUrlPart = Extract<CherryMessagePart, { type: 'source-url' }>;

export type AgentPartProjection = Readonly<{
  part: CherryMessagePart;
  sourceParts: readonly SourceUrlPart[];
}>;

function toErrorPart(error: AgentErrorView): CherryMessagePart {
  const failure =
    error.failure ??
    ({
      version: 1,
      reasonCode: classifyAgentFailureReason({ code: error.code, message: error.message }),
      source: { layer: 'host', code: error.code },
    } as const);

  return {
    type: 'data-error',
    data: {
      code: error.code,
      message: error.message,
      retryable: error.retryable,
      ...failure,
    },
  } as CherryMessagePart;
}

function toToolPart(
  part: Extract<AgentMessagePart, { type: 'dynamic-tool' }>,
  deferred: DeferredToolOutput | undefined,
  result: ReturnType<typeof readToolResult>,
): CherryMessagePart {
  const metadata = deferred ?? result;
  const base = {
    ...(part.toolRef.source === 'meta' || part.toolRef.source === 'builtin'
      ? { toolRef: part.toolRef }
      : {}),
    ...(part.toolRef.source === 'builtin'
      ? { toolMetadata: { cherry: { tool: { type: 'builtin' as const } } } }
      : {}),
    ...(part.toolRef.source === 'mcp'
      ? {
          toolMetadata: {
            cherry: { tool: { type: 'mcp' as const, serverId: part.toolRef.serverId } },
          },
        }
      : {}),
    ...(part.toolRef.source === 'mcp' && metadata?.mcpSource
      ? { mcpSource: metadata.mcpSource }
      : {}),
    ...(part.toolRef.source === 'mcp' && metadata?.mcpApp ? { mcpApp: metadata.mcpApp } : {}),
    ...(deferred ? { deferredToolResult: deferred.$deferredToolResult } : {}),
    input: part.input,
    ...(part.inputPreview ? { inputPreview: part.inputPreview } : {}),
    ...(part.progress ? { progress: part.progress } : {}),
    ...(part.state === 'running'
      ? { executionState: 'running' as const }
      : part.state === 'input-available'
        ? { executionState: 'pending' as const }
        : {}),
    title: part.title,
    toolCallId: part.toolCallId,
    toolName: part.toolName,
    type: 'dynamic-tool',
  } as const;

  switch (part.state) {
    case 'input-streaming':
      return { ...base, state: 'input-streaming' } as CherryMessagePart;
    case 'input-available':
    case 'running':
      return { ...base, state: 'input-available' } as CherryMessagePart;
    case 'awaiting-approval':
      return part.approvalId
        ? ({
            ...base,
            approval: { id: part.approvalId },
            state: 'approval-requested',
          } as CherryMessagePart)
        : ({ ...base, state: 'input-available' } as CherryMessagePart);
    case 'output-available':
      return {
        ...base,
        output: deferred ? { ...deferred.summary } : unwrapToolOutput(part.output, result),
        state: 'output-available',
      } as CherryMessagePart;
    case 'denied':
      return {
        ...base,
        state: 'output-denied',
      } as CherryMessagePart;
    case 'error': {
      // The tool's own error text is diagnostic detail; renderers translate
      // the status and fall back to app copy when no detail exists.
      const failedPart = {
        ...base,
        errorCode: part.error?.failure?.source.code ?? part.error?.code,
        errorText: part.error?.message ?? '',
        state: 'output-error',
      } satisfies ToolMessagePart;
      // Keep the app's error receipt or structured call details alongside the SDK's output-error state.
      if (deferred) {
        Object.assign(failedPart, { output: { ...deferred.summary } });
      } else {
        const unwrapped = unwrapToolOutput(part.output, result);
        if (
          unwrapped !== null &&
          typeof unwrapped === 'object' &&
          !Array.isArray(unwrapped) &&
          'details' in unwrapped &&
          unwrapped.details !== undefined
        ) {
          Object.assign(failedPart, { output: unwrapped });
        }
      }
      return failedPart;
    }
    case 'interrupted':
      return withCherryMeta(
        { ...base, errorText: '', state: 'output-error' } as Extract<
          CherryMessagePart,
          { type: 'dynamic-tool' }
        >,
        { settledByApp: true },
      );
  }
}

function toDisplayPart(
  part: Exclude<AgentMessagePart, { type: 'dynamic-tool' }>,
): CherryMessagePart {
  switch (part.type) {
    case 'source-url':
      return {
        type: 'source-url',
        sourceId: part.sourceId,
        url: part.url,
        providerMetadata: { cherry: { nativeWeb: true } },
        ...(part.title ? { title: part.title } : {}),
      };
    case 'data-search-suggestions':
    case 'data-compaction-anchor':
    case 'data-scheduled-run-report':
      return part;
    case 'text': {
      const hasReferences = Boolean(
        hasTextReferences(part) || part.skillSelections?.length || part.skillAction,
      );
      return hasReferences || part.quotes || part.voiceTurn
        ? withCherryMeta(
            { type: 'text', text: part.text, state: part.state },
            {
              ...(part.quotes ? { quotes: part.quotes, quoteAuthor: part.quoteAuthor } : {}),
              ...(part.voiceTurn ? { voiceTurn: part.voiceTurn } : {}),
              ...(hasReferences
                ? {
                    references: [
                      ...collectTextReferences(part),
                      ...(part.skillAction
                        ? [{ type: 'skill-action', action: part.skillAction }]
                        : []),
                      ...(part.skillSelections ?? []).map((activation) => ({
                        type: 'skill',
                        ...activation,
                      })),
                    ],
                  }
                : {}),
            },
          )
        : { type: 'text', text: part.text, state: part.state };
    }
    case 'reasoning':
      return {
        type: part.type,
        text: part.text,
        state: part.state,
        ...(part.hasText !== undefined
          ? { providerMetadata: { cherry: { hasText: part.hasText } } }
          : {}),
      } as CherryMessagePart;
    case 'file':
      return withCherryMeta(
        {
          type: 'file',
          filename: part.filename ?? 'File',
          mediaType: part.mediaType,
          url: fileEntryUrl(part.fileEntryId as FileEntryId),
        } as Extract<CherryMessagePart, { type: 'file' }>,
        { fileEntryId: part.fileEntryId },
      );
    case 'data-error':
      return toErrorPart(part.data);
  }
}

export function toSourceUrlParts(
  part: Extract<AgentMessagePart, { type: 'dynamic-tool' }>,
  result: ReturnType<typeof readToolResult>,
): SourceUrlPart[] {
  if (
    (part.state !== 'output-available' && part.state !== 'error') ||
    part.toolRef.source !== 'builtin'
  ) {
    return [];
  }

  const capabilityId = part.toolRef.capabilityId;
  if (capabilityId !== WEB_SEARCH_TOOL_NAME && capabilityId !== WEB_FETCH_TOOL_NAME) {
    return [];
  }

  if (!result) {
    return [];
  }

  const value = result.value;
  const details =
    part.state === 'error' && value !== null && typeof value === 'object' && !Array.isArray(value)
      ? value.details
      : undefined;
  const sources =
    details !== null && typeof details === 'object' && !Array.isArray(details)
      ? details.results
      : value;
  const output = webSearchOutputSchema.safeParse(sources);
  if (!output.success) {
    return [];
  }

  return output.data.map((source) => ({
    sourceId: String(source.id),
    title: source.title,
    type: 'source-url',
    url: source.url,
  }));
}

function projectAgentPart(
  part: AgentMessagePart,
  cache: { partsBySource: WeakMap<AgentMessagePart, AgentPartProjection> } | undefined,
): AgentPartProjection {
  const cached = cache?.partsBySource.get(part);
  if (cached) {
    return cached;
  }

  let projection: AgentPartProjection;
  if (part.type === 'dynamic-tool') {
    const deferred = isDeferredToolOutput(part.output) ? part.output : undefined;
    const result = deferred ? undefined : readToolResult(part.output);
    projection = {
      part: toToolPart(part, deferred, result),
      sourceParts: toSourceUrlParts(part, result),
    };
  } else {
    projection = { part: toDisplayPart(part), sourceParts: [] };
  }
  cache?.partsBySource.set(part, projection);
  return projection;
}

export function toAgentMessageDisplayParts(
  parts: readonly AgentMessagePart[],
  cache?: { partsBySource: WeakMap<AgentMessagePart, AgentPartProjection> },
): Pick<NonNullable<MessageListItem['data']>, 'partKeys' | 'parts' | 'attachmentReports'> {
  const attachmentReports: Record<
    string,
    NonNullable<MessageListItem['data']['attachmentReports']>[string]
  > = {};
  const displayParts: CherryMessagePart[] = [];
  const partKeys: string[] = [];
  const sourceParts: SourceUrlPart[] = [];
  const sourcePartKeys: string[] = [];

  for (const sourcePart of parts) {
    if (sourcePart.type === 'file' && sourcePart.attachmentReport) {
      attachmentReports[sourcePart.id] = sourcePart.attachmentReport;
    }
    const projection = projectAgentPart(sourcePart, cache);
    displayParts.push(projection.part);
    partKeys.push(sourcePart.id);

    projection.sourceParts.forEach((source, index) => {
      sourceParts.push(source);
      sourcePartKeys.push(`${sourcePart.id}:source:${source.sourceId ?? source.url}:${index}`);
    });
  }

  // Synthetic sources stay at the tail, but their identity is derived from the
  // tool part rather than from their changing array position.
  return {
    ...(Object.keys(attachmentReports).length > 0 ? { attachmentReports } : {}),
    partKeys: [...partKeys, ...sourcePartKeys],
    parts: [...displayParts, ...sourceParts],
  };
}
