import { createAskUserQuestionTool } from '../askUserQuestionTool';

test('resuming a controlled question validates the stored answer without starting another wait', async () => {
  const ask = jest.fn();
  const tool = createAskUserQuestionTool(ask);
  const input = {
    questions: [
      {
        id: 'enabled',
        question: 'Include extras?',
        selection: 'single',
        options: [],
        control: { kind: 'switch' },
      },
    ],
  };
  expect(tool.parseQuestion?.(input)).toEqual(input);
  expect(JSON.stringify(tool.inputSchema)).toContain('slider');
  const resume = (text: string) =>
    tool.execute({
      toolCallId: 'call',
      turnId: 'turn',
      signal: new AbortController().signal,
      input,
      answer: { answers: [{ questionId: 'enabled', selectedOptionIds: [], text, skipped: false }] },
    });
  await expect(resume('maybe')).rejects.toThrow();
  await expect(resume('false')).resolves.toMatchObject({
    value: { answers: [{ text: 'false', skipped: false }] },
  });
  expect(ask).not.toHaveBeenCalled();
});
