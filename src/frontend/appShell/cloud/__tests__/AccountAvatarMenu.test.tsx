import type { PopoverMenuItem, PopoverMenuProps } from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';
import { AppState, Platform, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { AccountState } from '@/shared/contracts/account';
import type { CloudAccount, CloudState } from '@/shared/contracts/cloud';

import { getNativeStoreBilling } from '../../../../../modules/store-billing';
import { AccountAvatarMenu } from '../AccountAvatarMenu';
import { CloudAvatarRing } from '../CloudAvatarRing';

const mockPush = jest.fn();
const mockOpenSignIn = jest.fn();
const mockSwitchOrganization = jest.fn();
const mockRequestSignOut = jest.fn();
const mockOpenSubscriptionSheet = jest.fn();
const mockOnBeforeNavigate = jest.fn();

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

const baseAccount: AccountState = {
  hasPrompted: true,
  isBusy: false,
  isEnterprise: false,
  isRestoringCommunitySession: false,
  isRestoringSession: false,
  isSignedIn: false,
  needsSignIn: false,
};

let mockPathname = '/';
let mockAccountState: AccountState;
let mockCloudState: CloudState;
let lastPopoverProps: PopoverMenuProps | undefined;

jest.mock('expo-router', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: mockPush }),
}));
jest.mock('@cherrystudio/app-icons/icons/building-2', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/chevron-right', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/circle-user-round', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/log-in', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/log-out', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/server', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/sparkles', () => () => null);

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return {
    Image: (props: object) => createElement('Image', props),
    PopoverMenu: (props: PopoverMenuProps) => {
      lastPopoverProps = props;
      return createElement('PopoverMenu', props, props.children, props.header);
    },
    Surface: ({ children }: { children?: ReactNode }) => children,
  };
});

jest.mock('@/frontend/appShell/branding', () => ({ getAppLogo: () => 1 }));
jest.mock('@/frontend/components/Avatar', () => ({ ProfileAvatarImage: () => null }));
jest.mock('@/frontend/data/hooks', () => ({ usePreference: () => ['Lin'] }));
jest.mock('../CloudAvatarRing', () => ({ CloudAvatarRing: () => null }));
jest.mock('react-native-reanimated', () => ({ useReducedMotion: () => false }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (key: string, values?: { percent?: string }) =>
      values?.percent ? `${key}:${values.percent}` : key,
  }),
}));
jest.mock('@/frontend/appShell/account', () => ({
  useAccountActions: () => ({
    account: { signOut: jest.fn(), switchSpace: jest.fn() },
    canSwitchOrganization: mockAccountState.isSignedIn && !mockAccountState.privateAddress,
    isSignedIn: mockAccountState.isSignedIn || mockAccountState.isEnterprise,
    openSignIn: mockOpenSignIn,
    organization: mockAccountState.privateAddress
      ? { kind: 'server', label: 'ai.acme.internal' }
      : mockAccountState.organizationName
        ? { kind: 'organization', label: mockAccountState.organizationName }
        : undefined,
    requestSignOut: mockRequestSignOut,
    state: mockAccountState,
    switchOrganization: mockSwitchOrganization,
  }),
}));
jest.mock('../../../../../modules/store-billing', () => ({
  getNativeStoreBilling: jest.fn(),
}));
jest.mock('../subscriptionSheetStore', () => ({
  openSubscriptionSheet: (...args: unknown[]) => mockOpenSubscriptionSheet(...args),
}));
jest.mock('@/frontend/hooks/useCloud', () => ({
  useCloud: () => ({ cloud: { refresh: jest.fn() }, state: mockCloudState }),
}));

function renderMenu(active = true) {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <AccountAvatarMenu active={active} onBeforeNavigate={mockOnBeforeNavigate} />,
    );
  });
  return {
    items: lastPopoverProps?.items ?? [],
    item: (id: string): PopoverMenuItem | undefined =>
      lastPopoverProps?.items.find((entry) => entry.id === id),
    renderer,
  };
}

beforeEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  lastPopoverProps = undefined;
  mockPathname = '/';
  jest.mocked(getNativeStoreBilling).mockReturnValue(null);
  mockAccountState = { ...baseAccount };
  mockCloudState = { phase: 'ready', isRefreshing: false, account: null, plans: null, models: [] };
});

test('signed-out state shows only sign-in in the account section and opens profile from header', () => {
  const { item, items, renderer } = renderMenu();
  expect(items.map((entry) => entry.id)).toEqual(['sign-in']);
  act(() => item('sign-in')!.onPress());
  expect(mockOpenSignIn).toHaveBeenCalledTimes(1);

  act(() => lastPopoverProps!.onHeaderPress!());
  expect(mockOnBeforeNavigate).toHaveBeenCalledTimes(1);
  expect(mockPush).toHaveBeenCalledWith('/settings/profile');
  act(() => renderer.unmount());
});

test('subscribed state merges plan and remaining quota into one subscription row opening usage', () => {
  mockAccountState = { ...baseAccount, isSignedIn: true, name: 'Lin' };
  mockCloudState = subscribedState;
  const { item, items, renderer } = renderMenu();

  expect(items.map((entry) => entry.id)).toEqual([
    'subscription',
    'switch-organization',
    'switch-account',
    'sign-out',
  ]);
  const sub = item('subscription')!;
  expect(sub.accessibilityValue?.text).toContain('Cherry Pro');
  expect(sub.accessibilityValue?.text).toContain('cloud.subscriptionMonth');
  expect(lastPopoverProps?.accessibilityValue?.text).toContain('cloud.subscriptionMonth');
  let trailingRenderer!: ReactTestRenderer;
  act(() => {
    trailingRenderer = create(<>{sub.trailing}</>);
  });
  const trailingText = trailingRenderer.root.findByType(Text).props.children;
  expect(trailingText).toBe('Cherry Pro · cloud.remainingPercent:0%');
  act(() => trailingRenderer.unmount());

  act(() => sub.onPress());
  expect(mockOnBeforeNavigate).toHaveBeenCalled();
  expect(mockPush).toHaveBeenCalledWith('/settings/usage');
  act(() => renderer.unmount());
});

test('cycles outer ring ratio across quota windows while active', () => {
  mockAccountState = { ...baseAccount, isSignedIn: true };
  mockCloudState = subscribedState;
  jest.useFakeTimers();
  const previousAppState = AppState.currentState;
  AppState.currentState = 'active';
  let renderer!: ReactTestRenderer;
  try {
    act(() => {
      renderer = create(<AccountAvatarMenu active />);
    });
    const triggerRing = () =>
      renderer.root.findAllByType(CloudAvatarRing).find((entry) => entry.props.size === undefined)!;
    expect(triggerRing().props.ratio).toBeUndefined();
    act(() => jest.advanceTimersByTime(4000));
    expect(triggerRing().props.ratio).toBe(0);
    act(() => jest.advanceTimersByTime(3000));
    expect(triggerRing().props.ratio).toBe(0.68);
  } finally {
    AppState.currentState = previousAppState;
    act(() => renderer?.unmount());
    jest.useRealTimers();
  }
});

test('free user sees upgrade badge in subscription row and opens SubscriptionSheet', () => {
  mockAccountState = { ...baseAccount, isSignedIn: true };
  mockCloudState = freeState;
  const { item, renderer } = renderMenu();

  const sub = item('subscription')!;
  expect(sub.accessibilityValue?.text).toBe('cloud.upgrade');
  let trailingRenderer!: ReactTestRenderer;
  act(() => {
    trailingRenderer = create(<>{sub.trailing}</>);
  });
  expect(trailingRenderer.root.findByType(Text).props.children).toBe('cloud.upgrade');
  act(() => trailingRenderer.unmount());
  act(() => sub.onPress());
  expect(mockOpenSubscriptionSheet).toHaveBeenCalledWith({ source: 'sidebar' });
  act(() => renderer.unmount());
});

test('hides upgrade row on unpurchasable Google Play builds and restores when billing is available', () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  mockAccountState = { ...baseAccount, isSignedIn: true };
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
  const { item, renderer } = renderMenu();
  expect(item('subscription')).toBeUndefined();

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
    ...freeState,
    distributionChannel: 'production-google-play',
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
            products: [{ plan_id: 'plan', product_id: 'prod', base_plan_id: 'base' }],
          },
        ],
      },
    },
  };
  act(() => renderer.update(<AccountAvatarMenu active />));
  expect(lastPopoverProps?.items.find((entry) => entry.id === 'subscription')).toBeDefined();
  act(() => renderer.unmount());
});

test('enterprise organization hides cloud subscription row and keeps organization switching', () => {
  mockAccountState = {
    ...baseAccount,
    isEnterprise: true,
    isSignedIn: true,
    organizationName: 'Acme',
  };
  mockCloudState = subscribedState;
  const { items, renderer } = renderMenu();
  expect(items.map((entry) => entry.id)).toEqual([
    'switch-organization',
    'switch-account',
    'sign-out',
  ]);
  act(() => items.find((entry) => entry.id === 'switch-organization')!.onPress());
  expect(mockSwitchOrganization).toHaveBeenCalledTimes(1);
  act(() => items.find((entry) => entry.id === 'sign-out')!.onPress());
  expect(mockRequestSignOut).toHaveBeenCalledTimes(1);
  act(() => renderer.unmount());
});

test('private deployment hides switch-organization and keeps switch-account and sign-out', () => {
  mockAccountState = {
    ...baseAccount,
    isEnterprise: true,
    isSignedIn: true,
    privateAddress: 'https://ai.acme.internal/api',
  };
  const { items, renderer } = renderMenu();
  expect(items.map((entry) => entry.id)).toEqual(['switch-account', 'sign-out']);
  act(() => renderer.unmount());
});

test('skips duplicate push when already on target page and disables account actions while busy', () => {
  mockPathname = '/settings/profile';
  mockAccountState = { ...baseAccount, isBusy: true, isSignedIn: true, name: 'Lin' };
  mockCloudState = subscribedState;
  const { items, renderer } = renderMenu();

  act(() => lastPopoverProps!.onHeaderPress!());
  expect(mockOnBeforeNavigate).not.toHaveBeenCalled();
  expect(mockPush).not.toHaveBeenCalled();

  for (const id of ['switch-organization', 'switch-account', 'sign-out']) {
    expect(items.find((entry) => entry.id === id)?.disabled).toBe(true);
  }
  expect(items.find((entry) => entry.id === 'subscription')?.disabled).toBeUndefined();

  act(() => renderer.unmount());
});

test('uses onOpenSettingsSubpage when provided so overlay drawer stays open for profile and usage', () => {
  mockAccountState = { ...baseAccount, isSignedIn: true, name: 'Lin' };
  mockCloudState = subscribedState;
  const mockOpenSettingsSubpage = jest.fn();
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <AccountAvatarMenu
        active
        onBeforeNavigate={mockOnBeforeNavigate}
        onOpenSettingsSubpage={mockOpenSettingsSubpage}
      />,
    );
  });

  act(() => lastPopoverProps!.onHeaderPress!());
  expect(mockOpenSettingsSubpage).toHaveBeenCalledWith('/settings/profile');
  expect(mockOnBeforeNavigate).not.toHaveBeenCalled();
  expect(mockPush).not.toHaveBeenCalled();

  const sub = lastPopoverProps!.items.find((entry) => entry.id === 'subscription')!;
  act(() => sub.onPress());
  expect(mockOpenSettingsSubpage).toHaveBeenCalledWith('/settings/usage');
  expect(mockOnBeforeNavigate).not.toHaveBeenCalled();
  expect(mockPush).not.toHaveBeenCalled();

  act(() => renderer.unmount());
});
