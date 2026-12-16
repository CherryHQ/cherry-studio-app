import * as z from 'zod';

const uniqueIds = <T extends { id: string }>(items: T[]) =>
  new Set(items.map((item) => item.id)).size === items.length;

const bound = z.number().int().min(0).max(1_000_000);
const QuestionControlSchema = z.union([
  z.strictObject({ kind: z.literal('switch') }),
  z
    .strictObject({ kind: z.enum(['integer', 'slider']), min: bound, max: bound })
    .refine(({ min, max }) => min < max, { message: 'Maximum must be greater than minimum.' }),
]);

/** Text is the existing durable answer channel. Keep the same canonical form on replay. */
export function isQuestionControlValue(
  control: z.infer<typeof QuestionControlSchema>,
  text: string,
) {
  if (control.kind === 'switch') return text === 'true' || text === 'false';
  return (
    /^(0|[1-9]\d{0,6})$/.test(text) && Number(text) >= control.min && Number(text) <= control.max
  );
}

/** Related mobile-sized questions answered together. */
export const AgentUserQuestionsSchema = z.strictObject({
  questions: z
    .array(
      z
        .strictObject({
          id: z.string().trim().min(1).max(64),
          question: z.string().trim().min(1).max(300),
          description: z.string().max(1000).optional(),
          textChanges: z
            .array(
              z.strictObject({
                before: z.string().min(1).max(4000),
                after: z.string().max(4000),
                reason: z.string().min(1).max(300),
              }),
            )
            .max(3)
            .refine(
              (changes) => new Set(changes.map(({ before }) => before)).size === changes.length,
              {
                message: 'Each before passage must be unique.',
              },
            )
            .optional(),
          control: QuestionControlSchema.optional(),
          selection: z.enum(['single', 'multiple']),
          options: z
            .array(
              z.strictObject({
                id: z.string().trim().min(1).max(64),
                label: z.string().trim().min(1).max(100),
              }),
            )
            .max(4)
            .refine(uniqueIds, { message: 'Question option ids must be unique.' }),
        })
        .refine(
          (q) =>
            !q.control || (q.selection === 'single' && q.options.length === 0 && !q.textChanges),
          { message: 'A control requires single selection, no options and no change review.' },
        ),
    )
    .min(1)
    .max(8)
    .refine(uniqueIds, { message: 'Question ids must be unique.' }),
});
export type AgentUserQuestions = z.infer<typeof AgentUserQuestionsSchema>;
export type AgentUserQuestion = AgentUserQuestions['questions'][number];

export const AgentUserAnswerSchema = z.strictObject({
  questionId: z.string().min(1).max(64),
  selectedOptionIds: z.array(z.string().min(1)).max(4),
  text: z.string().trim().max(4000),
  skipped: z.boolean(),
});
export type AgentUserAnswer = z.infer<typeof AgentUserAnswerSchema>;

export const AgentUserAnswersSchema = z.strictObject({
  answers: z.array(AgentUserAnswerSchema).min(1).max(8),
});
export type AgentUserAnswers = z.infer<typeof AgentUserAnswersSchema>;

export const AgentRespondQuestionSchema = z.strictObject({
  sessionId: z.string().min(1),
  turnId: z.string().min(1),
  toolCallId: z.string().min(1),
  answer: AgentUserAnswersSchema,
});
export type AgentRespondQuestionInput = z.infer<typeof AgentRespondQuestionSchema>;

function validateUserAnswer(question: AgentUserQuestion, answer: AgentUserAnswer): void {
  const ids = new Set(answer.selectedOptionIds);
  if (
    (question.control &&
      !answer.skipped &&
      !isQuestionControlValue(question.control, answer.text)) ||
    ids.size !== answer.selectedOptionIds.length ||
    [...ids].some((id) => !question.options.some((option) => option.id === id)) ||
    (question.selection === 'single' && ids.size > 1) ||
    (answer.skipped
      ? ids.size > 0 || Boolean(answer.text.trim())
      : ids.size === 0 && !answer.text.trim())
  ) {
    throw new Error('Invalid answer for this question.');
  }
}

export function validateUserAnswers(request: AgentUserQuestions, response: AgentUserAnswers): void {
  const answers = new Map(response.answers.map((answer) => [answer.questionId, answer]));
  if (answers.size !== response.answers.length || answers.size !== request.questions.length) {
    throw new Error('Answer or explicitly skip every question exactly once.');
  }
  for (const question of request.questions) {
    const answer = answers.get(question.id);
    if (!answer) throw new Error('Missing answer for this question.');
    validateUserAnswer(question, answer);
  }
}

export const AgentPendingQuestionSchema = z.strictObject({
  turnId: z.string().min(1),
  toolCallId: z.string().min(1),
  question: AgentUserQuestionsSchema,
});
export type AgentPendingQuestion = z.infer<typeof AgentPendingQuestionSchema>;
