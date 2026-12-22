import type { MessageListItem } from '../../types';
import { messageKeyExtractor } from '../messageListLayout';

test('keeps one row for the answers to a question, so switching updates it in place', () => {
  const answer = (id: string): MessageListItem => ({
    branch: { key: 'answers:q1', siblings: [] },
    data: {},
    id,
    role: 'assistant',
    status: 'success',
  });
  expect(messageKeyExtractor(answer('a1'))).toBe(messageKeyExtractor(answer('a2')));
  expect(messageKeyExtractor({ data: {}, id: 'q1', role: 'user', status: 'success' })).toBe('q1');
});
