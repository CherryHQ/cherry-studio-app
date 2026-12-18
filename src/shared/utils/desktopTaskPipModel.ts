import type {
  RemoteAgentAvatar,
  RemoteDispatchReceipt,
  RemoteSessionLivePreview,
} from '@/shared/contracts/remoteAgent';
import {
  DesktopDispatchApprovalInputSchema,
  DesktopDispatchResultSchema,
  type DesktopDispatchResult,
} from '@/shared/data/types/desktopDispatchTool';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export type DesktopTaskPipViewModel = {
  state:
    | 'running'
    | 'awaiting-approval'
    | 'completed'
    | 'failed'
    | 'offline'
    | 'pending-confirm'
    | 'dispatched';
  title?: string;
  connectionId?: string;
  connectionName?: string;
  agentId?: string;
  agentName?: string;
  agentEmoji?: string;
  agentAvatar?: RemoteAgentAvatar;
  workspaceKind?: 'registered' | 'system';
  workspaceName?: string;
  errorCode?: string;
  sessionId?: string;
  draftId?: string;
  operationId?: string;
  attachmentCount: number;
  pendingApprovalTitle?: string;
  /** True when backed by live remote session or dispatch tracking rather than a historical receipt alone. */
  isLive: boolean;
  canOpenModal: boolean;
};

/** Suppress opaque fallback IDs when a target's display name was not resolved. */
export function readableDesktopTargetName(
  name: string | undefined,
  id: string | undefined,
): string | undefined {
  const trimmed = name?.trim();
  if (!trimmed) return undefined;
  if (id && trimmed === id.trim()) return undefined;
  return trimmed;
}

function resolveState(
  status: DesktopDispatchResult['status'] | undefined,
  live?: RemoteSessionLivePreview,
): DesktopTaskPipViewModel['state'] {
  if (
    live?.connectionStatus === 'offline' ||
    live?.connectionStatus === 'suspended' ||
    status === 'desktop_offline'
  )
    return 'offline';
  if (status === 'rejected') return 'failed';
  if (live?.pendingInteraction) return 'awaiting-approval';
  switch (live?.executionState) {
    case 'awaiting-approval':
      return 'awaiting-approval';
    case 'pending-confirm':
      return 'pending-confirm';
    case 'running':
    case 'finalizing':
      return 'running';
    case 'completed':
      return 'completed';
    case 'failed':
    case 'cancelled':
    case 'interrupted':
      return 'failed';
  }
  if (status === 'pending_confirmation') return 'pending-confirm';
  return status === 'dispatched' ? 'dispatched' : 'running';
}

function nonBlankText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

export function buildDesktopTaskPipViewModel({
  input,
  output,
  livePreview,
  recoveredDispatch,
}: {
  input?: unknown;
  output?: unknown;
  livePreview?: RemoteSessionLivePreview;
  recoveredDispatch?: RemoteDispatchReceipt;
}): DesktopTaskPipViewModel {
  const result = DesktopDispatchResultSchema.safeParse(output).data;
  const approval = DesktopDispatchApprovalInputSchema.safeParse(input).data;
  const dispatch = result ?? approval;
  // Streaming tool arguments may still have their wire names or incomplete fields.
  const loose = isRecord(input) ? input : {};
  const workspace = isRecord(loose.workspace) ? loose.workspace : {};
  const connectionId =
    dispatch?.connectionId ?? nonBlankText(loose.connectionId ?? loose.connection_id);
  const sessionId = result?.sessionId ?? recoveredDispatch?.sessionId;
  const recoveredStatus = recoveredDispatch?.status;
  const status =
    recoveredStatus === 'applied'
      ? 'dispatched'
      : recoveredStatus === 'rejected' || recoveredStatus === 'interrupted'
        ? 'rejected'
        : (result?.status ?? (output !== undefined ? 'rejected' : undefined));
  const looseAttachments = loose.attachments ?? loose.file_entry_ids;
  const agentId = dispatch?.agentId ?? nonBlankText(loose.agentId ?? loose.agent_id);
  const workspaceKind =
    dispatch?.workspace.kind ??
    (workspace.kind === 'system' || workspace.kind === 'registered' ? workspace.kind : undefined);
  const workspaceId =
    dispatch?.workspace.kind === 'registered' ? dispatch.workspace.id : nonBlankText(workspace.id);
  const rawErrorCode =
    recoveredDispatch?.error ??
    result?.error ??
    (isRecord(output) ? nonBlankText(output.error) : undefined);

  return {
    state: resolveState(status, livePreview),
    title: nonBlankText(livePreview?.sessionTitle) ?? dispatch?.title ?? nonBlankText(loose.title),
    connectionId,
    connectionName: readableDesktopTargetName(
      dispatch?.connectionName ?? nonBlankText(loose.connectionName),
      connectionId,
    ),
    agentId,
    agentName: readableDesktopTargetName(
      dispatch?.agentName ?? nonBlankText(loose.agentName),
      agentId,
    ),
    agentEmoji: dispatch?.agentEmoji ?? nonBlankText(loose.agentEmoji),
    agentAvatar: dispatch?.agentAvatar,
    workspaceKind,
    workspaceName:
      workspaceKind === 'system'
        ? undefined
        : readableDesktopTargetName(
            dispatch?.workspaceName ?? nonBlankText(loose.workspaceName),
            workspaceId,
          ),
    errorCode: rawErrorCode,
    sessionId,
    draftId: result?.draftId,
    operationId: result?.operationId,
    attachmentCount:
      dispatch?.attachments.length ??
      (Array.isArray(looseAttachments) ? looseAttachments.length : 0),
    pendingApprovalTitle: nonBlankText(livePreview?.pendingInteraction?.title),
    isLive: Boolean(livePreview || recoveredDispatch),
    canOpenModal: Boolean(
      connectionId &&
      status !== 'rejected' &&
      (sessionId || (result?.draftId && status === 'pending_confirmation')),
    ),
  };
}

/** The same desktop target can be mentioned by multiple tool calls. */
export function desktopTaskPipTargetKey(view: DesktopTaskPipViewModel): string | undefined {
  if (!view.canOpenModal || !view.connectionId) return undefined;
  if (view.sessionId) return `session:${view.connectionId}:${view.sessionId}`;
  if (view.draftId) return `draft:${view.connectionId}:${view.draftId}:${view.operationId ?? ''}`;
}
