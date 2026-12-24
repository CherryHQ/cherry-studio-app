import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';

import { getAppState, observeAppLifecycle } from '@/frontend/utils/appLifecycle';
import type { BackgroundTaskLink } from '@/shared/backgroundActivity/taskLink';

import { registerVisibleBackgroundTask } from '../foregroundActivityAttention';

/**
 * Reports the task this screen shows while it is focused and the app is in the
 * foreground. Registration is platform-blind: both a Live Activity and a
 * notification are retired once the user is looking at their destination.
 */
export function useVisibleBackgroundTask(task: BackgroundTaskLink | undefined, enabled: boolean) {
  const taskKind = task?.kind;
  const taskId = task?.kind === 'painting' ? task.paintingId : task?.sessionId;
  const connectionId = task?.kind === 'remote-chat' ? task.connectionId : undefined;

  useFocusEffect(
    useCallback(() => {
      if (!enabled || !taskKind || !taskId) return;
      const target: BackgroundTaskLink =
        taskKind === 'remote-chat'
          ? { kind: taskKind, connectionId: connectionId!, sessionId: taskId }
          : taskKind === 'chat'
            ? { kind: taskKind, sessionId: taskId }
            : { kind: taskKind, paintingId: taskId };
      let release: (() => void) | undefined;
      const sync = () => {
        release?.();
        release = getAppState() === 'active' ? registerVisibleBackgroundTask(target) : undefined;
      };
      const appState = observeAppLifecycle({ onChange: sync });
      sync();
      return () => {
        release?.();
        appState.remove();
      };
    }, [connectionId, enabled, taskId, taskKind]),
  );
}
