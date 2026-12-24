import { DOCUMENT_EXPORT_MAX_SECTIONS } from '@/shared/contracts/documentExport';
import { tagAgentAvatarImage } from '@/shared/data/types/agentAvatar';

import { localChatShareTarget } from '../localChatShareTarget';
import { prepareExportAgentAvatar } from '../prepareExportAgentAvatar';

jest.mock('../prepareExportAgentAvatar', () => ({ prepareExportAgentAvatar: jest.fn() }));

test('selectable local IDs span saved pages in chronological order without in-flight or system rows', async () => {
  const get = jest
    .fn()
    .mockResolvedValueOnce({
      items: [
        { id: 'pending', role: 'assistant', status: 'pending' },
        { id: 'live', role: 'assistant', status: 'streaming' },
        { id: 'answer', role: 'assistant', status: 'success' },
      ],
      nextCursor: 'older',
    })
    .mockResolvedValueOnce({
      items: [
        { id: 'question', role: 'user', status: 'success' },
        { id: 'system', role: 'system', status: 'success' },
      ],
    });
  const target = localChatShareTarget({ get }, 'session');
  const signal = new AbortController().signal;
  await expect(target.readSelectableIds(signal)).resolves.toEqual(['question', 'answer']);
  expect(get).toHaveBeenLastCalledWith('/agent-sessions/session/messages', {
    query: { cursor: 'older', limit: DOCUMENT_EXPORT_MAX_SECTIONS + 1 },
    signal,
  });
});

test('keeps the overflow row for the export limit without paging through the rest of the session', async () => {
  const items = Array.from({ length: DOCUMENT_EXPORT_MAX_SECTIONS + 1 }, (_, index) => ({
    id: String(index),
    role: 'user',
    status: 'success',
  }));
  const get = jest.fn().mockResolvedValueOnce({ items, nextCursor: 'older' });
  const target = localChatShareTarget({ get }, 'session');
  await expect(target.readSelectableIds(new AbortController().signal)).resolves.toHaveLength(
    items.length,
  );
  expect(get).toHaveBeenCalledTimes(1);
});

test('selection reads the requested snapshot, fills missing citations and retries a rotated avatar once', async () => {
  const uuid = '00000000-0000-4000-8000-000000000001';
  const get = jest
    .fn()
    .mockResolvedValueOnce({
      session: { name: 'Saved session', agentId: 'agent' },
      assistantAvatar: tagAgentAvatarImage(`${uuid}.${uuid}.webp`),
      messages: [
        {
          id: 'answer',
          role: 'assistant',
          status: 'success',
          inferenceSnapshot: {
            status: 'supported',
            snapshot: { model: { name: ' Saved model ' } },
          },
          parts: [
            { id: 'text', type: 'text', text: 'Answer [cite:known] [cite:missing]', state: 'done' },
            { id: 'source', type: 'source-url', sourceId: 'known', url: 'https://example.com' },
          ],
        },
      ],
    })
    .mockResolvedValueOnce({ avatarUri: 'file:///new.webp' });
  const avatar = { kind: 'image', base64: 'saved' } as const;
  jest
    .mocked(prepareExportAgentAvatar)
    .mockResolvedValueOnce({ kind: 'emoji', value: '🍒' })
    .mockResolvedValueOnce(avatar);
  const extra = [{ id: 'missing', title: 'Earlier source' }];
  const readCitations = jest.fn(async () => extra);
  const target = localChatShareTarget({ get }, 'session', readCitations);
  const signal = new AbortController().signal;
  const snapshot = await target.prepareSelection(['answer'], signal);
  expect(get.mock.calls).toEqual([
    ['/agent-sessions/session/messages/selection', { query: { ids: ['answer'] }, signal }],
    ['/agents/agent', { signal }],
  ]);
  expect(readCitations.mock.calls).toEqual([['answer', ['missing'], signal]]);
  expect(snapshot).toMatchObject({
    title: 'Saved session',
    assistantAvatar: avatar,
    messages: [{ id: 'answer', modelName: 'Saved model', citationSources: extra }],
  });
});
