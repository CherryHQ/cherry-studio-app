import { createChatSearchHandoff, getChatSearchMatch } from '../chatSearchHandoff';

jest.mock('expo-crypto', () => {
  let id = 0;
  return { randomUUID: () => String(++id) };
});

test('keeps the displayed sentence and exact hit only for the latest selected message', () => {
  const result = { sessionId: 's', messageId: 'a', snippet: '…先去江边。约在白石咖啡集合。下午…' };
  const first = createChatSearchHandoff(result, '咖啡');
  expect(getChatSearchMatch(first, 's', 'a')).toEqual({
    text: '约在白石咖啡集合',
    start: 4,
    length: 2,
  });
  expect(getChatSearchMatch(first, 's', 'b')).toBeUndefined();
  expect(getChatSearchMatch(first, 'other', 'a')).toBeUndefined();

  const second = createChatSearchHandoff(
    { ...result, snippet: 'Meet at Cherry Studio. Then leave.' },
    '"cherry   studio"',
  );
  expect(getChatSearchMatch(first, 's', 'a')).toBeUndefined();
  expect(getChatSearchMatch(second, 's', 'a')).toEqual({
    text: 'Meet at Cherry Studio',
    start: 8,
    length: 13,
  });
});

test('does not pass a guessed position when the preview has no matching range', () => {
  const token = createChatSearchHandoff(
    { sessionId: 's', messageId: 'a', snippet: 'A preview' },
    'absent',
  );
  expect(getChatSearchMatch(token, 's', 'a')).toBeUndefined();
});
