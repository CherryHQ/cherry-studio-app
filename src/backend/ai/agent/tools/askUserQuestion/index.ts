import {
  AgentUserAnswersSchema,
  AgentUserQuestionsSchema,
  validateUserAnswers,
  type AgentUserAnswers,
  type AgentUserQuestions,
} from '@/shared/contracts/agent';

import type { RuntimeTool, RuntimeToolCall, RuntimeToolResult } from '../../runtime';
import { toRuntimeInputSchema } from '../runtimeToolSchema';

export const ASK_USER_QUESTION_TOOL_NAME = 'ask_user_question';

/**
 * The Host's response channel. The call carries the turn id, so one Host-wide
 * callback can correlate each question to its live turn.
 */
export type AskUserQuestion = (
  question: AgentUserQuestions,
  call: RuntimeToolCall,
) => Promise<AgentUserAnswers>;

export function formatAskUserQuestionResult(
  question: AgentUserQuestions,
  answer: AgentUserAnswers,
): RuntimeToolResult {
  return {
    value: {
      ...answer,
      selectedOptions: answer.answers.map((item) => ({
        questionId: item.questionId,
        options: question.questions
          .find(({ id }) => id === item.questionId)!
          .options.filter((option) => item.selectedOptionIds.includes(option.id)),
      })),
    },
    artifacts: [],
  };
}

export function createAskUserQuestionTool(ask: AskUserQuestion): RuntimeTool {
  return {
    ref: { source: 'builtin', capabilityId: ASK_USER_QUESTION_TOOL_NAME },
    providerName: ASK_USER_QUESTION_TOOL_NAME,
    displayName: 'Ask user',
    description:
      'Ask 1–8 concise, related questions in the user’s language for consequential missing decisions. Use unique stable ids and at most 4 short options per question. Use single for one choice, multiple for several. For single with empty options, omit control for free text or set control to {kind: "integer" or "slider", min, max} with 0 <= min < max <= 1000000, or {kind: "switch"} for a boolean preference. Never combine controls with textChanges. Controlled answers return decimal integers or true/false in text. Every question may be skipped. Batch related questions in one call, never parallel calls, and wait before dependent work. Do not ask for known information, routine choices or tool approval. Skipping is not consent: continue only without that decision or explain the block.',
    inputSchema: toRuntimeInputSchema(AgentUserQuestionsSchema),
    approval: 'auto',
    parseQuestion: (input) => AgentUserQuestionsSchema.parse(input),
    async execute(call) {
      const question = AgentUserQuestionsSchema.parse(call.input);
      let answer: AgentUserAnswers;
      if (call.answer !== undefined) {
        answer = AgentUserAnswersSchema.parse(call.answer);
        validateUserAnswers(question, answer);
      } else {
        // The Host validates the answers against this exact request before resolving.
        answer = await ask(question, call);
      }
      return formatAskUserQuestionResult(question, answer);
    },
  };
}
