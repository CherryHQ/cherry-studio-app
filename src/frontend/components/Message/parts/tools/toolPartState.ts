import type {
  AgentMessageToolRef,
  AgentToolInputPreview,
  AgentToolProgress,
  DeferredToolResultRef,
} from '@/shared/contracts/agent';
import {
  GENERATE_IMAGE_TOOL_NAME,
  WEB_FETCH_TOOL_NAME,
  WEB_SEARCH_TOOL_NAME,
} from '@/shared/data/types/builtInToolNames';
import type { CherryMessagePart } from '@/shared/data/types/message';
import { readCherryMeta } from '@/shared/data/types/uiParts';

import { getBuiltInToolPresentation } from './builtInTool/definitions';

export type ToolMessagePart = Extract<
  CherryMessagePart,
  { type: 'dynamic-tool' | `tool-${string}` }
> & {
  toolRef?: AgentMessageToolRef;
  inputPreview?: AgentToolInputPreview;
  /** Host-issued Apps linkage from the canonical tool result, never remote result JSON. */
  mcpApp?: import('@/shared/contracts/mcpApp').McpAppReference;
  mcpSource?: import('@/shared/contracts/mcpContent').McpResultSource;
  progress?: AgentToolProgress;
  deferredToolResult?: DeferredToolResultRef;
  /** Preserve the local runtime's queued/executing distinction across the UI SDK's shared state. */
  executionState?: 'pending' | 'running';
  /** Original failure code retained by the chat's presentation projection. */
  errorCode?: string;
};

export type ToolPartDetailProps = {
  part: ToolMessagePart;
  sessionId?: string;
  messageId?: string;
  partId?: string;
};

const WEB_SEARCH_TOOL_NAMES = new Set([
  WEB_SEARCH_TOOL_NAME,
  WEB_FETCH_TOOL_NAME,
  'builtin_web_search',
  'builtin_web_search_preview',
]);

export type ToolStatusTone = 'danger' | 'default' | 'warning';

export function isToolMessagePart(part: CherryMessagePart): part is ToolMessagePart {
  return part.type === 'dynamic-tool' || part.type.startsWith('tool-');
}

export function getToolName(part: ToolMessagePart) {
  return part.type === 'dynamic-tool' ? part.toolName : part.type.slice('tool-'.length);
}

export function getPreparationStatusKey(part: ToolMessagePart) {
  const name = getBuiltInToolLookupName(part) ?? getToolName(part);
  if (part.state === 'input-streaming') {
    if (name === 'write_file') return 'chat.builtinTool.file.generating';
    return ['codemode', 'run_js', 'run_office_script'].includes(name)
      ? 'chat.tool.preparingScript'
      : 'chat.tool.preparingInput';
  }
  if (part.executionState === 'pending') return 'chat.tool.inputReady';
  if (name === 'write_file') return 'chat.builtinTool.file.writing';
  return undefined;
}

export function getToolDisplayState(part: ToolMessagePart): 'complete' | 'running' {
  return part.state === 'input-streaming' ||
    part.state === 'input-available' ||
    (part.state === 'approval-responded' && part.approval.approved)
    ? 'running'
    : 'complete';
}

/** Inline status for a call whose full renderer is mounted only in a detail sheet. */
export function getToolActivityStatusKey(part: ToolMessagePart, pending: boolean) {
  if (part.state === 'approval-requested') return 'chat.tool.approvalRequested';
  if (
    part.state === 'output-denied' ||
    (part.state === 'approval-responded' && !part.approval.approved)
  )
    return 'chat.tool.runDenied';
  const saved = isSubagentToolPart(part) ? incompleteSubagentState(part) : undefined;
  if (saved === 'stopped') return 'chat.message.stopped';
  if (saved === 'interrupted' || readCherryMeta(part)?.settledByApp) return 'chat.tool.unfinished';
  if (
    saved === 'failed' ||
    part.state === 'output-error' ||
    (part.state === 'output-available' &&
      isRecord(part.output) &&
      (part.output.status === 'error' || part.output.isError === true))
  )
    return 'chat.tool.callError';
  if (getToolDisplayState(part) !== 'running') return 'backgroundActivity.completed';
  if (!pending) return 'chat.tool.unfinished';
  return getPreparationStatusKey(part) ?? 'chat.tool.running';
}

export function getToolStatusTone(
  part: ToolMessagePart,
  isError = part.state === 'output-error',
): ToolStatusTone {
  if (
    part.state === 'output-denied' ||
    (part.state === 'approval-responded' && !part.approval.approved)
  ) {
    return 'warning';
  }

  return isError ? 'danger' : 'default';
}

export function isSubagentToolPart(part: ToolMessagePart) {
  return (
    part.toolRef?.source === 'meta' &&
    part.toolRef.name === getToolName(part) &&
    ['subagent', 'list_subagents', 'message_subagent', 'stop_subagent', 'retry_subagent'].includes(
      part.toolRef.name,
    )
  );
}

/** A copied answer can retain a successful tool call whose delegated work did not finish. */
export function incompleteSubagentState(part: ToolMessagePart) {
  if (part.state !== 'output-available' || !isRecord(part.output)) return;
  const state = part.output.state;
  if (state === 'failed' || state === 'interrupted' || state === 'stopped') return state;
}

export function subagentProgress(part: ToolMessagePart) {
  const output =
    part.state === 'output-available' && isRecord(part.output) ? part.output : undefined;
  // A retry can identify an earlier task before its own receipt arrives.
  const id = output?.id ?? (isRecord(part.input) ? part.input.id : undefined);
  const state =
    output?.state === 'completed'
      ? 'completed'
      : (incompleteSubagentState(part) ??
        (getToolDisplayState(part) === 'running' ? 'running' : undefined));
  return {
    callId: part.toolCallId,
    id: typeof id === 'string' && id ? id : undefined,
    state,
  } as const;
}

export type ToolPartPlacement = 'invisible' | 'dispatches' | 'body' | 'process';

/** Canonical built-in capability name for presentation and placement lookups. */
export function getBuiltInToolLookupName(part: ToolMessagePart): string | undefined {
  if (part.toolRef) {
    return part.toolRef.source === 'builtin' ? part.toolRef.capabilityId : undefined;
  }
  return getToolName(part);
}

/** Resolves where a tool part renders in the transcript using the shared presentation registry. */
export function resolveToolPartPlacement(part: ToolMessagePart): ToolPartPlacement {
  if (isProviderWebSearchToolPart(part)) {
    return 'invisible';
  }
  const lookupName = getBuiltInToolLookupName(part);
  const presentation = lookupName ? getBuiltInToolPresentation(lookupName) : undefined;
  switch (presentation?.placement) {
    case 'dispatchesOnOutput':
      return isDesktopDispatchToolPart(part) && part.state === 'output-available'
        ? 'dispatches'
        : 'process';
    case 'body':
      return 'body';
    case 'bodyOnOutput':
      return part.state === 'output-available' ? 'body' : 'process';
    case 'bodyWhileGenerating':
      return isGeneratingImageToolPart(part) ? 'body' : 'process';
    default:
      return 'process';
  }
}

export function isWebSearchToolPart(part: ToolMessagePart) {
  return (
    WEB_SEARCH_TOOL_NAMES.has(getToolName(part)) ||
    (part.toolRef?.source === 'builtin' && WEB_SEARCH_TOOL_NAMES.has(part.toolRef.capabilityId))
  );
}

export function isDesktopDispatchToolPart(part: ToolMessagePart): boolean {
  if (part.toolRef) {
    return (
      part.toolRef.source === 'builtin' && part.toolRef.capabilityId === 'desktop_dispatch_task'
    );
  }
  return getCherryToolType(part) === 'builtin' && getToolName(part) === 'desktop_dispatch_task';
}

/**
 * An approved `generate_image` call still running: the image it will produce is
 * the outcome, so its placeholder belongs where that image will land.
 */
export function isGeneratingImageToolPart(part: ToolMessagePart) {
  return (
    getBuiltInToolLookupName(part) === GENERATE_IMAGE_TOOL_NAME &&
    (part.state === 'input-available' ||
      (part.state === 'approval-responded' && part.approval.approved))
  );
}

/** A provider-executed web search; its renderer suppresses it entirely. */
export function isProviderWebSearchToolPart(part: ToolMessagePart) {
  return (
    getToolName(part) !== 'web_fetch' &&
    isWebSearchToolPart(part) &&
    getCherryToolType(part) === 'provider'
  );
}

function getCherryToolType(part: ToolMessagePart) {
  const metadata = part.toolMetadata;
  const cherry = isRecord(metadata?.cherry) ? metadata.cherry : undefined;
  const tool = isRecord(cherry?.tool) ? cherry.tool : undefined;
  return typeof tool?.type === 'string' ? tool.type : undefined;
}

export type ToolGroupSummary = {
  approvalCount: number;
  dangerCount: number;
  state: 'complete' | 'running';
};

/** An attempted write can be rejected even though the tool call and the reply completed. */
export function hasFileWriteIssue(parts: readonly ToolMessagePart[]) {
  return parts.some((part) => {
    const name = getBuiltInToolLookupName(part);
    if (name !== 'write_file' && name !== 'edit_file') return false;
    const builtin = part.toolRef
      ? part.toolRef.source === 'builtin'
      : getCherryToolType(part) === 'builtin';
    return (
      builtin &&
      (part.state === 'output-error' ||
        (part.state === 'output-available' &&
          isRecord(part.output) &&
          part.output.status === 'error'))
    );
  });
}

/** Derives process state and pending approvals without promoting tool failures to group failures. */
export function deriveToolGroupSummary(parts: readonly ToolMessagePart[]): ToolGroupSummary {
  const approvalCount = parts.filter((part) => part.state === 'approval-requested').length;
  const dangerCount = parts.filter(
    (part) =>
      part.state === 'output-error' ||
      (part.state === 'output-available' && isRecord(part.output) && part.output.isError === true),
  ).length;
  return {
    approvalCount,
    dangerCount,
    state: parts.some((part) => getToolDisplayState(part) === 'running') ? 'running' : 'complete',
  };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
