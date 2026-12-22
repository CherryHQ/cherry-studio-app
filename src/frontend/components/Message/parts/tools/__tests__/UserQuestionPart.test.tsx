import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ToolMessagePart } from '../toolPartState';
import { UserQuestionPart } from '../UserQuestionPart';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('../GenericToolPart', () => ({ GenericToolPart: () => null }));

let renderer: ReactTestRenderer;
afterEach(() => {
  act(() => renderer.unmount());
});
function render(input: unknown, output: unknown) {
  const part = {
    type: 'dynamic-tool',
    toolName: 'ask_user_question',
    toolCallId: 'call',
    state: 'output-available',
    input,
    output,
  } as ToolMessagePart;
  act(() => {
    renderer = create(<UserQuestionPart part={part} />);
  });
  return renderer.root;
}
const texts = (root: ReactTestRenderer['root']) =>
  root.findAllByType(Text).map((node) => node.props.children);

test('shows all questions with the answers bound by ID, including a skipped question', () => {
  const root = render(
    {
      questions: [
        {
          id: 'first',
          question: 'Where?',
          selection: 'single',
          options: [{ id: 'a', label: 'Hangzhou' }],
        },
        {
          id: 'second',
          question: 'What?',
          selection: 'multiple',
          options: [
            { id: 'a', label: 'Food' },
            { id: 'b', label: 'Nature' },
          ],
        },
        { id: 'third', question: 'Notes?', selection: 'single', options: [] },
      ],
    },
    {
      answers: [
        { questionId: 'third', selectedOptionIds: [], text: '', skipped: true },
        {
          questionId: 'second',
          selectedOptionIds: ['b', 'a'],
          text: 'Walking distance',
          skipped: false,
        },
        { questionId: 'first', selectedOptionIds: ['a'], text: '', skipped: false },
      ],
    },
  );
  expect(texts(root)).toEqual([
    'Where?',
    'Hangzhou',
    'What?',
    'Food\nNature\nWalking distance',
    'Notes?',
    'chat.question.skipped',
  ]);
});

test('ignores auxiliary selected-option metadata in the persisted result', () => {
  const root = render(
    {
      questions: [
        {
          id: 'first',
          question: 'Where?',
          selection: 'single',
          options: [
            { id: 'a', label: 'Hangzhou' },
            { id: 'b', label: 'Suzhou' },
          ],
        },
      ],
    },
    {
      answers: [{ questionId: 'first', selectedOptionIds: ['b'], text: 'No car', skipped: false }],
      selectedOptions: [{ questionId: 'first', options: [{ id: 'b', label: 'Suzhou' }] }],
    },
  );
  expect(texts(root)).toEqual(['Where?', 'Suzhou\nNo car']);
});

test('does not present incomplete persisted answers as completed', () => {
  const root = render(
    {
      questions: [
        { id: 'first', question: 'Where?', selection: 'single', options: [] },
        { id: 'second', question: 'Notes?', selection: 'single', options: [] },
      ],
    },
    { answers: [{ questionId: 'first', selectedOptionIds: [], text: 'Hangzhou', skipped: false }] },
  );
  expect(texts(root)).toEqual(['Where?', 'chat.question.closed', 'Notes?', 'chat.question.closed']);
});

test('displays an explicit false preference separately from an unanswered switch', () => {
  const base = { selection: 'single', options: [], control: { kind: 'switch' } };
  const root = render(
    {
      questions: [
        { ...base, id: 'wifi', question: 'Wi-Fi?' },
        { ...base, id: 'meal', question: 'Meal?' },
      ],
    },
    {
      answers: [
        { questionId: 'wifi', text: 'false', selectedOptionIds: [], skipped: false },
        { questionId: 'meal', text: '', selectedOptionIds: [], skipped: true },
      ],
    },
  );
  expect(texts(root)).toEqual(['Wi-Fi?', 'chat.interactive.off', 'Meal?', 'chat.question.skipped']);
});
