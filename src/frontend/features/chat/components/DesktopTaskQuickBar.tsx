import { TaskCard, type TaskAvatarDockItem } from '@cherrystudio/ui/components';
import { memo, use } from 'react';
import { useTranslation } from 'react-i18next';
import type { SharedValue } from 'react-native-reanimated';

import { OpenRemoteSessionSheetContext } from '@/frontend/appShell/navigation/chat';
import { AgentAvatar } from '@/frontend/components/Avatar';
import {
  DESKTOP_TASK_PIP_STATUS_KEYS,
  type DesktopTaskPipViewModel,
  type MessageListItem,
  useDesktopAgentAvatarUri,
} from '@/frontend/components/Message';
import { desktopTaskPipTargetKey } from '@/shared/utils/desktopTaskPipModel';

import { useSessionDesktopTasks } from '../hooks/useSessionDesktopTasks';
import { desktopTaskSheetTarget, isRemoteDispatchActive } from '../utils/sessionDesktopDispatches';

function ActiveDesktopAvatar({
  fallbackName,
  size,
  view,
}: {
  fallbackName: string;
  size: number;
  view: DesktopTaskPipViewModel;
}) {
  const avatarUri = useDesktopAgentAvatarUri(view.connectionId, view.agentAvatar);
  return (
    <AgentAvatar
      emoji={view.agentEmoji}
      name={view.agentName ?? fallbackName}
      size={size}
      uri={avatarUri}
    />
  );
}

/**
 * Displays floating circular Agent buttons for active desktop tasks directly above the composer
 * without adding a horizontal background strip. Finished buttons drop downward behind the composer.
 */
export const DesktopTaskQuickBar = memo(function DesktopTaskQuickBar({
  bottomAccessoryHeight,
  messages,
  sessionId,
}: {
  bottomAccessoryHeight?: SharedValue<number>;
  messages: readonly MessageListItem[];
  sessionId: string;
}) {
  const { t } = useTranslation();
  const openSheet = use(OpenRemoteSessionSheetContext);
  const { sessions } = useSessionDesktopTasks(sessionId, messages);

  if (!openSheet) return null;

  const items: TaskAvatarDockItem[] = [];
  for (const view of sessions) {
    if (!isRemoteDispatchActive(view.state)) continue;
    const key = desktopTaskPipTargetKey(view);
    const target = desktopTaskSheetTarget(view);
    if (!key || !target) continue;

    const title = view.title ?? t('desktopDispatch.tool.dispatchTask');
    const connection = view.connectionName ?? t('desktopDispatch.pip.desktop');
    const status = t(DESKTOP_TASK_PIP_STATUS_KEYS[view.state]);
    const awaitingApproval = view.state === 'awaiting-approval' || view.state === 'pending-confirm';
    const hasAgentIdentity = Boolean(view.agentAvatar || view.agentEmoji || view.agentName);

    items.push({
      id: key,
      accessibilityLabel: [
        t(
          awaitingApproval
            ? 'desktopDispatch.pip.openToResolve'
            : 'desktopDispatch.pip.openSession',
        ),
        title,
        status,
      ].join(', '),
      renderAvatar: hasAgentIdentity
        ? (size) => <ActiveDesktopAvatar fallbackName={connection} size={size} view={view} />
        : undefined,
      state: awaitingApproval ? 'attention' : 'running',
      onPress: () => openSheet(target),
      testID: `desktop-task-avatar-${key}`,
    });
  }

  return (
    <TaskCard.AvatarDock
      accessibilityLabel={t('desktopDispatch.pip.quickBarLabel')}
      bottomAccessoryHeight={bottomAccessoryHeight}
      items={items}
      testID="desktop-task-quick-bar"
    />
  );
});
