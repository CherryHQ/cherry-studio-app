import { TaskCard } from '@cherrystudio/ui/components';
import { memo, use, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { OpenRemoteSessionSheetContext } from '@/frontend/appShell/navigation/chat';
import {
  DESKTOP_TASK_CARD_STATES,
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

function createTracker(
  sessionId: string,
  hasPersistedResources: boolean,
  liveKeys: ReadonlySet<string>,
  persistedKeys: ReadonlySet<string>,
  sessions: readonly DesktopTaskPipViewModel[],
): TrackerState {
  const tracked = new Set<string>(liveKeys);
  for (const view of sessions) {
    const key = desktopTaskPipTargetKey(view);
    if (key && isRemoteDispatchActive(view.state)) tracked.add(key);
  }
  const initialKeys = new Set<string>();
  if (hasPersistedResources) {
    for (const key of persistedKeys) {
      if (!liveKeys.has(key)) initialKeys.add(key);
    }
  }
  return { sessionId, seeded: hasPersistedResources, initialKeys, tracked, dismissed: new Set() };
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
  const { hasPersistedResources, liveKeys, persistedKeys, sessions } = useSessionDesktopTasks(
    sessionId,
    messages,
  );
  const [tracker, setTracker] = useState<TrackerState>(() =>
    createTracker(sessionId, hasPersistedResources, liveKeys, persistedKeys, sessions),
  );

  let current = tracker;
  if (tracker.sessionId !== sessionId) {
    current = createTracker(sessionId, hasPersistedResources, liveKeys, persistedKeys, sessions);
    setTracker(current);
  } else {
    let nextSeeded = current.seeded;
    let nextInitialKeys: Set<string> | undefined;
    let nextTracked: Set<string> | undefined;
    let nextDismissed: Set<string> | undefined;

    for (const key of liveKeys) {
      if (!(nextTracked ?? current.tracked).has(key)) {
        nextTracked ??= new Set(current.tracked);
        nextTracked.add(key);
      }
    }

    if (!current.seeded && hasPersistedResources) {
      nextSeeded = true;
      nextInitialKeys = new Set<string>();
      const trackedSoFar = nextTracked ?? current.tracked;
      for (const key of persistedKeys) {
        if (!liveKeys.has(key) && !trackedSoFar.has(key)) {
          nextInitialKeys.add(key);
        }
      }
    }

    const effectiveInitialKeys = nextInitialKeys ?? current.initialKeys;
    for (const view of sessions) {
      const key = desktopTaskPipTargetKey(view);
      if (!key) continue;
      const active = isRemoteDispatchActive(view.state);
      const isFreshPersisted =
        nextSeeded && persistedKeys.has(key) && !effectiveInitialKeys.has(key);
      if ((active || isFreshPersisted) && !(nextTracked ?? current.tracked).has(key)) {
        nextTracked ??= new Set(current.tracked);
        nextTracked.add(key);
      }
      if (active && (nextDismissed ?? current.dismissed).has(key)) {
        nextDismissed ??= new Set(current.dismissed);
        nextDismissed.delete(key);
      }
    }

    if (nextSeeded !== current.seeded || nextInitialKeys || nextTracked || nextDismissed) {
      current = {
        ...current,
        seeded: nextSeeded,
        initialKeys: nextInitialKeys ?? current.initialKeys,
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
            state={DESKTOP_TASK_CARD_STATES[view.state]}
            status={status}
            testID={`desktop-task-pill-${key}`}
            title={title}
          />
        );
      })}
    </TaskCard.Strip>
  );
});
