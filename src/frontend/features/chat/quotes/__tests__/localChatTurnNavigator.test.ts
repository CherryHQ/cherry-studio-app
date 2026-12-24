import { localChatTurnNavigator } from '../localChatTurnNavigator';

test('local turns carry the active branch into in-window restoration and return the actual jump outcome', async () => {
  const signal = new AbortController().signal;
  const get = jest.fn().mockResolvedValue({
    activeNodeId: 'branch',
    items: [{ id: 'question', preview: 'Hello' }],
  });
  const openTurn = jest
    .fn()
    .mockResolvedValueOnce({ state: 'retryable', reason: 'branch-changed' })
    .mockResolvedValueOnce({ state: 'unavailable' });
  const turns = localChatTurnNavigator({ get }, 'session', openTurn);
  const page = await turns.read(undefined, signal);
  expect(get).toHaveBeenCalledWith('/agent-sessions/session/messages/turns', { signal });
  expect(turns.queryKey).toEqual(['/agent-sessions/session/messages', 'turns']);
  const scroll = jest.fn();
  await expect(turns.jump(page.items[0]!, scroll)).resolves.toBe('retryable');
  expect(openTurn).toHaveBeenCalledWith(
    { sourceMessageId: 'question', requestId: expect.any(String) },
    { activeNodeId: 'branch', scrollToMessage: scroll },
  );
  await expect(turns.jump({ id: 'other', preview: '' }, scroll)).resolves.toBe('unavailable');
  expect(openTurn).toHaveBeenLastCalledWith(
    { sourceMessageId: 'other', requestId: expect.any(String) },
    undefined,
  );
});
