import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ApiClient } from '@/shared/data/api/types';

import { DataApiProvider } from '../DataApiProvider';
import { SKILL_BACKGROUND_REFRESH_MS } from '../useSkillQueryRefresh';

let mockDataChanged: (paths: readonly string[]) => void;
const mockDataUnsubscribe = jest.fn();
const mockDataApi: ApiClient = {
  delete: jest.fn(),
  get: jest.fn(),
  patch: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  subscribeChanges(listener: typeof mockDataChanged) {
    mockDataChanged = listener;
    return mockDataUnsubscribe;
  },
};

const skillsKey = ['/skills'];
const instructionsKey = ['/skills/skill-1/instructions'];
const agentSkillsKey = ['/agents/agent-1/skills'];
const modelsKey = ['/models'];
const originalAppState = AppState.currentState;

let client: QueryClient;
let renderer: ReactTestRenderer | undefined;
let skillsChanged: () => void;
let appStateChanged: (state: AppStateStatus) => void;
const skillsUnsubscribe = jest.fn();
const remove = jest.fn();

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  for (const key of [skillsKey, instructionsKey, agentSkillsKey, modelsKey]) {
    client.setQueryData(key, {});
  }
  jest.spyOn(client, 'invalidateQueries');
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
    appStateChanged = listener;
    return { remove };
  });
});

async function mount(state: AppStateStatus = 'active', ready = true, dataApi = mockDataApi) {
  AppState.currentState = state;
  const skills = {
    subscribeChanges(listener: () => void) {
      skillsChanged = listener;
      return skillsUnsubscribe;
    },
  };
  await act(async () => {
    const tree = (
      <QueryClientProvider client={client}>
        <DataApiProvider dataApi={dataApi} skills={ready ? skills : undefined} />
      </QueryClientProvider>
    );
    if (renderer) renderer.update(tree);
    else renderer = create(tree);
  });
}

afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
  client.clear();
  AppState.currentState = originalAppState;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('coalesces a burst at 300 ms from its first change and invalidates only skill queries', async () => {
  await mount();
  mockDataChanged(['/skills']);
  await jest.advanceTimersByTimeAsync(150);
  mockDataChanged(['/skills/skill-1', '/agents/agent-1/skills']);
  await jest.advanceTimersByTimeAsync(149);
  expect(client.invalidateQueries).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(1);

  expect(client.invalidateQueries).toHaveBeenCalledTimes(1);
  for (const key of [skillsKey, instructionsKey, agentSkillsKey]) {
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  }
  expect(client.getQueryState(modelsKey)?.isInvalidated).toBe(false);
});

it.each(['/skills', '/skills/skill-1', '/agents/agent-1/skills'])(
  'refreshes for a %s change',
  async (path) => {
    await mount();
    mockDataChanged([path]);
    await jest.advanceTimersByTimeAsync(300);
    expect(client.invalidateQueries).toHaveBeenCalledTimes(1);
  },
);

it.each([
  '/agents',
  '/agents/agent-1',
  '/mcp-servers/server-1',
  '/plugins',
  '/models',
  '/providers/provider-1',
  '/skills-extra',
])('does not invalidate skills for a %s change', async (path) => {
  await mount();
  mockDataChanged([path]);
  await jest.advanceTimersByTimeAsync(300);
  expect(client.getQueryState(skillsKey)?.isInvalidated).toBe(false);
  expect(client.getQueryState(agentSkillsKey)?.isInvalidated).toBe(false);
  expect(client.getQueryState(modelsKey)?.isInvalidated).toBe(path === '/models');
});

it('keeps mixed changes queued when post-ready listeners start', async () => {
  await mount('active', false);
  expect(AppState.addEventListener).not.toHaveBeenCalled();
  mockDataChanged(['/models', '/agents/agent-1/skills']);
  await jest.advanceTimersByTimeAsync(150);
  await mount();
  await jest.advanceTimersByTimeAsync(150);
  expect(client.getQueryState(modelsKey)?.isInvalidated).toBe(true);
  expect(client.getQueryState(skillsKey)?.isInvalidated).toBe(true);
  expect(client.getQueryState(agentSkillsKey)?.isInvalidated).toBe(true);
  expect(mockDataUnsubscribe).not.toHaveBeenCalled();
});

it('refreshes immediately after a skills change and cancels the queued refresh', async () => {
  await mount();
  mockDataChanged(['/skills']);
  await jest.advanceTimersByTimeAsync(150);
  await act(async () => skillsChanged());
  expect(client.invalidateQueries).toHaveBeenCalledTimes(1);
  expect(client.getQueryState(skillsKey)?.isInvalidated).toBe(true);
  await jest.advanceTimersByTimeAsync(300);
  expect(client.invalidateQueries).toHaveBeenCalledTimes(1);
});

it('refreshes a concrete model write immediately without flushing queued skills', async () => {
  await mount();
  mockDataChanged(['/skills']);
  mockDataChanged(['/models', '/models/local::chat']);
  expect(client.getQueryState(modelsKey)?.isInvalidated).toBe(true);
  expect(client.getQueryState(skillsKey)?.isInvalidated).toBe(false);
  await jest.advanceTimersByTimeAsync(300);
  expect(client.getQueryState(skillsKey)?.isInvalidated).toBe(true);
});

it('drops queued changes from a replaced data client', async () => {
  await mount();
  mockDataChanged(['/models', '/skills']);
  await mount('active', true, { ...mockDataApi });
  await jest.advanceTimersByTimeAsync(300);
  expect(client.invalidateQueries).not.toHaveBeenCalled();
  mockDataChanged(['/skills']);
  await jest.advanceTimersByTimeAsync(300);
  expect(client.invalidateQueries).toHaveBeenCalledTimes(1);
  expect(client.getQueryState(modelsKey)?.isInvalidated).toBe(false);
});

it('cleans up subscriptions and cancels a queued refresh on unmount', async () => {
  await mount();
  mockDataChanged(['/skills']);
  await act(async () => renderer?.unmount());
  renderer = undefined;
  await jest.advanceTimersByTimeAsync(300);

  expect(client.invalidateQueries).not.toHaveBeenCalled();
  expect(skillsUnsubscribe).toHaveBeenCalledTimes(1);
  expect(mockDataUnsubscribe).toHaveBeenCalledTimes(1);
  expect(remove).toHaveBeenCalledTimes(1);
});

it('refreshes at the background threshold and resets the clock on return', async () => {
  await mount();
  await act(async () => appStateChanged('active'));
  appStateChanged('background');
  jest.advanceTimersByTime(SKILL_BACKGROUND_REFRESH_MS - 1);
  await act(async () => appStateChanged('active'));
  expect(client.invalidateQueries).not.toHaveBeenCalled();

  appStateChanged('inactive');
  jest.advanceTimersByTime(SKILL_BACKGROUND_REFRESH_MS - 1);
  appStateChanged('background');
  jest.advanceTimersByTime(1);
  await act(async () => appStateChanged('active'));
  expect(client.invalidateQueries).toHaveBeenCalledTimes(1);

  jest.advanceTimersByTime(SKILL_BACKGROUND_REFRESH_MS);
  await act(async () => appStateChanged('active'));
  expect(client.invalidateQueries).toHaveBeenCalledTimes(1);
});

it('counts time from mount when already in the background', async () => {
  await mount('background');
  jest.advanceTimersByTime(SKILL_BACKGROUND_REFRESH_MS);
  await act(async () => appStateChanged('active'));
  expect(client.invalidateQueries).toHaveBeenCalledTimes(1);
});
