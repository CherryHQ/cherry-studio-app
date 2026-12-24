import { useIsFocused } from 'expo-router';
import { useEffect, useState, useSyncExternalStore } from 'react';

import { getAppState, observeAppLifecycle } from '@/frontend/utils/appLifecycle';
import type {
  TeamAgentModule,
  TeamConversation,
  TeamConversationState,
  TeamSessionRef,
} from '@/shared/contracts/teamAgent';

const EMPTY: TeamConversationState = {
  phase: 'loading',
  view: null,
  submitting: false,
  loadingOlder: false,
};
const emptySubscribe = () => () => {};
const emptyState = () => EMPTY;

export function useTeamConversation(
  module: TeamAgentModule,
  key: string,
  contextKey: string,
  target?: TeamSessionRef,
  handoff?: TeamConversation,
) {
  const [owned, setOwned] = useState<{
    key: string;
    conversation: ReturnType<TeamAgentModule['observe']>;
  }>();
  const focused = useIsFocused();
  const agentId = target?.agentId;
  const sessionId = target?.sessionId;
  useEffect(() => {
    if (handoff || !agentId || !sessionId || module.getState().context?.key !== contextKey) return;
    const conversation = module.observe({ agentId, sessionId });
    let live = true;
    queueMicrotask(() => {
      if (live) setOwned({ key, conversation });
    });
    return () => {
      live = false;
      conversation.dispose();
    };
  }, [module, key, contextKey, agentId, sessionId, handoff]);
  const conversation =
    agentId && sessionId
      ? (handoff ?? (owned?.key === key ? owned.conversation : undefined))
      : undefined;
  useEffect(() => {
    if (!conversation) return;
    let live = true;
    const activate = () => {
      if (live && getAppState() === 'active') conversation.setActive(true);
    };
    const refreshAndActivate = () => {
      void module
        .refresh()
        .catch(() => {})
        .then(activate);
    };
    if (focused && getAppState() === 'active') {
      if (module.getState().phase === 'ready') activate();
      else refreshAndActivate();
    }
    const subscription = observeAppLifecycle({
      onChange: (next) => {
        if (focused && next === 'active') refreshAndActivate();
        else conversation.setActive(false);
      },
    });
    return () => {
      live = false;
      subscription.remove();
      conversation.setActive(false);
    };
  }, [module, conversation, focused]);
  const state = useSyncExternalStore(
    conversation?.subscribe ?? emptySubscribe,
    conversation?.getState ?? emptyState,
    conversation?.getState ?? emptyState,
  );
  return { conversation, state };
}
