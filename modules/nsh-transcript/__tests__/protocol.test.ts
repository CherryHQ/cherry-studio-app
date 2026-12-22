import { createTranscriptChannel } from '../channel';
import { parseTranscriptEvent, type TranscriptPacket } from '../protocol';

function reader() {
  const packets: TranscriptPacket[] = [];
  const channel = createTranscriptChannel((json) => packets.push(JSON.parse(json)));
  return { channel, packets, offer: (...order: string[]) => channel.offer({ order }) };
}

test('coalesces history changes and never re-sends an unchanged order', () => {
  const { offer, channel, packets } = reader();
  channel.offer({ order: ['q', 'a'], initialMessageId: 'q', initialOffset: 10 });
  offer('earlier', 'q', 'a');
  offer('oldest', 'earlier', 'q', 'a');
  expect(packets).toEqual([
    { sequence: 1, order: ['q', 'a'], initialMessageId: 'q', initialOffset: 10 },
  ]);
  expect(channel.acknowledge(2)).toBe(false);
  expect(channel.acknowledge(1)).toBe(true);
  expect(packets[1]).toEqual({ sequence: 2, order: ['oldest', 'earlier', 'q', 'a'] });
  channel.acknowledge(2);
  offer('oldest', 'earlier', 'q', 'a');
  expect(channel.waiting).toBe(false);
  expect(packets).toHaveLength(2);
  offer('q', 'a');
  expect(packets[2]).toEqual({ sequence: 3, order: ['q', 'a'] });
});

test('follows a send once, even if it settles before acknowledgement', () => {
  const { offer, channel, packets } = reader();
  offer('q');
  channel.offer({ order: ['q'], enteringMessageId: 'queued' });
  offer('q', 'queued');
  channel.acknowledge(1);
  expect(packets[1]).toEqual({ sequence: 2, followEnd: true, order: ['q', 'queued'] });
  channel.offer({ order: ['q', 'queued'], enteringMessageId: 'cancelled' });
  offer('q', 'queued', 'a');
  channel.acknowledge(2);
  expect(packets[2]?.followEnd).toBeUndefined();
});

test('queues a jump until the current order is applied and verifies the target', async () => {
  const { offer, channel, packets } = reader();
  offer('q', 'a');
  const queued = channel.scrollToMessage('q');
  expect(packets).toHaveLength(1);
  channel.acknowledge(1);
  expect(packets[1]).toEqual({ sequence: 2, scrollTo: 'q' });
  channel.acknowledge(2, 'a');
  expect(await queued).toBe(false);
  const success = channel.scrollToMessage('q');
  channel.acknowledge(3, 'q');
  expect(await success).toBe(true);
});

test('cannot confirm superseded jumps, removed rows or a jump after unmount', async () => {
  const { offer, channel } = reader();
  offer('q', 'a');
  channel.acknowledge(1);
  expect(await channel.scrollToMessage('unknown')).toBe(false);
  const first = channel.scrollToMessage('q');
  const second = channel.scrollToMessage('a');
  expect(await first).toBe(false);
  channel.acknowledge(2, 'q');
  offer('q');
  channel.acknowledge(3, 'a');
  expect(await second).toBe(false);
  const pending = channel.scrollToMessage('q');
  channel.cancelJump();
  expect(await pending).toBe(false);
});

test('the standard scroll button supersedes a jump already in flight', async () => {
  const { offer, channel, packets } = reader();
  offer('q');
  channel.acknowledge(1);
  const pending = channel.scrollToMessage('q');
  channel.scrollToEnd();
  expect(await pending).toBe(false);
  channel.acknowledge(2, 'q');
  expect(packets[2]).toEqual({ sequence: 3, followEnd: true });
});

test('the list cannot issue message actions or report malformed positions', () => {
  for (const data of [
    '{',
    'null',
    '[]',
    '{"kind":"mounted","ids":[3]}',
    '{"kind":"position","id":"q","offset":1,"progress":2,"tailVisible":false}',
    '{"kind":"file","id":"q","index":0}',
    '{"kind":"toolbar","id":"q","value":"delete"}',
    '{"kind":"link","id":"a","value":"https://example.org"}',
  ]) {
    expect(parseTranscriptEvent(data)).toBeUndefined();
  }
  expect(parseTranscriptEvent('{"kind":"mounted","ids":["q"],"action":"delete"}')).toEqual({
    kind: 'mounted',
    ids: ['q'],
  });
});
