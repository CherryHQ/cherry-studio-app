import { createTranscriptChannel } from '../channel';
import { parseTranscriptEvent, type TranscriptPacket } from '../protocol';

function reader() {
  const packets: TranscriptPacket[] = [];
  const channel = createTranscriptChannel('active', (json) => packets.push(JSON.parse(json)));
  return { channel, packets, offer: (...order: string[]) => channel.offer({ order }) };
}

test('coalesces history changes and never re-sends an unchanged order', () => {
  const { offer, channel, packets } = reader();
  channel.offer({ order: ['q', 'a'], initialMessageId: 'q', initialOffset: 10 });
  offer('earlier', 'q', 'a');
  offer('oldest', 'earlier', 'q', 'a');
  expect(packets).toEqual([
    {
      windowId: 'active',
      sequence: 1,
      order: ['q', 'a'],
      initialMessageId: 'q',
      initialOffset: 10,
    },
  ]);
  expect(channel.acknowledge(2)).toBe(false);
  expect(channel.acknowledge(1)).toBe(true);
  expect(packets[1]).toEqual({
    windowId: 'active',
    sequence: 2,
    order: ['oldest', 'earlier', 'q', 'a'],
  });
  channel.acknowledge(2);
  offer('oldest', 'earlier', 'q', 'a');
  expect(channel.waiting).toBe(false);
  expect(packets).toHaveLength(2);
  offer('q', 'a');
  expect(packets[2]).toEqual({ windowId: 'active', sequence: 3, order: ['q', 'a'] });
});

test('follows a send once, even if it settles before acknowledgement', () => {
  const { offer, channel, packets } = reader();
  offer('q');
  channel.offer({ order: ['q'], enteringMessageId: 'queued' });
  offer('q', 'queued');
  channel.acknowledge(1);
  expect(packets[1]).toEqual({
    windowId: 'active',
    sequence: 2,
    followEnd: true,
    order: ['q', 'queued'],
  });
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
  expect(packets[1]).toEqual({ windowId: 'active', sequence: 2, scrollTo: 'q' });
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
  expect(packets[2]).toEqual({ windowId: 'active', sequence: 3, followEnd: true });
});

test('keeps the latest branch and rejects stale, disabled and unregistered actions', async () => {
  const { offer, channel, packets } = reader();
  const first = jest.fn();
  const current = jest.fn();
  offer('answer');
  const detach = channel.bind('answer', { role: 'assistant', text: 'Old' }, [
    { id: 'copy', onPress: first },
  ]);
  channel.acknowledge(1);
  const old = packets[1]!.rows![0]!;
  channel.bind('answer', { role: 'assistant', text: 'Partial' });
  const release = channel.bind('answer', { role: 'assistant', text: 'Current' }, [
    { id: 'copy', onPress: current },
    { id: 'retry', disabled: true, onPress: first },
  ]);
  detach();
  await Promise.resolve();
  expect(packets).toHaveLength(2);
  channel.invoke('answer', old.revision, 'copy');
  channel.acknowledge(2);
  const rows = packets[2]!.rows!;
  expect(rows.map(({ row }) => row.text)).toEqual(['Current']);
  const { revision } = rows[0]!;
  channel.invoke('answer', revision, 'retry');
  channel.invoke('answer', revision, 'delete');
  channel.invoke('answer', revision, 'copy');
  release();
  channel.invoke('answer', revision, 'copy');
  expect(first).not.toHaveBeenCalled();
  expect(current).toHaveBeenCalledTimes(1);
});

test('rejects malformed actions, direct resource requests and invalid positions', () => {
  for (const data of [
    '{',
    'null',
    '[]',
    '{"kind":"applied","sequence":1}',
    '{"windowId":"other","kind":"applied","sequence":1}',
    '{"windowId":"active","kind":"mounted","ids":[3]}',
    '{"windowId":"active","kind":"action","id":"q","action":"copy"}',
    '{"windowId":"active","kind":"action","id":"q","revision":1,"action":{}}',
    '{"windowId":"active","kind":"position","id":"q","offset":1,"progress":2,"tailVisible":false}',
    '{"windowId":"active","kind":"file","id":"q","index":0}',
    '{"windowId":"active","kind":"toolbar","id":"q","value":"delete"}',
    '{"windowId":"active","kind":"link","id":"a","value":"https://example.org"}',
  ]) {
    expect(parseTranscriptEvent(data, 'active')).toBeUndefined();
  }
  expect(
    parseTranscriptEvent(
      '{"windowId":"active","kind":"mounted","ids":["q"],"action":"delete"}',
      'active',
    ),
  ).toEqual({
    kind: 'mounted',
    ids: ['q'],
  });
});

test('part updates coalesce separately, and field edits cannot invoke buttons or other rows', () => {
  const { channel, offer, packets } = reader();
  offer('a');
  channel.bind('a', { role: 'assistant', text: 'Intro' });
  const edit = jest.fn();
  const press = jest.fn();
  const image = channel.bindPart(
    'a',
    'file:0',
    { kind: 'file', label: 'cat', thumbnail: 'small' },
    press,
  );
  const input = channel.bindPart(
    'a',
    'card:0.1',
    { kind: 'input', label: 'Name', field: 'mount-1' },
    edit,
  );
  channel.acknowledge(1);
  const [file, field] = packets[1]!.parts!;
  channel.invoke('a', file.revision, 'press', 'file:0');
  channel.invoke('a', field.revision, 'press', 'file:0');
  channel.invoke('a', file.revision, 'press', 'file:0', 'file:///other');
  expect(press).toHaveBeenCalledTimes(1);
  channel.invoke('a', field.revision, 'mount-1', 'card:0.1', 'A');
  input();
  channel.bindPart(
    'a',
    'card:0.1',
    { kind: 'input', label: 'Name', field: 'mount-1', value: 'A' },
    edit,
  );
  channel.invoke('a', field.revision, 'mount-1', 'card:0.1', 'AB');
  expect(edit.mock.calls).toEqual([['A'], ['AB']]);
  channel.acknowledge(2);
  expect(packets[2]?.parts).toHaveLength(1);
  expect(packets[2]?.rows).toBeUndefined();
  expect(JSON.stringify(packets[2])).not.toContain('small');
  channel.bindPart('a', 'card:0.1', { kind: 'input', label: 'Name', field: 'mount-2' }, edit);
  channel.invoke('a', field.revision, 'mount-1', 'card:0.1', 'late');
  image();
  channel.invoke('a', file.revision, 'press', 'file:0');
  expect(press).toHaveBeenCalledTimes(1);
  expect(edit).toHaveBeenCalledTimes(2);
});
