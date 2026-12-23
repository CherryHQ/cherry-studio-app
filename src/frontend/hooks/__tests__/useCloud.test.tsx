import { useEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  CLOUD_AUTO_MODEL_ID,
  type CloudState,
  parseCloudAutoModelPolicy,
} from '@/shared/contracts/cloud';

import { useCloud, useCloudForegroundRefresh } from '../useCloud';

const mockRefresh = jest.fn().mockResolvedValue(undefined);
const mockGetState = jest.fn<CloudState, []>();
const mockCloudModule = {
  getState: mockGetState,
  refresh: mockRefresh,
  subscribe: () => () => {},
};

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => (key === 'cloud.autoModel.name' ? 'Default' : key),
  }),
}));

jest.mock('@/frontend/data', () => ({
  useBackendModule: () => mockCloudModule,
}));

function Harness({ active }: { active: boolean }) {
  useCloudForegroundRefresh(active);
  return null;
}

describe('useCloudForegroundRefresh', () => {
  let previousState: typeof AppState.currentState;
  const listeners = new Set<(status: AppStateStatus) => void>();

  beforeEach(() => {
    jest.clearAllMocks();
    previousState = AppState.currentState;
    AppState.currentState = 'active';
    listeners.clear();
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    });
  });

  afterEach(() => {
    AppState.currentState = previousState;
    jest.restoreAllMocks();
  });

  it('refreshes stale Cloud state when active in foreground and upon returning to active', () => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<Harness active={false} />);
    });
    expect(mockRefresh).not.toHaveBeenCalled();

    act(() => renderer.update(<Harness active />));
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockRefresh).toHaveBeenCalledWith('if-stale');

    act(() => listeners.forEach((listener) => listener('background')));
    expect(mockRefresh).toHaveBeenCalledTimes(1);

    act(() => listeners.forEach((listener) => listener('active')));
    expect(mockRefresh).toHaveBeenCalledTimes(2);
    expect(mockRefresh).toHaveBeenLastCalledWith('if-stale');

    act(() => renderer.unmount());
    expect(listeners.size).toBe(0);
  });

  it('defers the initial refresh until the app transitions to active', () => {
    AppState.currentState = 'background';
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<Harness active />);
    });
    expect(mockRefresh).not.toHaveBeenCalled();

    act(() => listeners.forEach((listener) => listener('active')));
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockRefresh).toHaveBeenCalledWith('if-stale');

    act(() => renderer.unmount());
  });
});

describe('useCloud', () => {
  it('localizes the Cherry Cloud auto model name and preserves the cloud module identity', () => {
    const autoPolicy = parseCloudAutoModelPolicy({
      schema_version: 1,
      enabled: true,
      router_mode: 'policy',
      scope: 'plan',
      auto_model: {
        id: CLOUD_AUTO_MODEL_ID,
        display_name: '默认',
        is_default: true,
        is_free: true,
        capabilities: ['function-call'],
        available_features: ['agent', 'chat'],
        context_window: 128_000,
        max_output_tokens: 8_192,
      },
      default_profile: 'agent',
      session_stickiness: { mode: 'none', reset_on_policy_revision_change: false },
      fallback: { max_attempts: 1, retry_on_errors: [], only_before_first_token: true },
      profiles: {
        agent: {
          candidates: [],
          fallback_model_ids: ['cand-1'],
        },
      },
    });
    mockGetState.mockReturnValue({
      phase: 'ready',
      isRefreshing: false,
      account: null,
      plans: null,
      autoPolicy,
      models: [],
    });

    let value: ReturnType<typeof useCloud> | undefined;
    function CloudProbe() {
      const next = useCloud();
      useEffect(() => {
        value = next;
      }, [next]);
      return null;
    }

    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<CloudProbe />);
    });
    expect(value?.cloud).toBe(mockCloudModule);
    expect(value?.state.autoPolicy?.enabled && value.state.autoPolicy.auto_model.display_name).toBe(
      'Default',
    );
    act(() => renderer.unmount());
  });
});
