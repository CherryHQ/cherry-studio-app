import { useIsFocused, useNavigation } from 'expo-router';
import { useLayoutEffect, useRef, useState } from 'react';
import { Keyboard } from 'react-native';
import { v7 as uuidv7 } from 'uuid';

import {
  clearActiveRemoteDraft,
  type DraftId,
  readActiveRemoteDraft,
  readRemoteDraft,
  remoteDraftKey,
  type RemoteConversationSource,
  type RemoteDraftHandoff,
  writeActiveRemoteDraft,
  writeRemoteDraftModel,
} from '@/frontend/appShell/conversation/remote';
import {
  getRemoteDraftNavigationEpoch,
  type RemoteChatTarget,
} from '@/frontend/appShell/navigation/chat';

function resolveImplicitDraft(
  target: RemoteChatTarget,
  source: Pick<RemoteConversationSource, 'hasSubmission' | 'draftScope' | 'ref'>,
) {
  const saved = !target.sessionId && !target.draftId ? readActiveRemoteDraft(source) : undefined;
  if (
    saved &&
    !source.hasSubmission(saved.draftId as DraftId) &&
    (!target.agentId || !saved.agentId || saved.agentId === target.agentId)
  ) {
    return {
      initialDraftId: saved.draftId,
      restoredAgentId: !target.agentId ? saved.agentId : undefined,
    };
  }
  return { initialDraftId: uuidv7(), restoredAgentId: undefined };
}

/** Draft identity owns input; Agent selection only changes the destination until submission. */
export function useRemoteChatNavigation(
  target: RemoteChatTarget,
  source: Pick<RemoteConversationSource, 'hasSubmission' | 'draftScope' | 'ref'>,
) {
  const navigation = useNavigation<{ setParams(params: RemoteChatTarget): void }>();
  const isFocused = useIsFocused();
  const isImplicitHome = !target.sessionId && !target.draftId;
  const scopeKey = `${source.draftScope}:${source.ref.connectionId}`;
  const targetImplicitAgentId = isImplicitHome ? target.agentId : undefined;
  const [implicitState, setImplicitState] = useState(() => ({
    ...resolveImplicitDraft(target, source),
    wasImplicitHome: isImplicitHome,
    scopeKey,
    targetAgentId: targetImplicitAgentId,
  }));
  let currentImplicit = implicitState;
  if (
    currentImplicit.scopeKey !== scopeKey ||
    isImplicitHome !== currentImplicit.wasImplicitHome ||
    (isImplicitHome && currentImplicit.targetAgentId !== targetImplicitAgentId)
  ) {
    currentImplicit = isImplicitHome
      ? {
          ...resolveImplicitDraft(target, source),
          wasImplicitHome: true,
          scopeKey,
          targetAgentId: targetImplicitAgentId,
        }
      : {
          ...currentImplicit,
          wasImplicitHome: false,
          scopeKey,
          targetAgentId: undefined,
        };
    setImplicitState(currentImplicit);
  }
  const { initialDraftId, restoredAgentId } = currentImplicit;
  const draftId = (target.draftId ?? initialDraftId) as DraftId;
  const [handoff, setHandoff] = useState<{ sessionId: string; key: string }>();
  const identity = target.sessionId
    ? handoff?.sessionId === target.sessionId
      ? handoff.key
      : `session:${target.sessionId}`
    : `draft:${draftId}`;
  const origin = useRef<{ identity: string; epoch: number } | undefined>(undefined);
  // Arm before child recovery effects run, and disarm before leaving this route.
  useLayoutEffect(() => {
    origin.current = isFocused ? { identity, epoch: getRemoteDraftNavigationEpoch() } : undefined;
    return () => {
      origin.current = undefined;
    };
  }, [identity, isFocused]);

  const { draftScope, ref } = source;
  const { connectionId } = ref;
  useLayoutEffect(() => {
    if (!isFocused || target.sessionId || !target.draftId) return;
    const draftSource = { draftScope, ref: { kind: 'desktop' as const, connectionId } };
    if (readRemoteDraft(remoteDraftKey(draftSource, `draft:${target.draftId}`)).length === 0) {
      clearActiveRemoteDraft(draftSource);
    }
  }, [connectionId, draftScope, isFocused, target.draftId, target.sessionId]);

  // The sidebar reads the shared route target. Publish the actual composer identity so an
  // external-app callback can restore unsent input even after this process is reclaimed.
  useLayoutEffect(() => {
    const routeDraftId = target.sessionId ? undefined : draftId;
    if (isFocused && target.draftId !== routeDraftId)
      navigation.setParams({
        draftId: routeDraftId,
        ...(routeDraftId && !target.agentId && restoredAgentId ? { agentId: restoredAgentId } : {}),
      });
  }, [
    draftId,
    isFocused,
    navigation,
    restoredAgentId,
    target.agentId,
    target.draftId,
    target.sessionId,
  ]);

  return {
    draftId,
    identity,
    selectAgent: (agentId: string) => {
      // Read at click time: admission may have happened since the header last rendered. A submitted
      // start keeps its route; an undelivered one stays on the draft and still resends to its Agent.
      const nextDraftId = target.sessionId || source.hasSubmission(draftId) ? uuidv7() : draftId;
      if (nextDraftId !== draftId) {
        clearActiveRemoteDraft(source, draftId);
        clearActiveRemoteDraft(source);
        origin.current = undefined;
        setHandoff(undefined);
      } else if (readActiveRemoteDraft(source)?.draftId === draftId) {
        writeActiveRemoteDraft(source, { draftId, agentId });
      }
      Keyboard.dismiss();
      navigation.setParams({
        connectionId: target.connectionId,
        agentId,
        sessionId: undefined,
        draftId: nextDraftId,
      });
    },
    startNewChat: (agentId?: string) => {
      clearActiveRemoteDraft(source, draftId);
      clearActiveRemoteDraft(source);
      origin.current = undefined;
      setHandoff(undefined);
      Keyboard.dismiss();
      navigation.setParams({
        connectionId: target.connectionId,
        agentId,
        sessionId: undefined,
        draftId: uuidv7(),
      });
    },
    onSessionCreated: ({ conversation: ref, inputDraftId, agentId }: RemoteDraftHandoff) => {
      if (
        origin.current?.identity !== identity ||
        origin.current.epoch !== getRemoteDraftNavigationEpoch()
      ) {
        return false;
      }
      const sameComposer =
        inputDraftId === draftId && (!target.agentId || target.agentId === agentId);
      setHandoff(sameComposer ? { sessionId: ref.sessionId, key: identity } : undefined);
      // Old records identify the receiving route only. Its unsent input may belong to another draft.
      if (inputDraftId) {
        clearActiveRemoteDraft(source, inputDraftId);
        writeRemoteDraftModel(remoteDraftKey(source, `draft:${inputDraftId}`), agentId);
      }
      // Same route: replacing would remount the whole screen and flash it.
      navigation.setParams({
        sessionId: ref.sessionId,
        draftId: undefined,
        ...(!sameComposer && { agentId }),
      });
      return true;
    },
  };
}
