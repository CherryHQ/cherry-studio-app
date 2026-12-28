import { constants, createContext, runInContext } from 'node:vm';

import type { HostToWorkerMessage, WorkerToHostMessage } from '@earendil-works/pi-codemode/native';

import { querySchema } from '@/backend/services/file/tables/query';
import { officeInputSchemas } from '@/backend/services/office';

import { getFileWorkflow } from '../../../tools/workflow';
import type { RuntimeScriptSandbox } from '../../durableTypes';
import { createPiCodemodeSandbox, PI_CODEMODE_VM_SOURCE } from '../piCodemodeSandbox';

/** Exercise the exact bridge and upstream prelude in their own realm, without native execution. */
function driver(code: string, store: Record<string, string> = { previous: '7' }) {
  // An ordinary global: the prelude freezes globals, which a contextified sandbox object would
  // turn into undefined shadows of the realm's built-ins.
  const context = createContext(constants.DONT_CONTEXTIFY, { microtaskMode: 'afterEvaluate' });
  // The native realm starts without a console; the prelude installs its own.
  runInContext('delete globalThis.console', context);
  const messages: WorkerToHostMessage[] = [];
  const clock = jest.fn();
  const factory = runInContext(PI_CODEMODE_VM_SOURCE, context);
  const bridge = factory(
    (message: string) => messages.push(JSON.parse(message)),
    clock,
    JSON.stringify({
      code,
      tools: [
        { name: 'echo', jsName: 'echo', description: 'Echo' },
        ...['query_data', 'create_workbook', 'process_image'].map((name) => ({
          name,
          jsName: name,
          description: name,
        })),
        { name: 'bash', jsName: 'bash', description: 'Shell tool stub' },
        {
          name: 'mcp__calendar__list_events',
          jsName: 'mcp__calendar__list_events',
          description: 'List events',
        },
      ],
      globals: [{ name: 'api', spread: true }],
      store,
      pendingNamespaces: ['mcp__docs'],
      deterministic: { startedAt: 100, seed: 1 },
      fingerprint: 'test',
    }),
    'test-engine',
  );
  return {
    messages,
    clock,
    deliver: (message: HostToWorkerMessage) => bridge.deliver(JSON.stringify(message)),
    drain() {
      for (let attempt = 0; attempt < 10; attempt++) {
        runInContext('void 0', context);
        const state = bridge.drained();
        if (state !== 'again') return state;
      }
      throw new Error('The bridge did not drain.');
    },
  };
}

test('forwards late-bound namespaces to the native prelude', () => {
  const vm = driver('await tools.mcp.docs.search({ query: "example" })');
  expect(vm.drain()).toBe('idle');
  expect(vm.messages).toContainEqual(
    expect.objectContaining({ type: 'call', target: 'tool', name: 'mcp__docs__search' }),
  );
});

test('buffers out-of-order replies, acknowledges each drain, and returns upstream store writes', () => {
  const vm = driver(`
    const values = await Promise.all([tools.echo({ n: 1 }), tools.echo({ n: 2 })]);
    store('answer', values);
    return [load('previous'), ...values];
  `);
  expect(vm.drain()).toBe('idle');
  const calls = vm.messages.filter((message) => message.type === 'call');
  expect(calls).toHaveLength(2);
  expect(vm.messages).toContainEqual({ type: 'idle', seq: 0, issued: 2 });
  const second: HostToWorkerMessage = {
    type: 'result',
    id: calls[1]!.id,
    seq: 2,
    now: 150,
    ok: true,
    payload: '2',
  };
  vm.deliver(second);
  expect(() => vm.deliver(second)).toThrow('sequence');
  expect(vm.drain()).toBe('idle');
  vm.deliver({ type: 'result', id: calls[0]!.id, seq: 1, now: 200, ok: true, payload: '1' });
  expect(vm.drain()).toBe('done');
  expect(vm.clock.mock.calls).toEqual([[200], [200]]);
  expect(vm.messages).toContainEqual({ type: 'idle', seq: 1, issued: 2 });
  expect(vm.messages.at(-1)).toMatchObject({
    type: 'done',
    ok: true,
    value: '[7,1,2]',
    writes: '[["answer","[1,2]"]]',
    during: { seq: 2, issued: 2 },
  });
});

test('reuses saved script chunks and keeps an earlier creation receipt when a separate check fails', () => {
  const stored: Record<string, string> = {};
  for (const code of [
    `store('office.script', 'return ');`,
    `store('office.script', load('office.script') + '42;');`,
    `store('office.script', load('office.script').replace('42', '43'));`,
  ]) {
    const vm = driver(code, stored);
    expect(vm.drain()).toBe('done');
    const done = vm.messages.at(-1);
    if (done?.type !== 'done' || !done.ok) throw new Error('Expected a saved preparation stage');
    Object.assign(stored, Object.fromEntries(JSON.parse(done.writes)));
  }
  const create = driver(
    `
    const created = await tools.echo({ code: load('office.script') });
    store('office.result', created);
    return created;
  `,
    stored,
  );
  expect(create.drain()).toBe('idle');
  const call = create.messages.find((item) => item.type === 'call');
  if (!call || call.type !== 'call') throw new Error('Expected the creation call');
  expect(JSON.parse(call.args!)).toEqual({ code: 'return 43;' });
  create.deliver({
    type: 'result',
    id: call.id,
    seq: 1,
    now: 200,
    ok: true,
    payload: JSON.stringify({ fileEntryId: 'created-file' }),
  });
  expect(create.drain()).toBe('done');
  const created = create.messages.at(-1);
  if (created?.type !== 'done' || !created.ok) throw new Error('Expected successful creation');
  Object.assign(stored, Object.fromEntries(JSON.parse(created.writes)));

  const check = driver(
    `
    const created = load('office.result');
    await tools.echo({ fileEntryId: created.fileEntryId });
  `,
    stored,
  );
  expect(check.drain()).toBe('idle');
  const inspection = check.messages.find((item) => item.type === 'call');
  if (!inspection || inspection.type !== 'call') throw new Error('Expected the inspection call');
  expect(JSON.parse(inspection.args!)).toEqual({ fileEntryId: 'created-file' });
  check.deliver({
    type: 'result',
    id: inspection.id,
    seq: 1,
    now: 300,
    ok: false,
    payload: 'Inspection failed',
  });
  expect(check.drain()).toBe('done');
  expect(check.messages.at(-1)).toMatchObject({ type: 'done', ok: false });
  expect(check.messages.at(-1)).not.toHaveProperty('writes');
  expect(JSON.parse(stored['office.script']!)).toBe('return 43;');
  expect(JSON.parse(stored['office.result']!)).toEqual({ fileEntryId: 'created-file' });
});

test('does not expose native callbacks or nondeterministic collection APIs to scripts', () => {
  const vm = driver(
    'return [typeof emit, typeof clock, typeof input, typeof WeakRef, typeof FinalizationRegistry];',
  );
  expect(vm.drain()).toBe('done');
  expect(vm.messages.at(-1)).toMatchObject({
    type: 'done',
    ok: true,
    value: '["undefined","undefined","undefined","undefined","undefined"]',
  });
});

test.each(['tools', 'console', 'api'])('lets a script shadow the global %s binding', (name) => {
  const vm = driver(`
    const ${name} = 'local';
    return [${name}, typeof globalThis.tools.echo, typeof globalThis.console.log];
  `);
  expect(vm.drain()).toBe('done');
  expect(vm.messages.at(-1)).toMatchObject({
    type: 'done',
    ok: true,
    value: '["local","function","function"]',
  });
});

test('resolves unshadowed tools and console from the sandbox globals', () => {
  const vm = driver('return [tools === globalThis.tools, console === globalThis.console];');
  expect(vm.drain()).toBe('done');
  expect(vm.messages.at(-1)).toMatchObject({ type: 'done', ok: true, value: '[true,true]' });
});

test('routes discovery and normalized tool members through the native bridge', () => {
  const vm = driver(`
    return Promise.all([
      api('calendar.list_events'),
      tools.Bash({ command: 'example' }),
      tools.mcp.calendar.ListEvents({ date: '2026-12-11' }),
    ]);
  `);
  expect(vm.drain()).toBe('idle');
  const calls = vm.messages.filter((message) => message.type === 'call');
  expect(calls.map(({ target, name, args }) => [target, name, JSON.parse(args!)])).toEqual([
    ['global', 'api', ['calendar.list_events']],
    ['tool', 'bash', { command: 'example' }],
    ['tool', 'mcp__calendar__list_events', { date: '2026-12-11' }],
  ]);
  const results = ['list_events(args): Event[]', { exitCode: 0 }, ['meeting']];
  for (const [index, call] of calls.entries()) {
    vm.deliver({
      type: 'result',
      id: call.id,
      seq: index + 1,
      ok: true,
      payload: JSON.stringify(results[index]),
    });
  }
  expect(vm.drain()).toBe('done');
  expect(vm.messages.at(-1)).toMatchObject({
    type: 'done',
    ok: true,
    value: JSON.stringify(results),
  });
});

test('a local api initializer fails without making a discovery call', () => {
  const vm = driver('const api = await api("calendar");');
  expect(vm.drain()).toBe('done');
  expect(vm.messages.some((message) => message.type === 'call')).toBe(false);
  const done = vm.messages.at(-1);
  if (done?.type !== 'done' || done.ok) throw new Error('Expected a failed script');
  expect(JSON.parse(done.error)).toMatchObject({
    name: 'ReferenceError',
    message: expect.stringContaining("Cannot access 'api' before initialization"),
  });
});

test('a script that does not compile reports its error text ahead of the stack frames', () => {
  const vm = driver('const = 1;');
  const done = vm.messages.at(-1);
  if (done?.type !== 'done' || done.ok) throw new Error('Expected a failed script');
  const error = JSON.parse(done.error) as { name: string; message: string; stack: string };
  expect(error.name).toBe('SyntaxError');
  expect(error.message).not.toBe('');
  expect(error.stack.startsWith(`SyntaxError: ${error.message}`)).toBe(true);
});

test('cancellation during native admission waits for cleanup and never leaves the queued VM running', async () => {
  let input!: Parameters<RuntimeScriptSandbox['startBridge']>[0];
  let open!: (value: Awaited<ReturnType<RuntimeScriptSandbox['startBridge']>>) => void;
  const pending = new Promise<Awaited<ReturnType<RuntimeScriptSandbox['startBridge']>>>(
    (resolve) => {
      open = resolve;
    },
  );
  const sandbox = createPiCodemodeSandbox({
    fingerprint: 'test',
    startBridge: async (value) => {
      input = value;
      return pending;
    },
  })!;
  const controller = new AbortController();
  const run = sandbox.start('return 1', {
    startedAt: 100,
    seed: 1,
    signal: controller.signal,
    onCall() {},
  });
  await Promise.resolve();
  controller.abort();
  const cleanup = deferred();
  open({ post() {}, result: cleanup.promise });
  let settled = false;
  void run.result.then(() => {
    settled = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  expect(input.signal.aborted).toBe(true);
  expect(settled).toBe(false);
  cleanup.resolve('');
  await expect(run.result).resolves.toMatchObject({ ok: false, error: { kind: 'aborted' } });
  await sandbox.close();
});

function deferred() {
  let resolve!: (value: string) => void;
  const promise = new Promise<string>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function fileExample(index: number, values: Record<string, string>) {
  const samples = [...getFileWorkflow().instructions.text.matchAll(/```js\n([\s\S]*?)```/g)];
  expect(samples).toHaveLength(2);
  const vm = driver(samples[index]![1]!, values);
  let seq = 0;
  return {
    reply(name: string, value: object) {
      expect(vm.drain()).toBe('idle');
      const request = vm.messages.filter((item) => item.type === 'call')[seq];
      if (!request || request.type !== 'call') throw Error('Expected a workflow tool call');
      expect(request.name).toBe(name);
      vm.deliver({
        type: 'result',
        id: request.id,
        seq: ++seq,
        now: 200,
        ok: true,
        payload: JSON.stringify({ value }),
      });
      return JSON.parse(request.args!);
    },
    finish(expected: object) {
      expect(vm.drain()).toBe('done');
      expect(vm.messages.at(-1)).toMatchObject({
        type: 'done',
        ok: true,
        value: JSON.stringify(expected),
      });
    },
  };
}

test('the shipped refund workflow passes a verified rate and denominator to the workbook tool', () => {
  const vm = fileExample(0, { orders: JSON.stringify('orders-id') });
  const { file_entry_id, format, ...query } = vm.reply('query_data', {
    status: 'read',
    scanned: 5,
    matched: 5,
    total: 1,
    rows: [{ group: 'tea', count: 5, value: 0.2 }],
  });
  expect([file_entry_id, format]).toEqual(['orders-id', 'csv']);
  expect(querySchema.parse(query)).toMatchObject({
    aggregate: 'rate',
    equals: 'yes',
    descending: true,
  });
  const workbook = vm.reply('create_workbook', { status: 'created', fileEntryId: 'report-id' });
  expect(officeInputSchemas.xlsx.parse(workbook).spec.sheets[0]!.rows[1]).toEqual(['tea', 5, 0.2]);
  vm.finish({ scanned: 5, groups: 1, fileEntryId: 'report-id' });
});

test('the shipped image workflow stops on the first failed output and reports the saved count', () => {
  const vm = fileExample(1, { photos: JSON.stringify(['a', 'b', 'c']) });
  expect(vm.reply('process_image', { status: 'created', fileEntryId: 'a-copy' })).toMatchObject({
    file_entry_ids: ['a'],
    filename: 'photo-1.jpg',
  });
  expect(vm.reply('process_image', { status: 'error' })).toMatchObject({ file_entry_ids: ['b'] });
  vm.finish({ saved: 1, failed: 'b' });
});
