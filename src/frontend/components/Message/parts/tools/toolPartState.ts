import { GENERATE_IMAGE_TOOL_NAME } from '@cherrystudio/universal/ai/builtinTools';

import type {
  AgentMessageToolRef,
  AgentToolInputPreview,
  AgentToolProgress,
  DeferredToolResultRef,
} from '@/shared/contracts/agent';
import type { CherryMessagePart } from '@/shared/data/types/message';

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
  'web_search',
  'web_fetch',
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

export function getToolDisplayState(part: ToolMessagePart): 'complete' | 'running' {
  return part.state === 'input-streaming' ||
    part.state === 'input-available' ||
    (part.state === 'approval-responded' && part.approval.approved)
    ? 'running'
    : 'complete';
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

export function hasIncompleteSubagentReceipt(parts: readonly ToolMessagePart[]) {
  const incomplete = new Set<string>();
  for (const part of parts) {
    if (part.state !== 'output-available' || !isRecord(part.output)) continue;
    // Older summaries can lack an ID. The retry input identifies its task in that case.
    const id = part.output.id ?? (isRecord(part.input) ? part.input.id : undefined);
    if (incompleteSubagentState(part)) {
      if (typeof id !== 'string' || !id) return true;
      incomplete.add(id);
    } else if (part.output.state === 'completed' && typeof id === 'string') {
      incomplete.delete(id);
    }
  }
  return incomplete.size > 0;
}

export function isWebSearchToolPart(part: ToolMessagePart) {
  return WEB_SEARCH_TOOL_NAMES.has(getToolName(part));
}

/** The Host's `ask_user_question` tool; its record renders inline, never as process. */
export function isUserQuestionToolPart(part: ToolMessagePart) {
  return getToolName(part) === 'ask_user_question';
}

/** Local edits must be visible even when the completed process disclosure is closed. */
export function isSkillAdaptationToolPart(part: ToolMessagePart) {
  return getToolName(part) === 'adapt_skill';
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
    getToolName(part) === GENERATE_IMAGE_TOOL_NAME &&
    (part.state === 'input-available' ||
      (part.state === 'approval-responded' && part.approval.approved))
  );
}

/** A built-in Agent write whose saved definition is a result worth showing inline. */
export function isAgentMutationToolPart(part: ToolMessagePart) {
  const name = getToolName(part);
  return name === 'agent_create' || name === 'agent_update';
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
