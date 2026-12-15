import { createEmployeeStreamParser } from '../employeeSnapshots';

const baseView = {
  messages: [],
  pending: [],
  run: null,
  canApprove: false,
  idempotentSubmit: true,
};

it('joins chunked CRLF, multiline data and heartbeat frames without exposing partial events', () => {
  const events: unknown[] = [];
  const parse = createEmployeeStreamParser((value) => events.push(value));
  parse(': heartbeat\r');
  parse('\n\r\ndata: {"type":"snapshot",\r');
  parse(`\ndata: "snapshot":${JSON.stringify(baseView)}}\r`);
  expect(events).toEqual([]);
  parse('\n\r');
  parse('\n');
  expect(events).toEqual([{ type: 'reset', view: baseView, streamDone: true }]);
});

it('ignores unknown event types and normalizes running v1 snapshots without streamDone', () => {
  const events: unknown[] = [];
  const parse = createEmployeeStreamParser((value) => events.push(value));
  const runningView = { ...baseView, run: { requestId: 'r1', state: 'running' as const } };
  parse('data: {"type":"ping"}\n\n');
  parse(`data: {"type":"snapshot","snapshot":${JSON.stringify(runningView)}}\n\n`);
  expect(events).toEqual([{ type: 'reset', view: runningView }]);
});

it('parses v2 incremental stream events', () => {
  const events: unknown[] = [];
  const parse = createEmployeeStreamParser((value) => events.push(value));
  parse(
    `data: ${JSON.stringify({
      type: 'live-delta',
      stepId: 's1',
      deltas: [{ partIndex: 0, type: 'text', textDelta: 'hi' }],
    })}\n\n`,
  );
  parse(
    `data: ${JSON.stringify({
      type: 'finalize',
      run: { requestId: 'r1', state: 'done' },
      streamDone: true,
      replies: [],
    })}\n\n`,
  );
  expect(events).toEqual([
    {
      type: 'live-delta',
      stepId: 's1',
      deltas: [{ partIndex: 0, type: 'text', textDelta: 'hi' }],
    },
    {
      type: 'finalize',
      run: { requestId: 'r1', state: 'done' },
      streamDone: true,
      replies: [],
    },
  ]);
});

it('throws unsupported on malformed JSON or unterminated frames exceeding 8 MiB', () => {
  const parse = createEmployeeStreamParser(() => {});
  expect(() => parse('data: {not-json\n\n')).toThrow('unsupported');
  expect(() => parse('data: ' + 'x'.repeat(8 * 1024 * 1024))).toThrow('unsupported');
});
