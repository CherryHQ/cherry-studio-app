import type { RemoteSessionSheetTarget } from '@/frontend/appShell/navigation/chat';
import type { MessageListItem } from '@/frontend/components/Message';
import {
  buildDesktopTaskPipViewModel,
  isDesktopDispatchToolPart,
  isToolMessagePart,
  type DesktopTaskPipViewModel,
} from '@/frontend/components/Message/desktopTaskPip';
import type {
  AgentSessionResourceDispatch,
  AgentSessionResources,
} from '@/shared/data/api/schemas/agentSessionMessages';
import { readCherryMeta } from '@/shared/data/types/uiParts';
import { desktopTaskPipTargetKey } from '@/shared/utils/desktopTaskPipModel';

export type ChatArtifactsRemoteSession = AgentSessionResourceDispatch & {
  key: string;
  view: DesktopTaskPipViewModel;
};

const STATE_PRIORITY: Record<DesktopTaskPipViewModel['state'], number> = {
  'awaiting-approval': 0,
  'pending-confirm': 1,
  running: 2,
  dispatched: 3,
  failed: 4,
  completed: 5,
  offline: 6,
};

export function isRemoteDispatchActive(state: DesktopTaskPipViewModel['state']) {
  return state === 'running' || state === 'awaiting-approval' || state === 'pending-confirm';
}

/** Floating quick-bar buttons show only live in-progress work, never stale unconfirmed receipts. */
export function isRemoteDispatchQuickBarActive(view: DesktopTaskPipViewModel) {
  if (view.state === 'running' || view.state === 'awaiting-approval') return true;
  return view.state === 'pending-confirm' && view.isLive;
}

export function areStringListsEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function isSameDesktopTaskView(
  left: DesktopTaskPipViewModel,
  right: DesktopTaskPipViewModel,
): boolean {
  return (
    left.state === right.state &&
    left.isLive === right.isLive &&
    left.canOpenModal === right.canOpenModal &&
    left.title === right.title &&
    left.connectionId === right.connectionId &&
    left.connectionName === right.connectionName &&
    left.agentId === right.agentId &&
    left.agentName === right.agentName &&
    left.agentEmoji === right.agentEmoji &&
    left.agentAvatar?.mediaType === right.agentAvatar?.mediaType &&
    left.agentAvatar?.lightDigest === right.agentAvatar?.lightDigest &&
    left.agentAvatar?.darkDigest === right.agentAvatar?.darkDigest &&
    left.workspaceKind === right.workspaceKind &&
    left.workspaceName === right.workspaceName &&
    left.errorCode === right.errorCode &&
    left.sessionId === right.sessionId &&
    left.draftId === right.draftId &&
    left.operationId === right.operationId &&
    left.attachmentCount === right.attachmentCount &&
    left.pendingApprovalTitle === right.pendingApprovalTitle
  );
}

export function areDesktopTaskViewsEqual(
  left: readonly DesktopTaskPipViewModel[],
  right: readonly DesktopTaskPipViewModel[],
): boolean {
  return (
    left.length === right.length &&
    left.every((view, index) => isSameDesktopTaskView(view, right[index]!))
  );
}

/** Keeps blocked approvals first while preserving newest-first order within each state. */
export function sortDesktopTaskPipViews(
  views: readonly DesktopTaskPipViewModel[],
): DesktopTaskPipViewModel[] {
  return [...views].sort((left, right) => STATE_PRIORITY[left.state] - STATE_PRIORITY[right.state]);
}

export function desktopTaskSheetTarget(
  view: DesktopTaskPipViewModel,
): RemoteSessionSheetTarget | undefined {
  if (!view.canOpenModal || !view.connectionId) return undefined;
  if (view.sessionId) {
    return {
      connectionId: view.connectionId,
      agentId: view.agentId,
      sessionId: view.sessionId,
    };
  }
  if (view.draftId) {
    return {
      connectionId: view.connectionId,
      agentId: view.agentId,
      draftId: view.draftId,
      operationId: view.operationId,
    };
  }
  return undefined;
}

/** Live rows arrive in transcript order. The persisted resource lists are already newest-first. */
export function reconcileChatArtifactsDrawer(
  persisted: AgentSessionResources | undefined,
  messages: readonly MessageListItem[],
) {
  const remoteSessions = new Map<string, ChatArtifactsRemoteSession>();
  const fileEntryIds = new Set<string>();

  const addDispatch = (dispatch: AgentSessionResourceDispatch) => {
    const view = buildDesktopTaskPipViewModel(dispatch);
    const key = desktopTaskPipTargetKey(view);
    if (key && !remoteSessions.has(key)) remoteSessions.set(key, { ...dispatch, key, view });
  };

  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    const parts = message.data.parts;
    if (message.role !== 'assistant' || !parts) continue;
    for (let j = parts.length - 1; j >= 0; j--) {
      const part = parts[j];
      if (part.type === 'file') {
        const id = readCherryMeta(part)?.fileEntryId;
        if (id) fileEntryIds.add(id);
      } else if (isToolMessagePart(part) && isDesktopDispatchToolPart(part)) {
        addDispatch({
          messageId: message.id,
          toolCallId: part.toolCallId,
          input: part.input,
          output: part.state === 'output-available' ? part.output : undefined,
        });
      }
    }
  }
  for (const dispatch of persisted?.dispatches ?? []) addDispatch(dispatch);
  for (const file of persisted?.files ?? []) fileEntryIds.add(file.fileEntryId);

  return {
    remoteSessions: [...remoteSessions.values()],
    fileEntryIds: [...fileEntryIds],
  };
}
