import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import MonitorIcon from '@cherrystudio/app-icons/icons/monitor';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import {
  BackgroundPressExclusion,
  ShimmerText,
  useTactilePress,
  Typography,
} from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { Inline } from '@cherrystudio/ui/layout';
import { pressMotion } from '@cherrystudio/ui/motion';
import { use, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { OpenRemoteSessionSheetContext } from '@/frontend/appShell/navigation/chat';

import {
  DESKTOP_TASK_PIP_STATUS_KEYS,
  useLiveRemoteSessionPreview,
  useRecoveredRemoteDispatch,
} from './desktopTaskPipHooks';
import { buildDesktopTaskPipViewModel, type DesktopTaskPipViewModel } from './desktopTaskPipModel';
import { GenericToolPart } from './GenericToolPart';
import type { ToolMessagePart } from './toolPartState';

const CARD_BASE_CLASS =
  'gap-1 overflow-hidden rounded-2xl border-continuous border border-border px-3.5 py-3';

export function DesktopTaskPipPart({ part }: { part: ToolMessagePart }) {
  return part.state === 'output-available' ? (
    <DesktopTaskPip input={part.input} output={part.output} />
  ) : (
    <GenericToolPart part={part} />
  );
}

function DispatchRowStatus({
  canOpen,
  state,
  status,
}: {
  canOpen: boolean;
  state: DesktopTaskPipViewModel['state'];
  status: string;
}) {
  return (
    <Inline gap="tight" size="fixed">
      {state === 'running' ? (
        <ShimmerText className="font-medium text-xs" numberOfLines={1}>
          {status}
        </ShimmerText>
      ) : state === 'awaiting-approval' || state === 'pending-confirm' ? (
        <>
          <View className="size-1.5 shrink-0 rounded-full bg-warning" />
          <Typography.Caption emphasis="medium" tone="warning" numberOfLines={1}>
            {status}
          </Typography.Caption>
        </>
      ) : state === 'completed' ? (
        <>
          <CheckIcon className="size-3.5 shrink-0 text-success" />
          <Typography.Caption numberOfLines={1}>{status}</Typography.Caption>
        </>
      ) : state === 'failed' ? (
        <>
          <TriangleAlertIcon className="size-3.5 shrink-0 text-destructive" />
          <Typography.Caption emphasis="medium" tone="destructive" numberOfLines={1}>
            {status}
          </Typography.Caption>
        </>
      ) : (
        <Typography.Caption tone="subtle" numberOfLines={1}>
          {status}
        </Typography.Caption>
      )}
      {canOpen ? <ChevronRightIcon className="size-3.5 shrink-0 text-foreground-tertiary" /> : null}
    </Inline>
  );
}

function DesktopTaskPip({ input, output }: { input: unknown; output: unknown }) {
  const { t } = useTranslation();
  const openSheet = use(OpenRemoteSessionSheetContext);
  const { animatedStyle, handlePressIn, handlePressOut } = useTactilePress({
    scaleTo: pressMotion.subtleScale,
  });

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
  const canOpen = Boolean(openSheet && target);
  const metadata = [connection, view.agentName, workspace].filter(Boolean).join(' · ');

  const content = (
    <>
      <Inline gap="control" justify="between">
        <Inline gap="compact" size="remaining">
          <MonitorIcon className="size-4 shrink-0 text-muted-foreground" />
          <Typography.Compact emphasis="medium" fit="remaining" numberOfLines={1}>
            {title}
          </Typography.Compact>
        </Inline>
        <DispatchRowStatus canOpen={canOpen} state={view.state} status={status} />
      </Inline>
      <View className="pl-6">
        {awaitingApproval && view.pendingApprovalTitle ? (
          <Typography.Caption emphasis="medium" tone="warning" numberOfLines={1}>
            {t('desktopDispatch.pip.pendingApproval', { title: view.pendingApprovalTitle })}
          </Typography.Caption>
        ) : (
          <Typography.Caption tone="subtle" numberOfLines={1}>
            {metadata}
          </Typography.Caption>
        )}
      </View>
    </>
  );

  if (!openSheet || !target) {
    return <View className={`${CARD_BASE_CLASS} bg-card`}>{content}</View>;
  }

  const action = t(
    awaitingApproval ? 'desktopDispatch.pip.openToResolve' : 'desktopDispatch.pip.openSession',
  );

  return (
    <BackgroundPressExclusion>
      <Pressable
        accessibilityLabel={[
          action,
          title,
          connection,
          status,
          attachments,
          view.pendingApprovalTitle,
        ]
          .filter(Boolean)
          .join(', ')}
        accessibilityRole="button"
        onPress={() => {
          haptics.light();
          openSheet(target);
        }}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        testID="desktop-task-pip-card"
      >
        {({ pressed }) => (
          <Animated.View
            className={`${CARD_BASE_CLASS} ${pressed ? 'bg-secondary' : 'bg-card'}`}
            style={animatedStyle}
          >
            {content}
          </Animated.View>
        )}
      </Pressable>
    </BackgroundPressExclusion>
  );
}
