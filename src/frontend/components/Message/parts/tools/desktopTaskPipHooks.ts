import type { TaskCardProps } from '@cherrystudio/ui/components';
import { useProductColorScheme } from '@cherrystudio/ui/utils';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { useBackendModule } from '@/frontend/data';
import type { RemoteAgentAvatar, RemoteAgentModule } from '@/shared/contracts/remoteAgent';

import { buildDesktopTaskPipViewModel, type DesktopTaskPipViewModel } from './desktopTaskPipModel';

export const DESKTOP_TASK_PIP_STATUS_KEYS = {
  running: 'desktopDispatch.pip.status.running',
  'awaiting-approval': 'desktopDispatch.pip.status.awaiting-approval',
  completed: 'desktopDispatch.pip.status.completed',
  failed: 'desktopDispatch.pip.status.failed',
  offline: 'desktopDispatch.pip.status.offline',
  'pending-confirm': 'desktopDispatch.pip.status.pending-confirm',
  dispatched: 'desktopDispatch.pip.status.dispatched',
} as const satisfies Record<DesktopTaskPipViewModel['state'], string>;

export const DESKTOP_TASK_CARD_STATES = {
  running: 'running',
  completed: 'completed',
  failed: 'failed',
  'awaiting-approval': 'attention',
  'pending-confirm': 'attention',
  offline: 'neutral',
  dispatched: 'neutral',
} as const satisfies Record<DesktopTaskPipViewModel['state'], TaskCardProps['state']>;

type RemoteObserver<TSnapshot> = {
  read(agent: RemoteAgentModule): TSnapshot | undefined;
  subscribe(agent: RemoteAgentModule, listener: () => void): (() => void) | undefined;
};

function liveSessionObserver(connectionId: string | undefined, sessionId: string | undefined) {
  if (!connectionId || !sessionId) return undefined;
  return {
    read: (agent) => agent.peekLiveSession?.(connectionId, sessionId),
    subscribe: (agent, listener) => agent.subscribeLiveSession?.(connectionId, sessionId, listener),
  } satisfies RemoteObserver<ReturnType<NonNullable<RemoteAgentModule['peekLiveSession']>>>;
}

function dispatchObserver(
  connectionId: string | undefined,
  draftId: string | undefined,
  operationId: string | undefined,
) {
  if (!connectionId || !draftId || !operationId) return undefined;
  return {
    read: (agent) => agent.peekDispatch?.(connectionId, draftId, operationId),
    subscribe: (agent, listener) => agent.subscribeDispatches?.(connectionId, listener),
  } satisfies RemoteObserver<ReturnType<NonNullable<RemoteAgentModule['peekDispatch']>>>;
}

type DispatchTargetKey = readonly [connectionId: string, draftId: string, operationId: string];
type LiveSessionTargetKey = readonly [connectionId: string, sessionId: string];

function parseDispatchObservers(key: string) {
  const targets = JSON.parse(key) as (DispatchTargetKey | null)[];
  return targets.map((target) =>
    target ? dispatchObserver(target[0], target[1], target[2]) : undefined,
  );
}

function parseLiveSessionObservers(key: string) {
  const targets = JSON.parse(key) as (LiveSessionTargetKey | null)[];
  return targets.map((target) => (target ? liveSessionObserver(target[0], target[1]) : undefined));
}

function useRemoteSnapshots<TSnapshot>(
  observerKey: string,
  createObservers: (key: string) => readonly (RemoteObserver<TSnapshot> | undefined)[],
) {
  const agent = useBackendModule('remoteAgent');
  const store = useMemo(() => {
    const observers = createObservers(observerKey);
    let snapshots: (TSnapshot | undefined)[] = [];
    return {
      getSnapshot: () => {
        const next = observers.map((observer) => (agent ? observer?.read(agent) : undefined));
        if (next.length !== snapshots.length || next.some((value, i) => value !== snapshots[i])) {
          snapshots = next;
        }
        return snapshots;
      },
      subscribe: (listener: () => void) => {
        const stops = agent
          ? observers.map((observer) => observer?.subscribe(agent, listener))
          : [];
        return () => {
          for (const stop of stops) stop?.();
        };
      },
    };
  }, [agent, createObservers, observerKey]);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export function useLiveRemoteSessionPreview(
  connectionId: string | undefined,
  sessionId: string | undefined,
) {
  const sessionKey = JSON.stringify([connectionId && sessionId ? [connectionId, sessionId] : null]);
  return useRemoteSnapshots(sessionKey, parseLiveSessionObservers)[0];
}

export function useRecoveredRemoteDispatch(
  connectionId: string | undefined,
  draftId: string | undefined,
  operationId: string | undefined,
) {
  const recoveryKey = JSON.stringify([
    connectionId && draftId && operationId ? [connectionId, draftId, operationId] : null,
  ]);
  return useRemoteSnapshots(recoveryKey, parseDispatchObservers)[0];
}

export function useDesktopAgentAvatarUri(
  connectionId: string | undefined,
  avatar: RemoteAgentAvatar | undefined,
): string | undefined {
  const theme = useProductColorScheme();
  const agent = useBackendModule('remoteAgent');
  const digest =
    theme === 'dark' ? (avatar?.darkDigest ?? avatar?.lightDigest) : avatar?.lightDigest;
  const cachedUri = digest ? agent?.peekAvatarUri?.(digest) : undefined;
  const [resolved, setResolved] = useState<{
    connectionId: string;
    digest: string;
    uri: string;
  }>();

  useEffect(() => {
    if (!connectionId || !digest || cachedUri || !agent?.readAvatar) return;
    const controller = new AbortController();
    void agent
      .readAvatar(connectionId, digest, controller.signal)
      .then((uri) => {
        if (uri && !controller.signal.aborted) {
          setResolved({ connectionId, digest, uri });
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [agent, cachedUri, connectionId, digest]);

  if (cachedUri) return cachedUri;
  return resolved && resolved.connectionId === connectionId && resolved.digest === digest
    ? resolved.uri
    : undefined;
}

/** Read the same receipt and live sources as the inline PiP, even when the drawer is closed. */
export function useDesktopTaskPipViews(
  dispatches: readonly { input: unknown; output: unknown; view: DesktopTaskPipViewModel }[],
) {
  const recoveryKey = JSON.stringify(
    dispatches.map(({ view }) =>
      view.state === 'pending-confirm' &&
      !view.sessionId &&
      view.connectionId &&
      view.draftId &&
      view.operationId
        ? ([view.connectionId, view.draftId, view.operationId] satisfies DispatchTargetKey)
        : null,
    ),
  );
  const recovered = useRemoteSnapshots(recoveryKey, parseDispatchObservers);
  const sessionKey = JSON.stringify(
    dispatches.map(({ view }, i) => {
      const sessionId = view.sessionId ?? recovered[i]?.sessionId;
      return view.connectionId && sessionId
        ? ([view.connectionId, sessionId] satisfies LiveSessionTargetKey)
        : null;
    }),
  );
  const previews = useRemoteSnapshots(sessionKey, parseLiveSessionObservers);
  return dispatches.map(({ input, output, view }, i) =>
    recovered[i] || previews[i]
      ? buildDesktopTaskPipViewModel({
          input,
          output,
          livePreview: previews[i],
          recoveredDispatch: recovered[i],
        })
      : view,
  );
}
