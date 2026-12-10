import { TextAnimation } from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';
import { AppState, Platform, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { CloudAccount, CloudState } from '@/shared/contracts/cloud';

import { getNativeStoreBilling } from '../../../../../../modules/store-billing';
import { SidebarAvatarRing } from '../SidebarAvatarRing';
import { SidebarProfileButton } from '../SidebarProfileButton';

const props = { disabled: false, selected: false, onPress: jest.fn() };
const dailyWindow = {
  window_type: 'calendar_day',
  duration_seconds: 86_400,
  limit_units: 100,
  used_units: 32,
  active_reserved_units: 0,
  remaining_units: 68,
} as const;
const pool: CloudAccount['quota_pools'][number] = {
  allocation_id: 'pool',
  display_name: 'Messages',
  measurement_kind: 'requests',
  model_ids: [],
  windows: [
    dailyWindow,
    {
      ...dailyWindow,
      window_type: 'subscription_month',
      duration_seconds: 30 * 86_400,
      used_units: 100,
      remaining_units: 0,
    },
  ],
};

const mockCloud = { refresh: jest.fn().mockResolvedValue(undefined) };
const subscribedState: CloudState = {
  phase: 'ready',
  isRefreshing: false,
  account: {
    measured_at: '2026-01-01T00:00:00Z',
    account: { id: 'account', status: 'active' },
    device: { id: 'device' },
    entitlements: [{ plan_id: 'plan', is_free: false, status: 'active', model_ids: [] }],
    quota_pools: [pool],
  },
  plans: {
    measured_at: '2026-01-01T00:00:00Z',
    available_plans: [],
    entitlements: [
      {
        id: 'subscription',
        state: 'active',
        starts_at: '2026-01-01T00:00:00Z',
        plan: { id: 'plan', display_name: 'Cherry Pro', is_free: false },
        quota_pools: [pool],
      },
    ],
  },
  models: [],
};
const freeState: CloudState = {
  ...subscribedState,
  plans: null,
  account: { ...subscribedState.account!, entitlements: [] },
};
let mockCloudState: CloudState;
let mockSidebarPresence: 'open' | 'closed';
let mockAccountState: { isEnterprise: boolean; isSignedIn?: boolean };
const mockOpenSubscriptionSheet = jest.fn();

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    Button: (props: object) => createElement('Button', props),
    Surface: ({ children }: { children?: ReactNode }) => children,
    TextAnimation: { Rotating: () => null },
  };
});
jest.mock('@cherrystudio/app-icons/icons/settings', () => () => null);
jest.mock('@/frontend/components/Avatar', () => ({ ProfileAvatarImage: () => null }));
jest.mock('@/frontend/data/hooks', () => ({ usePreference: () => ['Lin'] }));
jest.mock('../SidebarAvatarRing', () => ({ SidebarAvatarRing: () => null }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (key: string, values?: { percent?: string; window?: string }) =>
      values?.percent ? [values.window, values.percent].filter(Boolean).join(' ') : key,
  }),
}));
jest.mock('react-native-reanimated', () => ({ useReducedMotion: () => false }));
jest.mock('uniwind', () => ({ useResolveClassNames: () => ({}) }));
jest.mock('@/frontend/appShell/account', () => ({
  useAccount: () => ({ state: mockAccountState }),
}));
jest.mock('../../../../../../modules/store-billing', () => ({ getNativeStoreBilling: jest.fn() }));
jest.mock('@/frontend/appShell/cloud', () => ({
  canShowCloudUpgradeEntries: jest.requireActual('@/frontend/appShell/cloud/billingChannel')
    .canShowCloudUpgradeEntries,
  openSubscriptionSheet: (...args: unknown[]) => mockOpenSubscriptionSheet(...args),
}));
jest.mock('@/frontend/hooks/useCloud', () => ({
  useCloud: () => ({ cloud: mockCloud, state: mockCloudState }),
}));
jest.mock('../../hooks/useSidebarPresence', () => ({
  useSidebarPresence: () => mockSidebarPresence,
}));

beforeEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  jest.mocked(getNativeStoreBilling).mockReturnValue(null);
  mockAccountState = { isEnterprise: false };
  mockCloudState = { phase: 'ready', isRefreshing: false, account: null, plans: null, models: [] };
  mockSidebarPresence = 'open';
});

test('opening the drawer shows the cached subscription without refreshing Cloud', () => {
  mockCloudState = { ...subscribedState, plans: null };
  mockSidebarPresence = 'closed';
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<SidebarProfileButton {...props} />);
  });

  mockSidebarPresence = 'open';
  act(() => renderer.update(<SidebarProfileButton {...props} />));

  expect(renderer.root.findAllByProps({ testID: 'sidebar-plan-badge' }).length).toBeGreaterThan(0);
  expect(mockCloud.refresh).not.toHaveBeenCalled();
  act(() => renderer.unmount());
});

test('the ring and caption cycle through the same quota windows, including an empty one', () => {
  mockCloudState = subscribedState;
  jest.useFakeTimers();
  const previousAppState = AppState.currentState;
  AppState.currentState = 'active';
  mockSidebarPresence = 'open';
  let renderer!: ReactTestRenderer;
  try {
    act(() => {
      renderer = create(<SidebarProfileButton {...props} />);
    });
    const frame = () => [
      renderer.root.findByType(SidebarAvatarRing).props.ratio,
      renderer.root.findByType(TextAnimation.Rotating).props.text,
    ];
    expect(frame()).toEqual([undefined, 'Cherry Pro']);
    act(() => jest.advanceTimersByTime(4000));
    expect(frame()).toEqual([0.68, 'cloud.quotaDayShort 68%']);
    act(() => jest.advanceTimersByTime(3000));
    expect(frame()).toEqual([0, 'cloud.quotaMonthShort 0%']);

    mockSidebarPresence = 'closed';
    act(() => renderer.update(<SidebarProfileButton {...props} />));
    mockSidebarPresence = 'open';
    act(() => renderer.update(<SidebarProfileButton {...props} />));
    expect(frame()).toEqual([undefined, 'Cherry Pro']);
  } finally {
    act(() => renderer?.unmount());
    AppState.currentState = previousAppState;
    jest.useRealTimers();
  }
});

test('a signed-in free user can upgrade without opening settings', () => {
  mockAccountState = { isEnterprise: false, isSignedIn: true };
  mockCloudState = freeState;
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<SidebarProfileButton {...props} />);
  });

  const settings = renderer.root.findAllByProps({ testID: 'sidebar-settings' })[0]!;
  expect(settings.findAllByType(Text).map(({ props: textProps }) => textProps.children)).toContain(
    'cloud.freePlan',
  );
  expect(settings.findAllByProps({ testID: 'sidebar-upgrade-button' })).toHaveLength(0);
  const upgrade = renderer.root.findAllByProps({ testID: 'sidebar-upgrade-button' })[0]!;
  act(() => upgrade.props.onPress());
  expect(mockOpenSubscriptionSheet).toHaveBeenCalledWith({ source: 'sidebar' });
  expect(props.onPress).not.toHaveBeenCalled();
  act(() => renderer.unmount());
});

test.each([
  { isEnterprise: false, isSignedIn: false },
  { isEnterprise: true, isSignedIn: true },
])('hides the upgrade button for %j', (account) => {
  mockAccountState = account;
  mockCloudState = freeState;
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<SidebarProfileButton {...props} />);
  });
  expect(renderer.root.findAllByProps({ testID: 'sidebar-upgrade-button' })).toHaveLength(0);
  act(() => renderer.unmount());
});

test('waits for a confirmed active Cloud account before showing the upgrade pill', () => {
  mockAccountState = { isEnterprise: false, isSignedIn: true };
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<SidebarProfileButton {...props} />);
  });
  for (const state of [
    { ...freeState, phase: 'loading' },
    { ...freeState, phase: 'error' },
    {
      ...freeState,
      account: { ...freeState.account!, account: { id: 'account', status: 'disabled' } },
    },
  ] satisfies CloudState[]) {
    mockCloudState = state;
    act(() => renderer.update(<SidebarProfileButton {...props} />));
    expect(renderer.root.findAllByProps({ testID: 'sidebar-upgrade-button' })).toHaveLength(0);
  }
  mockCloudState = freeState;
  act(() => renderer.update(<SidebarProfileButton {...props} />));
  expect(renderer.root.findAllByProps({ testID: 'sidebar-upgrade-button' }).length).toBeGreaterThan(
    0,
  );
  act(() => renderer.unmount());
});

test('hides the sidebar upgrade pill on unpurchasable Google Play builds and restores it when enabled', () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  mockAccountState = { isEnterprise: false, isSignedIn: true };
  mockCloudState = {
    ...freeState,
    distributionChannel: 'production-google-play',
    billing: {
      phase: 'ready',
      data: {
        client_platform: 'android',
        distribution_channel: 'production-google-play',
        region: 'global',
        channel_status: 'recognized',
        new_purchase_available: false,
        payment_methods: [],
      },
    },
  };
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<SidebarProfileButton {...props} />);
  });
  expect(renderer.root.findAllByProps({ testID: 'sidebar-upgrade-button' })).toHaveLength(0);
  expect(
    renderer.root.findAllByType(Text).map(({ props: textProps }) => textProps.children),
  ).not.toContain('cloud.freePlan');

  jest.mocked(getNativeStoreBilling).mockReturnValue({
    apiVersion: 1,
    getProducts: jest.fn(),
    purchase: jest.fn(),
    finishTransaction: jest.fn(),
    getCurrentEntitlements: jest.fn(),
    syncAppStore: jest.fn(),
    addListener: jest.fn(),
  });
  mockCloudState = {
    ...mockCloudState,
    billing: {
      phase: 'ready',
      data: {
        client_platform: 'android',
        distribution_channel: 'production-google-play',
        region: 'global',
        channel_status: 'recognized',
        new_purchase_available: true,
        payment_methods: [
          {
            provider: 'google_play',
            method: 'google_play',
            available_for_session: true,
            products: [{ plan_id: 'plus', product_id: 'play-plus', base_plan_id: 'monthly' }],
          },
        ],
      },
    },
  };
  act(() => renderer.update(<SidebarProfileButton {...props} />));
  expect(
    renderer.root
      .findAllByType('Button' as never)
      .filter((node) => node.props.testID === 'sidebar-upgrade-button'),
  ).toHaveLength(1);
  act(() => renderer.unmount());
});
