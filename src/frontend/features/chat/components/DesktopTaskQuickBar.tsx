import { TaskCard, type TaskAvatarDockItem } from '@cherrystudio/ui/components';
import { memo, use, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { OpenRemoteSessionSheetContext } from '@/frontend/appShell/navigation/chat';
import { AgentAvatar } from '@/frontend/components/Avatar';
import {
  DESKTOP_TASK_PIP_STATUS_KEYS,
  type DesktopTaskPipViewModel,
  type MessageListItem,
  useDesktopAgentAvatarUris,
} from '@/frontend/components/Message';
import { desktopTaskPipTargetKey } from '@/shared/utils/desktopTaskPipModel';

import {
  useSessionDesktopTasks,
  useSharedSessionDesktopTasks,
} from '../hooks/useSessionDesktopTasks';
import {
  desktopTaskSheetTarget,
  isRemoteDispatchQuickBarActive,
} from '../utils/sessionDesktopDispatches';

const EMPTY_MESSAGES: readonly MessageListItem[] = [];

const DesktopTaskQuickBarContent = memo(function DesktopTaskQuickBarContent({
  sessions,
}: {
  sessions: readonly DesktopTaskPipViewModel[];
}) {
  const { t } = useTranslation();
  const openSheet = use(OpenRemoteSessionSheetContext);

  const activeEntries = useMemo(() => {
    const entries: {
      key: string;
      target: NonNullable<ReturnType<typeof desktopTaskSheetTarget>>;
      view: DesktopTaskPipViewModel;
    }[] = [];
    for (const view of sessions) {
      if (!isRemoteDispatchQuickBarActive(view)) continue;
      const key = desktopTaskPipTargetKey(view);
      const target = desktopTaskSheetTarget(view);
      if (!key || !target) continue;
      entries.push({ key, target, view });
    }
    return entries;
  }, [sessions]);

  const avatarTargets = useMemo(
    () =>
      activeEntries.map(({ view }) => ({
        connectionId: view.connectionId,
        agentAvatar: view.agentAvatar,
      })),
    [activeEntries],
  );
  const avatarUris = useDesktopAgentAvatarUris(avatarTargets);

  const items = useMemo<TaskAvatarDockItem[]>(() => {
    if (!openSheet) return [];
    return activeEntries.map(({ key, target, view }, index) => {
      const title = view.title ?? t('desktopDispatch.tool.dispatchTask');
      const connection = view.connectionName ?? t('desktopDispatch.pip.desktop');
      const status = t(DESKTOP_TASK_PIP_STATUS_KEYS[view.state]);
      const awaitingApproval =
        view.state === 'awaiting-approval' || view.state === 'pending-confirm';
      const avatarUri = avatarUris[index];
      const emoji = view.agentEmoji?.trim() || undefined;
      const hasRenderableAvatar = Boolean(avatarUri || emoji);

      return {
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
        avatarKey: hasRenderableAvatar
          ? `${avatarUri ?? ''}|${emoji ?? ''}|${view.agentName ?? connection}`
          : '',
        renderAvatar: hasRenderableAvatar
          ? (size) => (
              <AgentAvatar
                emoji={emoji}
                name={view.agentName ?? connection}
                size={size}
                uri={avatarUri}
              />
            )
          : undefined,
        state: awaitingApproval ? 'attention' : 'running',
        onPress: () => openSheet(target),
        testID: `desktop-task-avatar-${key}`,
      };
    });
  }, [activeEntries, avatarUris, openSheet, t]);

  if (!openSheet) return null;

  return (
    <TaskCard.AvatarDock
      accessibilityLabel={t('desktopDispatch.pip.quickBarLabel')}
      items={items}
      testID="desktop-task-quick-bar"
    />
  );
});

function StandaloneDesktopTaskQuickBar({
  messages,
  sessionId,
}: {
  messages: readonly MessageListItem[];
  sessionId: string;
}) {
  const { sessions } = useSessionDesktopTasks(sessionId, messages);
  return <DesktopTaskQuickBarContent sessions={sessions} />;
}

/**
 * Displays floating circular Agent buttons for live active desktop tasks inside `ComposerDock`'s
 * `floatingAccessory` slot (no horizontal bar background, sharing the composer's sticky transform).
 */
export const DesktopTaskQuickBar = memo(function DesktopTaskQuickBar({
  messages = EMPTY_MESSAGES,
  sessionId,
}: {
  messages?: readonly MessageListItem[];
  sessionId: string;
}) {
  const shared = useSharedSessionDesktopTasks(sessionId);
  if (shared) {
    return <DesktopTaskQuickBarContent sessions={shared.sessions} />;
  }
  return <StandaloneDesktopTaskQuickBar messages={messages} sessionId={sessionId} />;
});
