import { useAlert, useToast, ComposerNotice } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';
import { v4 as uuid } from 'uuid';

import {
  startTeamSessionAndSend,
  useTeamComposerDraft,
} from '@/frontend/appShell/conversation/team';
import {
  ComposerSurface,
  useComposerActions,
  useComposerState,
} from '@/frontend/components/Composer';
import {
  TeamAgentError,
  type TeamAgent,
  type TeamAgentModule,
  type TeamConversation,
  type TeamConversationState,
  type TeamSession,
  type TeamSubmission,
} from '@/shared/contracts/teamAgent';

import { ChatInputSurface } from '../components/ChatInput';

const READ_ONLY_LABELS = {
  channel: 'teamAgent.channelReadOnly',
  'agent-not-ready': 'teamAgent.agentNotReady',
  'awaiting-response': 'teamAgent.awaitingApproval',
} as const;

function isTerminalTargetError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof TeamAgentError &&
      ['retired', 'not-visible', 'signed-out'].includes(error.code))
  );
}

function restoreDraftInModule(
  module: TeamAgentModule,
  contextKey: string,
  draftKey: string,
  text: string,
) {
  if (module.getState().context?.key !== contextKey) return;
  const current = module.readDraft(draftKey);
  if (current.trim() === text.trim()) return;
  module.writeDraft(draftKey, current ? [text, current].join('\n') : text);
}

export function TeamComposer({
  module,
  contextKey,
  draftKey,
  hasSessionTarget,
  conversation,
  state,
  agent,
  draftSubmitting = false,
  onDraftSendStart,
  onDraftSendEnd,
  onSessionCreated,
}: {
  module: TeamAgentModule;
  contextKey: string;
  draftKey: string;
  hasSessionTarget: boolean;
  conversation?: TeamConversation;
  state: TeamConversationState;
  agent?: TeamAgent;
  draftSubmitting?: boolean;
  onDraftSendStart?(submission: TeamSubmission): number | void;
  onDraftSendEnd?(requestId: string): void;
  onSessionCreated(
    session: TeamSession,
    conversation: TeamConversation,
    sendToken?: number,
  ): boolean | void;
}) {
  const { t } = useTranslation();
  const { alert } = useAlert();
  const { toast } = useToast();
  const { draft } = useComposerState();
  const { setDraft } = useComposerActions();
  const lifetime = useTeamComposerDraft({
    module,
    draftKey,
    draft,
    setDraft,
    accepted: state.accepted,
    hasUnknown: Boolean(state.unknown),
  });
  const tooLong = agent?.maxInputLength !== undefined && draft.length > agent.maxInputLength;
  const ready = conversation
    ? state.phase === 'current' &&
      Boolean(state.view?.canSend) &&
      !state.submitting &&
      !state.pendingSubmission &&
      !tooLong
    : !hasSessionTarget && !draftSubmitting && Boolean(agent?.canCreateSession) && !tooLong;
  const readOnlyReason =
    conversation && state.phase === 'current'
      ? state.view?.readOnlyReason
      : !hasSessionTarget && agent && !agent.canCreateSession
        ? 'agent-not-ready'
        : undefined;
  const resend = () =>
    alert.confirm({
      title: t('teamAgent.unknownTitle'),
      description: t('teamAgent.unknownDescription'),
      confirmLabel: t('teamAgent.sendAgain'),
      onConfirm: () => {
        const rawDraft = draft;
        const input = rawDraft.trim();
        if (!conversation || !ready || !input) return;
        setDraft((current) => (current === rawDraft ? '' : current));
        void conversation
          .send(input, true)
          .then((result) => {
            if (!lifetime.current) {
              if (result !== 'accepted') {
                restoreDraftInModule(module, contextKey, draftKey, rawDraft);
              }
              return;
            }
            if (result === 'accepted') {
              setDraft((current) => (current.trim() === input ? '' : current));
            } else {
              setDraft((current) => (current ? [rawDraft, current].join('\n') : rawDraft));
              if (result === 'rejected')
                toast.show({ label: t('remoteAgent.sendFailed'), variant: 'danger' });
            }
          })
          .catch((error: unknown) => {
            if (!lifetime.current) {
              if (!isTerminalTargetError(error)) {
                restoreDraftInModule(module, contextKey, draftKey, rawDraft);
              }
              return;
            }
            if (!isTerminalTargetError(error)) {
              setDraft((current) => (current ? [rawDraft, current].join('\n') : rawDraft));
              toast.show({ label: t('teamAgent.unavailable'), variant: 'danger' });
            }
          });
      },
    });
  return (
    <ContentStack>
      {state.unknown ? (
        <ComposerNotice.Retry
          title={t('teamAgent.unknownTitle')}
          description={t('teamAgent.unknownDescription')}
          label={t('teamAgent.sendAgain')}
          disabled={!ready || !draft.trim()}
          onPress={resend}
        />
      ) : readOnlyReason ? (
        <ComposerNotice variant="readonly">{t(READ_ONLY_LABELS[readOnlyReason])}</ComposerNotice>
      ) : null}
      {tooLong ? (
        <ComposerNotice variant="limit">
          {t('teamAgent.textLimit', { count: agent!.maxInputLength })}
        </ComposerNotice>
      ) : null}
      <ComposerSurface
        canSend={Boolean(ready && !state.unknown && draft.trim())}
        streaming={Boolean(conversation && state.phase === 'current' && state.view?.canStop)}
        getSendErrorLabel={(error) =>
          error instanceof TeamAgentError && error.code === 'busy'
            ? t('teamAgent.unknownTitle')
            : t('remoteAgent.sendFailed')
        }
        onSend={async ({ text }) => {
          if (hasSessionTarget && !conversation) throw new TeamAgentError('unavailable');
          if (conversation) {
            try {
              const result = await conversation.send(text);
              if (!lifetime.current) {
                if (result !== 'accepted') {
                  restoreDraftInModule(module, contextKey, draftKey, text);
                }
                throw new DOMException('Observation ended', 'AbortError');
              }
              if (result !== 'accepted')
                throw new TeamAgentError(result === 'unknown' ? 'busy' : 'unavailable');
            } catch (error) {
              if (!lifetime.current) {
                if (!isTerminalTargetError(error)) {
                  restoreDraftInModule(module, contextKey, draftKey, text);
                }
                throw new DOMException('Observation ended', 'AbortError');
              }
              throw error;
            }
            return;
          }
          if (!agent?.canCreateSession) throw new TeamAgentError('unavailable');
          const requestId = uuid();
          let sessionCreated = false;
          const sendToken = onDraftSendStart?.({ requestId, input: text });
          try {
            const { status } = await startTeamSessionAndSend({
              module,
              contextKey,
              agentId: agent.id,
              text,
              draftKey,
              requestId,
              onSessionCreated: (created, createdConversation) => {
                sessionCreated = true;
                return onSessionCreated(
                  created,
                  createdConversation,
                  typeof sendToken === 'number' ? sendToken : undefined,
                );
              },
            });
            if (status === 'accepted') return;
            if (!lifetime.current) throw new DOMException('Observation ended', 'AbortError');
            throw new TeamAgentError(status === 'unknown' ? 'busy' : 'unavailable');
          } catch (error) {
            if (!lifetime.current) {
              if (!sessionCreated && !isTerminalTargetError(error)) {
                restoreDraftInModule(module, contextKey, draftKey, text);
              }
              throw new DOMException('Observation ended', 'AbortError');
            }
            throw error;
          } finally {
            onDraftSendEnd?.(requestId);
          }
        }}
        onStop={() =>
          void conversation?.stop().catch(() => {
            if (lifetime.current)
              toast.show({ label: t('teamAgent.unavailable'), variant: 'danger' });
          })
        }
      >
        <ChatInputSurface
          attachmentMode="text-only"
          streaming={Boolean(conversation && state.view?.canStop)}
        />
      </ComposerSurface>
    </ContentStack>
  );
}
