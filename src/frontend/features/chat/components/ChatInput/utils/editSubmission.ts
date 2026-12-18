import type { useChatInputReasoningEffortSelection } from '@/frontend/components/Composer';
import { getChatInputReasoningEffortSnapshot } from '@/frontend/components/Composer/utils/chatInputReasoning';
import {
  type AgentEditUserMessageInput,
  AgentErrorViewSchema,
  type AgentImageGeneration,
  AgentProtocolError,
  type QuoteFields,
} from '@/shared/contracts/agent';
import type { AgentMode } from '@/shared/data/types/agent';
import type { UniqueModelId } from '@/shared/data/types/model';

import type { ChatEditingTarget } from '../../../context/ChatEditingProvider';
import { readQuoteMentions, restoreQuoteMentions } from '../../../quotes/quoteMentions';
import type { useChatInputReasoningEfforts } from '../hooks/useChatInputReasoningEfforts';
import { readSkillMentions } from './skillMentions';

export function readEditedQuestion(draft: string, available?: QuoteFields, original?: QuoteFields) {
  // Older standalone quotes have no inline range. Preserve that representation while
  // their synthetic editor prefix is intact, including when restoring an old revision.
  const floating = original?.quotes?.filter((quote) => !quote.reference) ?? [];
  const prefix = restoreQuoteMentions('', floating);
  const keepPrefix = prefix && draft.startsWith(prefix);
  const parsed = readQuoteMentions(
    (keepPrefix ? draft.slice(prefix.length) : draft).trim(),
    available?.quotes,
  );
  const quotes = keepPrefix ? [...parsed.quotes, ...floating] : parsed.quotes;
  return {
    text: parsed.text,
    quoteFields: quotes.length ? { quotes, quoteAuthor: available?.quoteAuthor } : {},
  };
}

/** Only an applied action may consume the edit buffer. */
export async function saveEditedQuestion(
  action: NonNullable<ChatEditingTarget['saveQuestionEdit']>,
  edit: ReturnType<typeof readEditedQuestion>,
) {
  const outcome = await action.execute(edit);
  if (outcome.state === 'applied') return;
  const failure = outcome.state === 'rejected' ? outcome.failure : undefined;
  const code = AgentErrorViewSchema.shape.code.safeParse(failure?.detail?.code);
  if (code.success || failure?.code === 'cancelled')
    throw new AgentProtocolError({
      code: code.success ? code.data : 'CANCELLED',
      message: 'Question edit was rejected.',
      retryable: failure?.retry === 'read-again',
    });
  throw new Error('Question edit was not applied.');
}

/** Current model and skill selections define the new answer or answers. */
export function buildEditUserMessageInput({
  sessionId,
  messageId,
  text,
  quoteFields,
  originalQuoteFields,
  attachmentCount,
  mode,
  replyModels,
  modelOverrideId,
  selectedModelId,
  reasoningEfforts,
  reasoningSelection,
  imageGeneration,
}: {
  sessionId: string | undefined;
  messageId: string;
  text: string;
  quoteFields?: QuoteFields;
  originalQuoteFields?: QuoteFields;
  attachmentCount: number;
  mode: AgentMode;
  replyModels: readonly UniqueModelId[] | null;
  modelOverrideId?: UniqueModelId;
  selectedModelId: UniqueModelId | null;
  reasoningEfforts: ReturnType<typeof useChatInputReasoningEfforts>;
  reasoningSelection: ReturnType<typeof useChatInputReasoningEffortSelection>;
  /** Current image settings when the edit is submitted from the painting presentation. */
  imageGeneration?: AgentImageGeneration;
}): Omit<AgentEditUserMessageInput, 'additionalReplies'> & {
  additionalModelIds?: readonly UniqueModelId[];
} {
  if (!sessionId || attachmentCount > 0) {
    // Editing targets an existing Session message and keeps its original
    // attachments; attachment controls and the drop area are disabled while
    // editing, so only an in-flight import can land here. Reject loudly so the
    // composer restores the typed edit instead of clearing it.
    throw new AgentProtocolError({
      code: sessionId ? 'CAPABILITY_UNSUPPORTED' : 'SESSION_NOT_FOUND',
      retryable: false,
      message: sessionId
        ? 'Editing keeps the original message attachments.'
        : 'Editing requires an existing Session.',
    });
  }
  const {
    skills,
    skillAction,
    text: prompt,
  } = mode === 'standard' ? readSkillMentions(text) : { skills: [], skillAction: undefined, text };
  const modelId = replyModels?.[0] ?? (imageGeneration ? selectedModelId : modelOverrideId);
  const { isReasoningEffortSelected, reasoningEffort } = reasoningSelection;
  return {
    sessionId,
    messageId,
    ...readEditedQuestion(prompt, quoteFields, originalQuoteFields),
    ...(skills.length ? { skillIds: skills.map((skill) => skill.id) } : {}),
    ...(skillAction ? { skillAction } : {}),
    ...(modelId ? { modelId } : {}),
    ...(replyModels ? { additionalModelIds: replyModels.slice(1) } : {}),
    ...(reasoningEfforts.length > 0 && selectedModelId
      ? {
          reasoningEffortModelId: selectedModelId,
          reasoningEffort: getChatInputReasoningEffortSnapshot(
            reasoningEffort,
            isReasoningEffortSelected,
            reasoningEfforts,
          ),
        }
      : {}),
    ...(imageGeneration ? { imageGeneration } : {}),
  };
}
