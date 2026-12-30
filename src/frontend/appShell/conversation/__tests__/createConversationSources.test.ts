import type { AgentProtocol } from '@/shared/contracts/agent';
import type { RemoteAgentModule, RemoteAgentSource } from '@/shared/contracts/remoteAgent';
import type { TeamAgentModule } from '@/shared/contracts/teamAgent';
import type { ApiClient } from '@/shared/data/api/types';

import { createConversationSources } from '../createConversationSources';

test('shared catalog readers release connection demand only after the last consumer', async () => {
  const handles: RemoteAgentSource[] = [];
  let generation = 'first';
  const owner = createConversationSources({
    agent: {} as AgentProtocol,
    api: {} as ApiClient,
    teamAgent: {} as TeamAgentModule,
    remoteAgent: {
      prewarm: jest.fn(async () => undefined),
      open: async () => {
        const handle = {
          scope: generation,
          draftScope: 'binding',
          getState: () => ({ status: 'ready' }),
          getStarts: () => [],
          subscribeOperations: () => () => {},
          subscribeState: () => () => {},
          listAgents: jest.fn(async () => ({ items: [{ id: 'a', name: 'Agent' }] })),
          dispose: jest.fn(),
        } as unknown as RemoteAgentSource;
        handles.push(handle);
        return handle;
      },
    } as RemoteAgentModule,
    onSessionChanged() {},
  });
  const ref = { kind: 'desktop' as const, connectionId: 'pc' };
  const local = { kind: 'local' as const };
  const signal = new AbortController().signal;
  expect(owner.peek(ref)).toBeUndefined();
  expect(owner.peek(local)).toBe((await owner.open(local, signal)).source);
  const [first, second] = await Promise.all([owner.open(ref, signal), owner.open(ref, signal)]);
  expect(first.source).toBe(second.source);
  expect(owner.peek(ref)).toBeUndefined();
  expect(owner.peekOpenDesktop('pc')).toBe(first.source);
  expect(handles[1].dispose).toHaveBeenCalledTimes(1);
  first.release();
  first.release();
  expect(handles[0].dispose).not.toHaveBeenCalled();
  await expect(second.source.catalog.listAgents(undefined, signal)).resolves.toMatchObject({
    items: [{ name: 'Agent' }],
  });
  second.release();
  expect(owner.peekOpenDesktop('pc')).toBeUndefined();
  expect(handles[0].dispose).toHaveBeenCalledTimes(1);
  generation = 'second';
  const reopened = await owner.open(ref, signal);
  expect(reopened.source).not.toBe(first.source);
  expect(reopened.source.catalog.cacheScope).toBe(first.source.catalog.cacheScope);
  reopened.release();
  owner.dispose();
  expect(owner.peek(local)).toBeUndefined();
});

test('peekOpenDesktop skips retired desktop sources and prefers the newest active source', async () => {
  const listenersByScope = new Map<string, Set<() => void>>();
  const statesByScope = new Map<string, { status: 'ready' | 'retired' }>();
  let generation = 'old';
  const owner = createConversationSources({
    agent: {} as AgentProtocol,
    api: {} as ApiClient,
    teamAgent: {} as TeamAgentModule,
    remoteAgent: {
      prewarm: jest.fn(async () => undefined),
      open: async () => {
        const scope = generation;
        const listeners = new Set<() => void>();
        listenersByScope.set(scope, listeners);
        statesByScope.set(scope, { status: 'ready' });
        return {
          scope,
          draftScope: 'binding',
          getState: () => statesByScope.get(scope)!,
          getStarts: () => [],
          subscribeOperations: () => () => {},
          subscribeState: (listener: () => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
          listAgents: jest.fn(async () => ({ items: [] })),
          dispose: jest.fn(),
        } as unknown as RemoteAgentSource;
      },
    } as RemoteAgentModule,
    onSessionChanged() {},
  });
  const ref = { kind: 'desktop' as const, connectionId: 'pc' };
  const signal = new AbortController().signal;
  const oldOpened = await owner.open(ref, signal);
  expect(owner.peekOpenDesktop('pc')).toBe(oldOpened.source);

  // Retire the older source while still held by a consumer, then open a replacement.
  statesByScope.set('old', { status: 'retired' });
  for (const listener of listenersByScope.get('old')!) listener();
  expect(owner.peekOpenDesktop('pc')).toBeUndefined();

  generation = 'new';
  const newOpened = await owner.open(ref, signal);
  expect(owner.peekOpenDesktop('pc')).toBe(newOpened.source);

  oldOpened.release();
  newOpened.release();
  owner.dispose();
});
