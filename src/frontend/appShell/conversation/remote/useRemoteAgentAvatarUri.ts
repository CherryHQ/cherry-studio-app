import { useProductColorScheme } from '@cherrystudio/ui/utils';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import type { RemoteAgentAvatar } from '@/shared/contracts/remoteAgent';

import type { ConversationCatalog, ConversationSource } from '../contracts';
import { useOptionalConversationSource } from '../ConversationSourceBoundary';

const noopSubscribe = () => () => {};
const getStandaloneEnabled = () => true;

export function selectRemoteAgentAvatarDigest(
  avatar: RemoteAgentAvatar | undefined,
  colorScheme: 'light' | 'dark',
): string | undefined {
  return colorScheme === 'dark' ? (avatar?.darkDigest ?? avatar?.lightDigest) : avatar?.lightDigest;
}

export function useRemoteAgentAvatarUri(
  avatar: RemoteAgentAvatar | undefined,
  catalog: ConversationCatalog,
  state?: ConversationSource['state'],
  enabled = true,
): string | undefined {
  const theme = useProductColorScheme();
  const contextSource = useOptionalConversationSource();
  const digest = selectRemoteAgentAvatarDigest(avatar, theme);
  const [resolved, setResolved] = useState<{
    catalog: ConversationCatalog;
    digest: string;
    uri: string;
  }>();
  const sourceState =
    state ?? (contextSource?.catalog === catalog ? contextSource.state : undefined);
  const activeState = digest && enabled && catalog.readAgentAvatar ? sourceState : undefined;
  const sourceEnabled = useSyncExternalStore(
    activeState ? activeState.subscribe : noopSubscribe,
    () => (activeState ? activeState.getSnapshot().availability.state === 'enabled' : true),
    getStandaloneEnabled,
  );
  const cachedUri = digest ? catalog.peekAgentAvatarUri?.(digest) : undefined;
  const matchedResolvedUri =
    resolved?.catalog === catalog && resolved.digest === digest ? resolved.uri : undefined;
  const currentUri = cachedUri ?? matchedResolvedUri;
  const settledAttempt = useRef<{
    catalog: ConversationCatalog;
    digest: string;
    sourceEnabled: boolean;
  } | null>(null);

  useEffect(() => {
    if (!enabled || !digest || !catalog.readAgentAvatar) {
      settledAttempt.current = null;
      return;
    }
    if (
      settledAttempt.current?.catalog === catalog &&
      settledAttempt.current.digest === digest &&
      settledAttempt.current.sourceEnabled === sourceEnabled
    ) {
      return;
    }
    settledAttempt.current = null;
    if (sourceEnabled ? cachedUri : cachedUri || matchedResolvedUri) {
      settledAttempt.current = { catalog, digest, sourceEnabled };
      return;
    }
    const controller = new AbortController();
    void catalog.readAgentAvatar(digest, controller.signal).then((uri) => {
      if (controller.signal.aborted) return;
      settledAttempt.current = { catalog, digest, sourceEnabled };
      if (uri) {
        setResolved((current) =>
          current?.catalog === catalog && current.digest === digest && current.uri === uri
            ? current
            : { catalog, digest, uri },
        );
      } else if (sourceEnabled) {
        setResolved((current) =>
          current?.catalog === catalog && current.digest === digest ? undefined : current,
        );
      }
    });
    return () => controller.abort();
  }, [cachedUri, catalog, digest, enabled, matchedResolvedUri, sourceEnabled]);

  return currentUri;
}
