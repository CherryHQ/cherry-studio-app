import {
  AgentRespondQuestionSchema,
  AgentUserQuestionsSchema,
  validateUserAnswers,
  type AgentUserQuestions,
} from '../agent';

const request: AgentUserQuestions = {
  questions: [
    {
      id: 'destination',
      question: 'Choose',
      selection: 'single',
      options: [{ id: 'city', label: 'City' }],
    },
    {
      id: 'experience',
      question: 'Choose',
      selection: 'multiple',
      options: [
        { id: 'food', label: 'Food' },
        { id: 'nature', label: 'Nature' },
      ],
    },
    { id: 'notes', question: 'Anything else?', selection: 'single', options: [] },
  ],
};
const answers = [
  { questionId: 'notes', selectedOptionIds: [], text: 'No car', skipped: false },
  { questionId: 'destination', selectedOptionIds: ['city'], text: '', skipped: false },
  {
    questionId: 'experience',
    selectedOptionIds: ['food', 'nature'],
    text: 'Walking distance',
    skipped: false,
  },
];

test('correlates mixed answers by ID even when prompts repeat and answers arrive out of order', () => {
  const parsed = AgentUserQuestionsSchema.parse(request);
  const response = AgentRespondQuestionSchema.parse({
    sessionId: 'session',
    turnId: 'turn',
    toolCallId: 'call',
    answer: { answers },
  });
  expect(() => validateUserAnswers(parsed, response.answer)).not.toThrow();
  expect(() =>
    validateUserAnswers(parsed, {
      answers: [answers[0], { ...answers[1], selectedOptionIds: ['food'] }, answers[2]],
    }),
  ).toThrow();
});

test.each(
  [
    answers.slice(0, 2),
    [answers[0], answers[1], answers[1]],
    [{ ...answers[0], questionId: 'unknown' }, answers[1], answers[2]],
    [{ ...answers[0], text: '   ' }, answers[1], answers[2]],
    [answers[0], answers[1], { ...answers[2], skipped: true }],
    [answers[0], answers[1], { ...answers[2], selectedOptionIds: ['food', 'food'] }],
  ].map((invalid) => [invalid] as const),
)('rejects partial, duplicate, unknown and invalid question answers: %j', (invalid) => {
  expect(() => validateUserAnswers(request, { answers: invalid })).toThrow();
});

test('requires an explicit empty skipped answer for every question', () => {
  expect(() =>
    validateUserAnswers(request, {
      answers: answers.map((answer) => ({
        ...answer,
        selectedOptionIds: [],
        text: '',
        skipped: true,
      })),
    }),
  ).not.toThrow();
});

test('bounds the model input and rejects ambiguous question or option identities', () => {
  expect(AgentUserQuestionsSchema.safeParse(request).success).toBe(true);
  expect(AgentUserQuestionsSchema.safeParse({ questions: [] }).success).toBe(false);
  expect(
    AgentUserQuestionsSchema.safeParse({
      questions: Array.from({ length: 9 }, (_, i) => ({ ...request.questions[0], id: String(i) })),
    }).success,
  ).toBe(false);
  expect(
    AgentUserQuestionsSchema.safeParse({ questions: [request.questions[0], request.questions[0]] })
      .success,
  ).toBe(false);
  expect(
    AgentUserQuestionsSchema.safeParse({
      questions: [
        {
          ...request.questions[0],
          options: [
            { id: 'a', label: 'A' },
            { id: 'a', label: 'B' },
          ],
        },
      ],
    }).success,
  ).toBe(false);
});

test('retains bounded before/after review content through the serialized question contract', () => {
  const question = {
    ...request.questions[0]!,
    description: 'Changes affect the local Skill.',
    textChanges: [
      { before: 'Optional desktop copy', after: '', reason: 'Unavailable on this device' },
    ],
  };
  expect(AgentUserQuestionsSchema.parse({ questions: [question] }).questions[0]).toEqual(question);
  expect(
    AgentUserQuestionsSchema.safeParse({
      questions: [
        { ...question, textChanges: Array.from({ length: 4 }, () => question.textChanges[0]) },
      ],
    }).success,
  ).toBe(false);
  expect(
    AgentUserQuestionsSchema.safeParse({
      questions: [
        { ...question, textChanges: [{ ...question.textChanges[0], before: 'x'.repeat(4001) }] },
      ],
    }).success,
  ).toBe(false);
});

const base = { id: 'count', question: 'How many?', selection: 'single', options: [] } as const;
const slider = { kind: 'slider', min: 1, max: 10 };

test.each([
  { ...base, control: { ...slider, max: 1 } },
  { ...base, control: { ...slider, max: 1000001 } },
  { ...base, control: { ...slider, min: 1.5 } },
  { ...base, control: { kind: 'switch', min: 0 } },
  { ...base, control: slider, options: [{ id: 'item', label: 'A' }] },
  { ...base, control: slider, selection: 'multiple' },
  { ...base, control: slider, textChanges: [{ before: 'X', after: 'Y', reason: 'Z' }] },
])('rejects conflicting or unbounded control %#', (item) => {
  expect(AgentUserQuestionsSchema.safeParse({ questions: [item] }).success).toBe(false);
});

test.each([
  [slider, ['1', '10'], ['11', '0', '1.2', '03', '1e1', 'true']],
  [{ ...slider, kind: 'integer' }, ['2'], ['-1', '0x2', '2.0']],
  [{ kind: 'switch' }, ['true', 'false'], ['yes', '1', 'False']],
] as const)('validates canonical answers to %j', (control, allowed, invalid) => {
  const request = AgentUserQuestionsSchema.parse({ questions: [{ ...base, control }] });
  function validate(text: string, skipped = false) {
    validateUserAnswers(request, {
      answers: [{ questionId: 'count', text, selectedOptionIds: [], skipped }],
    });
  }
  for (const value of allowed) expect(() => validate(value)).not.toThrow();
  for (const value of invalid) expect(() => validate(value)).toThrow();
  expect(() => validate('', true)).not.toThrow();
  expect(() => validate('false', true)).toThrow();
});
