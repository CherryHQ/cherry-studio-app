import { TaskCard, type TaskCardProps } from '@cherrystudio/ui/components';
import { use, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { OpenRemoteSessionSheetContext } from '@/frontend/appShell/navigation/chat';
import { AgentAvatar } from '@/frontend/components/Avatar';
import { readCherryMeta } from '@/shared/data/types/uiParts';

import {
  DESKTOP_TASK_CARD_STATES,
  DESKTOP_TASK_PIP_STATUS_KEYS,
  useDesktopAgentAvatarUri,
  useLiveRemoteSessionPreview,
  useRecoveredRemoteDispatch,
} from './desktopTaskPipHooks';
import { buildDesktopTaskPipViewModel, type DesktopTaskPipViewModel } from './desktopTaskPipModel';
import type { ToolMessagePart } from './toolPartState';

export function DesktopTaskPipPart({ part }: { part: ToolMessagePart }) {
  return part.state === 'output-available' ? (
    <DesktopTaskPip input={part.input} output={part.output} />
  ) : (
    <PendingDesktopTaskPip part={part} />
  );
}

const DISPATCH_ERROR_KEYS: Record<string, string> = {
  ATTACHMENT_UNAVAILABLE: 'desktopDispatch.pip.error.attachmentUnavailable',
  DESKTOP_NOT_PAIRED: 'desktopDispatch.pip.error.notPaired',
  DESKTOP_TIMEOUT: 'desktopDispatch.pip.error.timeout',
  REMOTE_TEXT_TOO_LONG: 'desktopDispatch.pip.error.textTooLong',
};

function useDesktopAvatarRenderer(view: DesktopTaskPipViewModel, fallbackName: string) {
  const avatarUri = useDesktopAgentAvatarUri(view.connectionId, view.agentAvatar);
  const hasAgentIdentity = Boolean(view.agentAvatar || view.agentEmoji || view.agentName);
  if (!hasAgentIdentity) return undefined;
  return (size: number) => (
    <AgentAvatar
      emoji={view.agentEmoji}
      name={view.agentName ?? fallbackName}
      size={size}
      uri={avatarUri}
    />
  );
}

function PendingDesktopTaskPip({ part }: { part: ToolMessagePart }) {
  const { t } = useTranslation();
  const view = useMemo(() => buildDesktopTaskPipViewModel({ input: part.input }), [part.input]);
  const title = view.title ?? t('desktopDispatch.tool.dispatchTask');
  const connection = view.connectionName ?? t('desktopDispatch.pip.desktop');
  const workspace =
    view.workspaceKind === 'system'
      ? t('desktopDispatch.workspace.systemDefault')
      : view.workspaceName;
  const metadata = [connection, view.agentName, workspace].filter(Boolean).join(' · ');
  const renderAvatar = useDesktopAvatarRenderer(view, connection);

  const isSettledByApp = readCherryMeta(part)?.settledByApp === true;
  let state: TaskCardProps['state'] = 'running';
  let status = t('desktopDispatch.pip.status.pending-confirm');
  let notice: string | undefined;
  if (part.state === 'approval-requested') {
    state = 'attention';
    status = t('desktopDispatch.pip.status.awaiting-approval');
  } else if (
    part.state === 'output-denied' ||
    (part.state === 'approval-responded' && !part.approval.approved)
  ) {
    state = 'neutral';
    status = t('desktopDispatch.pip.status.denied');
  } else if (part.state === 'output-error' && isSettledByApp) {
    state = 'neutral';
    status = t('chat.tool.unfinished');
    notice = t('chat.tool.unfinishedDetail');
  } else if (part.state === 'output-error') {
    state = 'failed';
    status = t('desktopDispatch.pip.status.failed');
  } else if (part.state === 'input-streaming') {
    status = t('chat.tool.preparingInput');
  }

  return (
    <TaskCard
      metadata={metadata}
      notice={notice}
      renderAvatar={renderAvatar}
      state={state}
      status={status}
      title={title}
    />
  );
}

function DesktopTaskPip({ input, output }: { input: unknown; output: unknown }) {
  const { t } = useTranslation();
  const openSheet = use(OpenRemoteSessionSheetContext);
  const receipt = useMemo(() => buildDesktopTaskPipViewModel({ input, output }), [input, output]);
  const { connectionId, agentId, draftId, operationId } = receipt;
  const recoveredDispatch = useRecoveredRemoteDispatch(
    receipt.state === 'pending-confirm' && !receipt.sessionId ? connectionId : undefined,
    draftId,
    operationId,
  );
  const sessionId = receipt.sessionId ?? recoveredDispatch?.sessionId;
  const livePreview = useLiveRemoteSessionPreview(connectionId, sessionId);
  const view =
    recoveredDispatch || livePreview
      ? buildDesktopTaskPipViewModel({ input, output, livePreview, recoveredDispatch })
      : receipt;

  const title = view.title ?? t('desktopDispatch.tool.dispatchTask');
  const connection = view.connectionName ?? t('desktopDispatch.pip.desktop');
  const status = t(DESKTOP_TASK_PIP_STATUS_KEYS[view.state]);
  const awaitingApproval = view.state === 'awaiting-approval';
  const workspace =
    view.workspaceKind === 'system'
      ? t('desktopDispatch.workspace.systemDefault')
      : view.workspaceName;
  const attachments = view.attachmentCount
    ? t('desktopDispatch.pip.attachments', { count: view.attachmentCount })
    : undefined;
  const target =
    view.canOpenModal && connectionId
      ? sessionId
        ? { connectionId, agentId, sessionId }
        : draftId
          ? { connectionId, agentId, draftId, operationId }
          : undefined
      : undefined;

  const metadata = [connection, view.agentName, workspace, attachments].filter(Boolean).join(' · ');
  const renderAvatar = useDesktopAvatarRenderer(view, connection);
  const failureNotice =
    view.state === 'failed' && (view.errorCode || !view.canOpenModal)
      ? t(
          (view.errorCode && DISPATCH_ERROR_KEYS[view.errorCode]) ||
            'desktopDispatch.pip.error.failed',
        )
      : undefined;
  const notice = awaitingApproval
    ? view.pendingApprovalTitle
      ? t('desktopDispatch.pip.pendingApproval', { title: view.pendingApprovalTitle })
      : undefined
    : failureNotice;

  return (
    <TaskCard
      metadata={metadata}
      notice={notice}
      renderAvatar={renderAvatar}
      state={DESKTOP_TASK_CARD_STATES[view.state]}
      status={status}
      title={title}
      action={
        openSheet && target
          ? {
              testID: 'desktop-task-pip-card',
              accessibilityLabel: [
                t(
                  awaitingApproval
                    ? 'desktopDispatch.pip.openToResolve'
                    : 'desktopDispatch.pip.openSession',
                ),
                title,
                connection,
                status,
                attachments,
                view.pendingApprovalTitle,
              ]
                .filter(Boolean)
                .join(', '),
              onPress: () => openSheet(target),
            }
          : undefined
      }
    />
  );
}
