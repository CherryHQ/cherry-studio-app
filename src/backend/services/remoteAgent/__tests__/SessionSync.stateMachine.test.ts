import {
  encodeAgentCheckpointPage,
  type AgentEvent,
  type AgentInteractionSummary,
  type AgentMessage,
  type AgentProjection,
} from '@cherrystudio/remote-protocol/agent';
import * as fc from 'fast-check';

import type { DesktopNotification } from '@/backend/services/desktopConnections/DesktopSession';
import { fastCheckParams } from '@/shared/utils/__tests__/_fastCheck';

import { type AgentRequest, integrity } from '../remoteContent';
import { SessionSync } from '../SessionSync';
import { createCheckpointFixture } from './_checkpointFixture';

const SESSION_ID = 's';
const EXECUTION_ID = 'e';
const TIMESTAMP = '2026-09-22T00:00:00.000Z';

function checkpoint(projection: AgentProjection, paginated: boolean) {
  const { page, descriptor } = createCheckpointFixture(projection);
  if (!paginated) return { pages: [page], descriptor };

  const pages = [
    { ...page, items: page.items.slice(0, 1), nextCursor: 'next-page' },
    { ...page, pageIndex: 1, items: page.items.slice(1) },
  ];
  const chunks = pages.map((item) => {
    const bytes = encodeAgentCheckpointPage(item);
    item.pageDigest = integrity.sha256(bytes);
    return bytes;
  });
  const bytes = Buffer.concat(chunks);
  return {
    pages,
    descriptor: {
      ...descriptor,
      pageCount: pages.length,
      byteLength: String(bytes.length),
      sha256: integrity.sha256(bytes),
    },
  };
}

type View = Pick<AgentProjection, 'cursor' | 'session' | 'messages' | 'interactions'>;
type Model = {
  view: View;
  displayed: View;
  journal: AgentEvent[];
  online: boolean;
  nextId: number;
  deleted: Set<string>;
  retiredEpoch: string;
};

function createModel(): Model {
  const view: View = {
    cursor: { sessionId: SESSION_ID, streamEpoch: 'epoch-0', seq: '0' },
    session: {
      sessionId: SESSION_ID,
      agentId: 'a',
      workspaceId: 'w',
      title: 'Session',
      updatedAt: TIMESTAMP,
      historyRevision: '1',
      activeExecutionId: EXECUTION_ID,
    },
    messages: {},
    interactions: {},
  };
  return {
    view,
    displayed: view,
    journal: [],
    online: true,
    nextId: 0,
    deleted: new Set(),
    retiredEpoch: 'before-initial-epoch',
  };
}

function createMessage(messageId: string): AgentMessage {
  return { messageId, revision: '1', role: 'assistant', status: 'pending', partIds: [] };
}

function accept(model: Model, step: Mutation): AgentEvent {
  const seq = String(model.journal.length + 1);
  const { messages, interactions, session, cursor } = model.view;
  const view = { ...model.view, cursor: { ...cursor, seq } };
  let event: AgentEvent;

  if (step.kind === 'create') {
    const message = createMessage(`m-${++model.nextId}`);
    view.messages = { ...messages, [message.messageId]: message };
    event = { seq, kind: 'message.created', payload: message };
  } else if (step.kind === 'update' || step.kind === 'remove') {
    const ids = Object.keys(messages);
    const id = ids[step.index % ids.length];
    const previous = messages[id];
    const revision = String(Number(previous.revision) + 1);
    if (step.kind === 'update') {
      const message = { ...previous, revision, status: 'success' as const };
      view.messages = { ...messages, [id]: message };
      event = {
        seq,
        kind: 'message.updated',
        payload: { baseRevision: previous.revision, message },
      };
    } else {
      view.messages = { ...messages };
      delete view.messages[id];
      model.deleted.add(id);
      event = {
        seq,
        kind: 'message.removed',
        payload: { messageId: id, baseRevision: previous.revision, revision },
      };
    }
  } else if (step.kind === 'open' || step.kind === 'resolve') {
    let interaction: AgentInteractionSummary;
    if (step.kind === 'resolve') {
      const pending = Object.values(interactions).filter(({ status }) => status === 'pending');
      interaction = {
        ...pending[step.index % pending.length],
        status: step.approved ? 'approved' : 'denied',
        revision: '2',
      };
    } else {
      const id = `i-${++model.nextId}`;
      interaction = {
        interactionId: id,
        executionId: EXECUTION_ID,
        toolCallId: `call-${id}`,
        kind: 'decision',
        status: 'pending',
        summary: 'Review tool call',
        revision: '1',
        inputDigest: 'a'.repeat(64),
      };
    }
    view.interactions = { ...interactions, [interaction.interactionId]: interaction };
    event = { seq, kind: 'interaction.updated', payload: interaction };
  } else {
    const historyRevision = String(Number(session.historyRevision) + 1);
    view.session = { ...session, historyRevision };
    event = { seq, kind: 'history.committed', payload: { historyRevision, messages: [] } };
  }
  model.view = view;
  model.journal.push(event);
  return event;
}

function setup(model: Model) {
  let subscription = 0;
  let listen: ((value: DesktopNotification) => void) | undefined;
  let pages: ReturnType<typeof checkpoint>['pages'] = [];
  let paginated = true;
  let sync: SessionSync | undefined;
  const requests: string[] = [];
  const failures: unknown[] = [];
  const publications: { view: View; current: boolean }[] = [];
  const request = (async (
    method: string,
    params: { cursor?: View['cursor']; pageCursor?: string; subscriptionId?: string },
  ) => {
    requests.push(method);
    switch (method) {
      case 'agent.sessions.subscribe': {
        const subscriptionId = `sub-${++subscription}`;
        const { view } = model;
        if (params.cursor?.streamEpoch === view.cursor.streamEpoch) {
          return {
            subscriptionId,
            mode: 'replay',
            fromCursor: params.cursor,
            highWatermark: view.cursor,
          };
        }
        const fixture = checkpoint(
          {
            ...view,
            parts: {},
            tombstones: [],
            executions: {
              [EXECUTION_ID]: {
                executionId: EXECUTION_ID,
                status: 'awaiting-approval',
                durable: false,
              },
            },
          },
          paginated,
        );
        pages = fixture.pages;
        return {
          subscriptionId,
          mode: 'checkpoint',
          reason: 'initial',
          checkpoint: fixture.descriptor,
        };
      }
      case 'agent.checkpoints.read':
        expect(params.pageCursor).toBe(
          pages.length === 2 && requests.at(-2) === method ? 'next-page' : undefined,
        );
        return pages[params.pageCursor ? 1 : 0];
      case 'agent.subscriptions.activate':
        return { subscriptionId: params.subscriptionId, status: 'active' };
      case 'agent.subscriptions.ack':
        return { acknowledged: params.cursor };
      case 'agent.subscriptions.close':
        return { closed: true };
      case 'agent.interactions.list':
        return { items: [], nextCursor: null };
      default:
        throw new Error(`Unexpected request: ${method}`);
    }
  }) as AgentRequest;

  return {
    publications,
    failures,
    get projection() {
      return sync?.current;
    },
    async start() {
      const baseline = sync?.current;
      sync = new SessionSync(
        SESSION_ID,
        {
          request,
          disconnect: () => {
            listen = undefined;
          },
          closeSubscription: (subscriptionId, signal) =>
            request('agent.subscriptions.close', { subscriptionId }, signal),
          onNotification(listener) {
            listen = listener;
            return () => {
              listen = undefined;
            };
          },
        },
        (view, current) => publications.push({ view, current }),
        (error) => failures.push(error),
        baseline,
      );
      await sync.start();
    },
    async stop() {
      sync?.stop();
      await sync?.drain();
    },
    async deliver(
      events: AgentEvent[],
      source: 'live' | 'old-subscription' | 'old-epoch' = 'live',
    ) {
      listen?.({
        method: 'agent.events',
        params: {
          sessionId: SESSION_ID,
          subscriptionId: `sub-${subscription - Number(source === 'old-subscription')}`,
          streamEpoch: source === 'old-epoch' ? model.retiredEpoch : model.view.cursor.streamEpoch,
          events,
        },
      });
      await sync?.drain();
      await sync?.drain(); // Applying events can enqueue a separate presentation.
    },
    async reset(usePages: boolean) {
      paginated = usePages;
      const before = requests.length;
      listen?.({
        method: 'agent.subscriptions.resetRequired',
        params: { subscriptionId: `sub-${subscription}`, reason: 'RESET_REQUIRED' },
      });
      await sync?.drain();
      expect(
        requests.slice(before).filter((method) => method === 'agent.checkpoints.read'),
      ).toHaveLength(usePages ? 2 : 1);
    },
  };
}

type Real = ReturnType<typeof setup>;

function assertView(model: Model, real: Real) {
  expect(real.failures).toEqual([]);
  expect(real.projection).toMatchObject(model.displayed);
  const publications = real.publications;
  const latest = publications.at(-1)!;
  expect(latest.current).toBe(true);
  expect(latest.view.cursor).toEqual(model.displayed.cursor);
  expect(latest.view.messages).toEqual(model.displayed.messages);
  expect(latest.view.interactions).toEqual(model.displayed.interactions);
  if (model.online) {
    for (const id of model.deleted) expect(latest.view.messages[id]).toBeUndefined();
  }
  const lastByEpoch = new Map<string, View>();
  const resolved = new Set<string>();
  for (const { view } of publications) {
    const previous = lastByEpoch.get(view.cursor.streamEpoch);
    if (previous) {
      expect(Number(view.cursor.seq)).toBeGreaterThanOrEqual(Number(previous.cursor.seq));
      expect(Number(view.session.historyRevision)).toBeGreaterThanOrEqual(
        Number(previous.session.historyRevision),
      );
      for (const message of Object.values(view.messages))
        expect(Number(message.revision)).toBeGreaterThanOrEqual(
          Number(previous.messages[message.messageId]?.revision ?? 0),
        );
      for (const interaction of Object.values(view.interactions))
        expect(Number(interaction.revision)).toBeGreaterThanOrEqual(
          Number(previous.interactions[interaction.interactionId]?.revision ?? 0),
        );
    }
    lastByEpoch.set(view.cursor.streamEpoch, view);
    for (const item of Object.values(view.interactions)) {
      if (resolved.has(item.interactionId)) expect(item.status).not.toBe('pending');
      if (item.status !== 'pending') resolved.add(item.interactionId);
    }
  }
}

const mutation = fc.oneof(
  fc.record({ kind: fc.constantFrom('create', 'open', 'commit') }),
  fc.record({ kind: fc.constantFrom('update', 'remove'), index: fc.nat(7) }),
  fc.record({ kind: fc.constant('resolve'), index: fc.nat(7), approved: fc.boolean() }),
);
type Mutation = ReturnType<typeof mutation.generate>['value'];
const action = fc.oneof(
  mutation,
  fc.record({ kind: fc.constant('checkpoint'), paginated: fc.boolean() }),
  fc.record({
    kind: fc.constantFrom(
      'gap',
      'rollover',
      'disconnect',
      'reconnect',
      'old-epoch',
      'old-subscription',
    ),
  }),
  fc.record({ kind: fc.constant('duplicate'), index: fc.nat(12) }),
);
type Action = ReturnType<typeof action.generate>['value'];

async function reconnect(model: Model, real: Real) {
  await real.start();
  const missed = model.journal.slice(Number(model.displayed.cursor.seq));
  if (missed.length > 0) {
    expect(real.publications.at(-1)?.current).toBe(false);
    for (const [index, event] of missed.entries()) {
      await real.deliver([event]);
      expect(real.projection?.cursor.seq).toBe(event.seq);
      expect(real.publications.at(-1)?.current).toBe(index === missed.length - 1);
    }
  }
  model.online = true;
  model.displayed = model.view;
}

function command(step: Action): fc.AsyncCommand<Model, Real> {
  return {
    check(model) {
      switch (step.kind) {
        case 'update':
        case 'remove':
          return Object.keys(model.view.messages).length > 0;
        case 'resolve':
          return Object.values(model.view.interactions).some(({ status }) => status === 'pending');
        case 'create':
        case 'open':
        case 'commit':
          return true;
        case 'reconnect':
          return !model.online;
        case 'duplicate':
          return model.online && model.journal.length > 0;
        default:
          return model.online;
      }
    },
    async run(model, real) {
      switch (step.kind) {
        case 'create':
        case 'update':
        case 'remove':
        case 'commit':
        case 'open':
        case 'resolve': {
          const event = accept(model, step);
          if (model.online) {
            await real.deliver([event]);
            model.displayed = model.view;
          }
          break;
        }
        case 'disconnect':
          await real.stop();
          model.online = false;
          break;
        case 'reconnect':
          await reconnect(model, real);
          break;
        case 'checkpoint':
          await real.reset(step.paginated);
          break;
        case 'gap': {
          const missing = accept(model, { kind: 'create' });
          const ahead = accept(model, { kind: 'commit' });
          await real.deliver([ahead]);
          await real.deliver([missing, ahead]);
          model.displayed = model.view;
          break;
        }
        case 'rollover': {
          model.retiredEpoch = model.view.cursor.streamEpoch;
          const cursor = { ...model.view.cursor, streamEpoch: `epoch-${++model.nextId}`, seq: '0' };
          model.view = { ...model.view, cursor };
          model.journal = [];
          await real.reset(true);
          model.displayed = model.view;
          break;
        }
        case 'duplicate':
          await real.deliver([model.journal[step.index % model.journal.length]]);
          break;
        case 'old-epoch':
        case 'old-subscription': {
          const before = real.projection;
          const count = real.publications.length;
          const seq = String(Number(model.view.cursor.seq) + 1);
          await real.deliver(
            [{ seq, kind: 'message.created', payload: createMessage('stale-message') }],
            step.kind,
          );
          if (step.kind === 'old-subscription') {
            expect(real.projection).toBe(before);
            expect(real.publications).toHaveLength(count);
          }
          break;
        }
      }
      assertView(model, real);
    },
    toString: () => JSON.stringify(step),
  };
}

it('converges to the desktop journal across live events, checkpoint resets and replay reconnects', async () => {
  jest.useFakeTimers();
  try {
    await fc.assert(
      fc.asyncProperty(
        fc.commands([action.map(command)], { maxCommands: 24, size: 'max' }),
        async (commands) => {
          const model = createModel();
          const real = setup(model);
          try {
            await real.start();
            await fc.asyncModelRun(() => ({ model, real }), commands);
            if (!model.online) await reconnect(model, real);
            assertView(model, real);
          } finally {
            await real.stop();
          }
        },
      ),
      {
        ...fastCheckParams(41203, 24),
        examples: [
          [
            [
              command({ kind: 'create' }),
              command({ kind: 'update', index: 0 }),
              command({ kind: 'remove', index: 0 }),
              command({ kind: 'duplicate', index: 0 }),
              command({ kind: 'open' }),
              command({ kind: 'resolve', index: 0, approved: false }),
              command({ kind: 'duplicate', index: 3 }),
              command({ kind: 'disconnect' }),
              command({ kind: 'create' }),
              command({ kind: 'commit' }),
              command({ kind: 'reconnect' }),
              command({ kind: 'gap' }),
              command({ kind: 'rollover' }),
              command({ kind: 'old-epoch' }),
              command({ kind: 'old-subscription' }),
            ],
          ],
        ],
      },
    );
  } finally {
    jest.useRealTimers();
  }
});
