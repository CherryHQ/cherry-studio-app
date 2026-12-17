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

export function isRemoteDispatchTerminal(state: DesktopTaskPipViewModel['state']) {
  return state === 'completed' || state === 'failed';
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
  const liveKeys = new Set<string>();
  const persistedKeys = new Set<string>();

  const addDispatch = (dispatch: AgentSessionResourceDispatch, source: 'live' | 'persisted') => {
    const view = buildDesktopTaskPipViewModel(dispatch);
    const key = desktopTaskPipTargetKey(view);
    if (!key) return;
    if (source === 'live') liveKeys.add(key);
    else persistedKeys.add(key);
    if (!remoteSessions.has(key)) remoteSessions.set(key, { ...dispatch, key, view });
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
        addDispatch(
          {
            messageId: message.id,
            toolCallId: part.toolCallId,
            input: part.input,
            output: part.state === 'output-available' ? part.output : undefined,
          },
          'live',
        );
      }
    }
  }
  for (const dispatch of persisted?.dispatches ?? []) addDispatch(dispatch, 'persisted');
  for (const file of persisted?.files ?? []) fileEntryIds.add(file.fileEntryId);

  return {
    remoteSessions: [...remoteSessions.values()],
    fileEntryIds: [...fileEntryIds],
    liveKeys,
    persistedKeys,
  };
}
