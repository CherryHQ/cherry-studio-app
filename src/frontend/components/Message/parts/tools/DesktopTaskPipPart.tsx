import { TaskCard, type TaskCardProps } from '@cherrystudio/ui/components';
import { use, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { OpenRemoteSessionSheetContext } from '@/frontend/appShell/navigation/chat';

import {
  DESKTOP_TASK_PIP_STATUS_KEYS,
  useLiveRemoteSessionPreview,
  useRecoveredRemoteDispatch,
} from './desktopTaskPipHooks';
import { buildDesktopTaskPipViewModel, type DesktopTaskPipViewModel } from './desktopTaskPipModel';
import { GenericToolPart } from './GenericToolPart';
import type { ToolMessagePart } from './toolPartState';

export function DesktopTaskPipPart({ part }: { part: ToolMessagePart }) {
  return part.state === 'output-available' ? (
    <DesktopTaskPip input={part.input} output={part.output} />
  ) : (
    <GenericToolPart part={part} />
  );
}

const receiptStates = {
  running: 'running',
  completed: 'completed',
  failed: 'failed',
  'awaiting-approval': 'attention',
  'pending-confirm': 'attention',
  offline: 'neutral',
  dispatched: 'neutral',
} satisfies Record<DesktopTaskPipViewModel['state'], TaskCardProps['state']>;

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

  const metadata = [connection, view.agentName, workspace].filter(Boolean).join(' · ');

  return (
    <TaskCard
      title={title}
      status={status}
      state={receiptStates[view.state]}
      metadata={metadata}
      notice={
        awaitingApproval && view.pendingApprovalTitle
          ? t('desktopDispatch.pip.pendingApproval', { title: view.pendingApprovalTitle })
          : undefined
      }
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
