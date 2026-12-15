import {
  TeamAgentError,
  teamDraftKey,
  type TeamAgentModule,
  type TeamConversation,
  type TeamSession,
  type TeamSubmitResult,
} from '@/shared/contracts/teamAgent';

export type StartTeamSessionResult = {
  session: TeamSession;
  status: TeamSubmitResult;
};

/**
 * Creates a Team session on the user's first send and delivers the initial prompt inside that
 * session so agent browsing alone never creates empty server sessions.
 *
 * Returning `true` from `onSessionCreated` transfers ownership of the live `TeamConversation`
 * handle to the destination screen so the runtime retains its entry and post-send read across the
 * route handoff.
 */
export async function startTeamSessionAndSend({
  module,
  contextKey,
  agentId,
  text,
  draftKey,
  requestId,
  onSessionCreated,
}: {
  module: TeamAgentModule;
  contextKey: string;
  agentId: string;
  text: string;
  draftKey: string;
  requestId?: string;
  onSessionCreated(session: TeamSession, conversation: TeamConversation): boolean | void;
}): Promise<StartTeamSessionResult> {
  if (module.getState().context?.key !== contextKey) throw new TeamAgentError('retired');
  const initialDraft = module.readDraft(draftKey);
  let draftChanged = false;
  const unsubscribeDraft = module.subscribeDraft?.(draftKey, () => {
    draftChanged = true;
  });
  let created: TeamSession;
  try {
    created = await module.createSession(agentId);
  } finally {
    unsubscribeDraft?.();
  }
  if (module.getState().context?.key !== contextKey) throw new TeamAgentError('retired');

  const nextDraftKey = teamDraftKey(contextKey, created);
  module.writeDraft(nextDraftKey, text);
  if (
    !draftChanged &&
    initialDraft.trim() === text.trim() &&
    module.readDraft(draftKey).trim() === text.trim()
  ) {
    module.writeDraft(draftKey, '');
  }

  const conversation = module.observe(created);
  let handedOff = false;
  try {
    try {
      const state = conversation.getState();
      if (state.phase !== 'current' || !state.view?.canSend) {
        await conversation.refresh();
      }
      const status =
        requestId !== undefined
          ? await conversation.send(text, false, requestId)
          : await conversation.send(text);
      handedOff = onSessionCreated(created, conversation) === true;
      return { session: created, status };
    } catch (error) {
      if (module.getState().context?.key === contextKey) {
        handedOff = onSessionCreated(created, conversation) === true;
      }
      throw error;
    }
  } finally {
    if (!handedOff) conversation.dispose();
  }
}
