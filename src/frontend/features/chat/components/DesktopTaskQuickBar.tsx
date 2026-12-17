import { TaskCard, type TaskCardProps } from '@cherrystudio/ui/components';
import { memo, use, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { OpenRemoteSessionSheetContext } from '@/frontend/appShell/navigation/chat';
import {
  DESKTOP_TASK_PIP_STATUS_KEYS,
  type DesktopTaskPipViewModel,
  type MessageListItem,
} from '@/frontend/components/Message';
import { desktopTaskPipTargetKey } from '@/shared/utils/desktopTaskPipModel';

import { useSessionDesktopTasks } from '../hooks/useSessionDesktopTasks';
import {
  desktopTaskSheetTarget,
  isRemoteDispatchActive,
  isRemoteDispatchTerminal,
} from '../utils/sessionDesktopDispatches';

type TrackerState = {
  sessionId: string;
  seeded: boolean;
  initialKeys: ReadonlySet<string>;
  tracked: ReadonlySet<string>;
  dismissed: ReadonlySet<string>;
};

const PILL_STATES = {
  running: 'running',
  completed: 'completed',
  failed: 'failed',
  'awaiting-approval': 'attention',
  'pending-confirm': 'attention',
  offline: 'neutral',
  dispatched: 'neutral',
} satisfies Record<DesktopTaskPipViewModel['state'], TaskCardProps['state']>;

function createTracker(
  sessionId: string,
  seeded: boolean,
  sessions: readonly DesktopTaskPipViewModel[],
): TrackerState {
  const initialKeys = new Set<string>();
  const tracked = new Set<string>();
  for (const view of sessions) {
    const key = desktopTaskPipTargetKey(view);
    if (!key) continue;
    if (seeded) initialKeys.add(key);
    if (isRemoteDispatchActive(view.state)) tracked.add(key);
  }
  return { sessionId, seeded, initialKeys, tracked, dismissed: new Set() };
}

/**
 * Keeps active desktop tasks and recently finished dispatches one tap above the composer so the
 * user can keep chatting on mobile without losing track of remote approvals or completion.
 */
export const DesktopTaskQuickBar = memo(function DesktopTaskQuickBar({
  messages,
  sessionId,
}: {
  messages: readonly MessageListItem[];
  sessionId: string;
}) {
  const { t } = useTranslation();
  const openSheet = use(OpenRemoteSessionSheetContext);
  const { isPending, sessions } = useSessionDesktopTasks(sessionId, messages);
  const [tracker, setTracker] = useState<TrackerState>(() =>
    createTracker(sessionId, !isPending, sessions),
  );

  let current = tracker;
  if (tracker.sessionId !== sessionId) {
    current = createTracker(sessionId, !isPending, sessions);
    setTracker(current);
  } else if (!tracker.seeded && !isPending) {
    const initialKeys = new Set<string>();
    const tracked = new Set(tracker.tracked);
    for (const view of sessions) {
      const key = desktopTaskPipTargetKey(view);
      if (!key) continue;
      initialKeys.add(key);
      if (isRemoteDispatchActive(view.state)) tracked.add(key);
    }
    current = { ...tracker, seeded: true, initialKeys, tracked };
    setTracker(current);
  } else {
    let nextTracked: Set<string> | undefined;
    let nextDismissed: Set<string> | undefined;
    for (const view of sessions) {
      const key = desktopTaskPipTargetKey(view);
      if (!key) continue;
      const active = isRemoteDispatchActive(view.state);
      const isFresh = current.seeded && !current.initialKeys.has(key);
      if ((active || isFresh) && !(nextTracked ?? current.tracked).has(key)) {
        nextTracked ??= new Set(current.tracked);
        nextTracked.add(key);
      }
      if (active && (nextDismissed ?? current.dismissed).has(key)) {
        nextDismissed ??= new Set(current.dismissed);
        nextDismissed.delete(key);
      }
    }
    if (nextTracked || nextDismissed) {
      current = {
        ...current,
        tracked: nextTracked ?? current.tracked,
        dismissed: nextDismissed ?? current.dismissed,
      };
      setTracker(current);
    }
  }

  const dismissKey = (key: string) => {
    setTracker((previous) => {
      if (previous.dismissed.has(key)) return previous;
      const dismissed = new Set(previous.dismissed);
      dismissed.add(key);
      return { ...previous, dismissed };
    });
  };

  if (!openSheet) return null;

  const visible = sessions.flatMap((view) => {
    const key = desktopTaskPipTargetKey(view);
    const target = desktopTaskSheetTarget(view);
    if (!key || !target) return [];
    const active = isRemoteDispatchActive(view.state);
    if (!active && (!current.tracked.has(key) || current.dismissed.has(key))) return [];
    return [{ active, key, target, view }];
  });

  if (visible.length === 0) return null;

  return (
    <TaskCard.Strip
      accessibilityLabel={t('desktopDispatch.pip.quickBarLabel')}
      testID="desktop-task-quick-bar"
    >
      {visible.map(({ active, key, target, view }) => {
        const title = view.title ?? t('desktopDispatch.tool.dispatchTask');
        const status = t(DESKTOP_TASK_PIP_STATUS_KEYS[view.state]);
        const awaitingApproval = view.state === 'awaiting-approval';
        const autoDismissOnOpen = isRemoteDispatchTerminal(view.state) || view.state === 'offline';

        return (
          <TaskCard.Pill
            key={key}
            accessibilityLabel={[
              t(
                awaitingApproval
                  ? 'desktopDispatch.pip.openToResolve'
                  : 'desktopDispatch.pip.openSession',
              ),
              title,
              status,
            ].join(', ')}
            dismiss={
              active
                ? undefined
                : {
                    accessibilityLabel: t('desktopDispatch.pip.dismiss'),
                    onPress: () => dismissKey(key),
                    testID: `desktop-task-pill-dismiss-${key}`,
                  }
            }
            onPress={() => {
              if (autoDismissOnOpen) dismissKey(key);
              openSheet(target);
            }}
            state={PILL_STATES[view.state]}
            status={status}
            testID={`desktop-task-pill-${key}`}
            title={title}
          />
        );
      })}
    </TaskCard.Strip>
  );
});
