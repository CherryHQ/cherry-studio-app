import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { useBackendModule } from '@/frontend/data';
import type {
  SshCodingAgentConversation,
  SshCodingAgentConversationState,
  SshCodingAgentHostSnapshot,
  SshCodingAgentModule,
} from '@/shared/contracts/sshCodingAgent';

const EMPTY_HOSTS: readonly SshCodingAgentHostSnapshot[] = [];

export function useSshCodingAgentModule(): SshCodingAgentModule {
  return useBackendModule('sshCodingAgent');
}

export function useSshCodingAgentHosts(): readonly SshCodingAgentHostSnapshot[] {
  const module = useBackendModule('sshCodingAgent');
  return useSyncExternalStore(module.subscribeHosts, module.listTrackedHosts, () => EMPTY_HOSTS);
}

export function useSshCodingAgentHost(
  profileId: string | undefined,
): SshCodingAgentHostSnapshot | null {
  const module = useBackendModule('sshCodingAgent');
  return useSyncExternalStore(
    module.subscribeHosts,
    () => (profileId ? module.getHostSnapshot(profileId) : null),
    () => null,
  );
}

const subscribeNoop = () => () => {};

/**
 * Retains one SSH coding-agent conversation handle for the mounted route and triggers
 * immediate cursor resynchronization whenever the mobile app returns to the foreground.
 */
export function useSshAgentConversation(
  profileId: string | undefined,
  sessionId: string | undefined,
): {
  conversation: SshCodingAgentConversation | undefined;
  state: SshCodingAgentConversationState | undefined;
} {
  const module = useBackendModule('sshCodingAgent');
  const key = profileId && sessionId ? `${profileId}:${sessionId}` : undefined;
  const [owned, setOwned] = useState<{
    key: string;
    conversation: SshCodingAgentConversation;
  }>();

  useEffect(() => {
    if (!profileId || !sessionId || !key) return;
    const handle = module.openConversation(profileId, sessionId);
    let live = true;
    queueMicrotask(() => {
      if (live) setOwned({ key, conversation: handle });
    });
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (live && nextState === 'active') {
        void handle.refresh().catch(() => {});
      }
    });
    return () => {
      live = false;
      subscription.remove();
      handle.dispose();
    };
  }, [key, module, profileId, sessionId]);

  const conversation = key && owned?.key === key ? owned.conversation : undefined;

  const state = useSyncExternalStore(
    conversation ? conversation.subscribe : subscribeNoop,
    () => conversation?.getState(),
    () => undefined,
  );

  return { conversation, state };
}

/** Keeps an unsent draft synced with the runtime's bounded in-memory draft store. */
export function useSshAgentComposerDraft(input: {
  module: SshCodingAgentModule;
  draftKey: string;
  draft: string;
}) {
  const { module, draftKey, draft } = input;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    module.writeDraft(draftKey, draft);
  }, [draft, draftKey, module]);
  return mounted;
}
