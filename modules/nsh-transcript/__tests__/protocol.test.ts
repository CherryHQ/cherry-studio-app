import { createTranscriptChannel } from '../channel';
import { parseTranscriptEvent, type TranscriptPacket, type TranscriptRow } from '../protocol';
import { appearance, answer, question } from './_fixtures';

function reader() {
  const packets: TranscriptPacket[] = [];
  const channel = createTranscriptChannel((json) => packets.push(JSON.parse(json)));
  return {
    channel,
    packets,
    offer: (...rows: TranscriptRow[]) => channel.offer({ rows, appearance }),
  };
}

test('coalesces streams only against acknowledged text and ignores stale confirmations', () => {
  const { offer, packets, channel } = reader();
  offer(question, answer('你'));
  offer(question, answer('你好'));
  offer(question, answer('你好 👋'));
  expect(packets).toEqual([
    { sequence: 1, order: ['q', 'a'], appearance, changes: [question, answer('你')] },
  ]);
  expect(channel.acknowledge(2)).toBe(false);
  expect(channel.acknowledge(1)).toBe(true);
  expect(packets[1]).toEqual({ sequence: 2, changes: [{ ...answer('好 👋'), append: true }] });
  offer(question, answer('你好 👋', false));
  expect(channel.acknowledge(1)).toBe(false);
  expect(packets).toHaveLength(2);
  channel.acknowledge(2);
  expect(packets[2]).toEqual({ sequence: 3, changes: [{ ...answer('', false), append: true }] });
  channel.acknowledge(3);
  offer({ ...question }, answer('你好 👋', false));
  expect(channel.waiting).toBe(false);
  expect(packets).toHaveLength(3);
});

test('a tail append carries only the suffix even in a long history with image and process metadata', () => {
  const { offer, channel, packets } = reader();
  const rows = Array.from({ length: 500 }, (_, i) => ({ ...question, id: 'q' + i }));
  const meta = {
    model: 'Model A',
    process: [{ index: 0, label: 'Search', status: 'Finished' }],
    files: [
      { index: 1, label: 'image.webp', image: true, thumbnail: 'data:image/webp;base64,AA==' },
    ],
  };
  const text = '你好'.repeat(10_000);
  offer(...rows, { ...answer(text), meta });
  channel.acknowledge(1);
  offer(...rows, { ...answer(text + '，世界'), meta: { ...meta } });
  expect(packets[1]).toEqual({
    sequence: 2,
    changes: [{ ...answer('，世界'), append: true, keepMeta: true }],
  });
});

test('prepends history, removes a row, replaces edited text and changes theme independently', () => {
  const { offer, packets, channel } = reader();
  const original = answer('Old');
  const earlier = { ...question, id: 'earlier', text: 'Previous question' };
  offer(question, original);
  channel.acknowledge(1);
  offer(earlier, question, original);
  expect(packets[1]).toEqual({ sequence: 2, order: ['earlier', 'q', 'a'], changes: [earlier] });
  channel.acknowledge(2);
  const revised = answer('New', false);
  offer(question, revised);
  expect(packets[2]).toEqual({ sequence: 3, order: ['q', 'a'], changes: [revised] });
  channel.acknowledge(3);
  const next = { ...appearance, fontSize: 18 };
  channel.offer({ rows: [question, revised], appearance: next });
  expect(packets[3]).toEqual({ sequence: 4, appearance: next, changes: [] });
});

test('a newly mounted reader gets a complete snapshot even when ids match a previous view', () => {
  const old = reader();
  old.offer(question, answer('old'));
  const fresh = reader();
  fresh.offer(question, answer('old plus more'));
  old.channel.acknowledge(1);
  expect(fresh.channel.waiting).toBe(true);
  expect(fresh.packets[0].changes).toEqual([question, answer('old plus more')]);
});

test('restores one reading anchor and follows only the next explicit send', () => {
  const { packets, channel } = reader();
  const snapshot = {
    rows: [question, answer('Reading')],
    appearance,
    initialMessageId: question.id,
    initialOffset: 32,
    enteringMessageId: question.id,
  };
  channel.offer(snapshot);
  expect(packets[0]?.initialMessageId).toBe(question.id);
  expect(packets[0]?.initialOffset).toBe(32);
  expect(packets[0]?.followSend).toBeUndefined();
  channel.acknowledge(1);
  channel.offer({ ...snapshot, rows: [question, answer('Reading more')] });
  expect(packets[1]?.initialMessageId).toBeUndefined();
  expect(packets[1]?.initialOffset).toBeUndefined();
  expect(packets[1]?.followSend).toBeUndefined();
  channel.acknowledge(2);
  const nextQuestion = { ...question, id: 'q2' };
  const next = {
    ...snapshot,
    rows: [...snapshot.rows, nextQuestion],
    enteringMessageId: nextQuestion.id,
  };
  channel.offer(next);
  expect(packets[2]?.followSend).toBe(true);
  channel.acknowledge(3);
  channel.offer({ ...next, rows: [...next.rows, { ...answer('new'), id: 'a2' }] });
  expect(packets[3]?.followSend).toBeUndefined();
});

test('keeps a send across coalesced frames and does not follow a cancelled send', () => {
  const { offer, channel, packets } = reader();
  offer(question);
  const next = { ...question, id: 'queued' };
  channel.offer({ appearance, rows: [question], enteringMessageId: next.id });
  offer(question, next);
  channel.acknowledge(1);
  expect(packets[1]).toMatchObject({ followSend: true, order: ['q', 'queued'] });
  channel.offer({ appearance, rows: [question, next], enteringMessageId: 'cancelled' });
  offer(question, next, answer('Settled'));
  channel.acknowledge(2);
  expect(packets[2]?.followSend).toBeUndefined();
});

test('does not re-send finished steps during text streaming and clears stale metadata', () => {
  const { offer, packets, channel } = reader();
  const meta = { process: [{ index: 0, label: 'Search' }] };
  offer({ ...answer('A'), meta });
  channel.acknowledge(1);
  offer({ ...answer('AB'), meta: { ...meta } });
  expect(packets[1].changes).toEqual([{ ...answer('B'), keepMeta: true, append: true }]);
  channel.acknowledge(2);
  offer(answer('ABC'));
  expect(packets[2].changes).toEqual([{ ...answer('C'), append: true }]);
});

test('queues a turn jump behind a patch and waits for the exact target to be confirmed', async () => {
  const { offer, packets, channel } = reader();
  offer(question, answer('A'));
  const queued = channel.scrollToMessage('q');
  offer(question, answer('AB'));
  expect(packets).toHaveLength(1);
  channel.acknowledge(1);
  expect(packets[1]).toMatchObject({ sequence: 2, scrollTo: 'q', changes: [{ text: 'B' }] });
  channel.acknowledge(2, 'a');
  expect(await queued).toBe(false);
  const success = channel.scrollToMessage('q');
  expect(packets[2]).toEqual({ sequence: 3, scrollTo: 'q', changes: [] });
  channel.acknowledge(3, 'q');
  expect(await success).toBe(true);
});

test('cannot confirm superseded jumps, removed rows or a jump after unmount', async () => {
  const { offer, channel } = reader();
  offer(question, answer('A'));
  channel.acknowledge(1);
  expect(await channel.scrollToMessage('unknown')).toBe(false);
  const first = channel.scrollToMessage('q');
  const second = channel.scrollToMessage('a');
  expect(await first).toBe(false);
  channel.acknowledge(2, 'q');
  offer(question);
  channel.acknowledge(3, 'a');
  expect(await second).toBe(false);
  const pending = channel.scrollToMessage('q');
  channel.cancelJump();
  expect(await pending).toBe(false);
});

test('accepts only typed events and drops any host authority the payload claims', () => {
  for (const data of [
    'not json',
    'null',
    '{}',
    '{"kind":"delete","id":"a"}',
    '{"kind":"step","id":"a","index":-1}',
    '{"kind":"file","id":"a","index":0.5}',
    '{"kind":"quote","id":"a","value":false}',
    '{"kind":"position","id":"a","offset":0,"progress":2}',
  ])
    expect(parseTranscriptEvent(data)).toBeUndefined();
  expect(
    parseTranscriptEvent('{"kind":"file","id":"a","index":0,"uri":"file:///private"}'),
  ).toEqual({ kind: 'file', id: 'a', index: 0 });
  expect(parseTranscriptEvent('{"kind":"next","id":"a","targetId":"other"}')).toBeUndefined();
  expect(parseTranscriptEvent('{"kind":"toolbar","id":"a","value":"copy","text":"other"}')).toEqual(
    {
      kind: 'toolbar',
      id: 'a',
      value: 'copy',
    },
  );
  expect(parseTranscriptEvent('{"kind":"toolbar","id":"a","value":42}')).toBeUndefined();
});
