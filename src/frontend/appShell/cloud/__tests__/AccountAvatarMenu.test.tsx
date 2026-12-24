import {
  AvatarTrigger,
  PopoverMenu,
  type PopoverMenuItem,
  type PopoverMenuProps,
} from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';
import { AccessibilityInfo, AppState, type AppStateStatus, Platform, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  resetCurrentAccountRoute,
  setCurrentAccountRoute,
} from '@/frontend/appShell/account/accountNavigation';
import { useCloud } from '@/frontend/hooks/useCloud';
import type { AccountState } from '@/shared/contracts/account';
import type { CloudAccount, CloudState } from '@/shared/contracts/cloud';

import { getNativeStoreBilling } from '../../../../../modules/store-billing';
import { AccountAvatarMenu } from '../AccountAvatarMenu';
import { CloudAvatarRing } from '../CloudAvatarRing';
import * as cloudSubscriptionSummary from '../cloudSubscriptionSummary';

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockOpenSignIn = jest.fn();
const mockSwitchOrganization = jest.fn();
const mockRequestSignOut = jest.fn();
const mockOpenSubscriptionSheet = jest.fn();
const mockOnBeforeNavigate = jest.fn();
const mockUseCloudForegroundRefresh = jest.fn();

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

let mockAccountState: AccountState;
let mockCloudState: CloudState;
let lastPopoverProps: PopoverMenuProps | undefined;

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
}));
jest.mock('@cherrystudio/app-icons/icons/building-2', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/circle-user-round', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/log-in', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/log-out', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/message-square-text', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/server', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/sparkles', () => () => null);
jest.mock('uniwind', () => ({
  withUniwind: (component: unknown) => component,
  useUniwind: () => ({ theme: 'dark' }),
  useCSSVariable: (tokens: string[]) => tokens.map(() => 'black'),
  useResolveClassNames: () => ({}),
}));

jest.mock('@test/cherry-ui/surface', () =>
  jest.requireActual('@test/cherry-ui').forward('Surface'),
);

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return {
    AvatarTrigger: jest.requireActual('@cherrystudio/ui/components').AvatarTrigger,
    Badge: jest.requireActual('@cherrystudio/ui/components').Badge,
    Drawer: jest.requireActual('@cherrystudio/ui/components').Drawer,
    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,
    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    PopoverMenu: jest.fn((props: PopoverMenuProps) => {
      lastPopoverProps = props;
      return createElement('PopoverMenu', props, props.children, props.header);
    }),
    Surface: ({ children }: { children?: ReactNode }) => children,
  };
});

jest.mock('@/frontend/components/Avatar', () => ({ ProfileAvatarImage: () => null }));
jest.mock('@/frontend/data/CacheService', () => ({ cacheService: {} }));
jest.mock('@/frontend/data/hooks', () => ({ usePreference: () => ['Lin'] }));
jest.mock('../CloudAvatarRing', () => ({ CloudAvatarRing: () => null }));
jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual('react');
  const { View: NativeView } = jest.requireActual('react-native');

  const useSharedValue = (initialValue: number) => {
    const ref = React.useRef(null) as {
      current: { get: () => number; set: (next: number) => void; value: number } | null;
    };
    ref.current ??= {
      get() {
        return this.value;
      },
      set(next: number) {
        this.value = next;
      },
      value: initialValue,
    };
    return ref.current;
  };

  return {
    __esModule: true,
    default: {
      View: ({ children, ...props }: { children?: ReactNode }) =>
        React.createElement(NativeView, props, children),
    },
    Easing: { bezier: () => 'bezier', linear: 'linear' },
    ReduceMotion: { Never: 'never' },
    useAnimatedStyle: (factory: () => object) => factory(),
    useReducedMotion: () => false,
    useSharedValue,
    withSpring: (value: number) => value,
    withTiming: (value: number) => value,
  };
});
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
  useCloud: jest.fn(() => ({ cloud: { refresh: jest.fn() }, state: mockCloudState })),
  useCloudForegroundRefresh: (...args: unknown[]) => mockUseCloudForegroundRefresh(...args),
}));

function renderMenu(active = true, triggerVariant: 'avatar' | 'dock' = 'avatar') {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <AccountAvatarMenu
        active={active}
        onBeforeNavigate={mockOnBeforeNavigate}
        triggerVariant={triggerVariant}
      />,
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
  resetCurrentAccountRoute();
  jest.mocked(getNativeStoreBilling).mockReturnValue(null);
  mockAccountState = { ...baseAccount };
  mockCloudState = { phase: 'ready', isRefreshing: false, account: null, plans: null, models: [] };
});

test('signed-out avatar opens sign-in directly without an account popover', () => {
  const { renderer } = renderMenu();
  expect(PopoverMenu).not.toHaveBeenCalled();
  const trigger = renderer.root.findByProps({
    testID: 'account-avatar-menu',
    accessibilityRole: 'button',
  });
  expect(trigger.props).toMatchObject({
    accessibilityLabel: 'account.login.signIn',
    accessibilityState: { disabled: false },
  });
  act(() => trigger.props.onPress());
  expect(mockOpenSignIn).toHaveBeenCalledTimes(1);
  act(() => renderer.unmount());
});

test('disables direct sign-in while the account is busy', () => {
  mockAccountState = { ...baseAccount, isBusy: true };
  const { renderer } = renderMenu();
  expect(
    renderer.root.findByProps({ testID: 'account-avatar-menu', accessibilityRole: 'button' }).props,
  ).toMatchObject({
    disabled: true,
    accessibilityState: { disabled: true },
  });
  expect(PopoverMenu).not.toHaveBeenCalled();
  act(() => renderer.unmount());
});

test('subscribed state merges plan and remaining quota into one subscription row opening usage', () => {
  mockAccountState = { ...baseAccount, isSignedIn: true, name: 'Lin' };
  mockCloudState = subscribedState;
  const { item, items, renderer } = renderMenu();

  expect(items.map((entry) => entry.id)).toEqual([
    'subscription',
    'feedback',
    'switch-organization',
    'switch-account',
    'sign-out',
  ]);
  expect(items.every((entry) => entry.group === undefined)).toBe(true);
  expect(renderer.root.findAllByType(CloudAvatarRing)).toHaveLength(2);
  const sub = item('subscription')!;
  expect(sub.label).toBe('Cherry Pro');
  expect(sub.accessibilityValue?.text).toContain('Cherry Pro');
  expect(sub.accessibilityValue?.text).toContain('cloud.subscriptionMonth');
  expect(lastPopoverProps?.accessibilityValue?.text).toContain('cloud.subscriptionMonth');
  let trailingRenderer!: ReactTestRenderer;
  act(() => {
    trailingRenderer = create(<>{sub.trailing}</>);
  });
  const trailingNode = trailingRenderer.root.findByType(Text);
  expect(trailingNode.props.children).toBe('cloud.remainingPercentShort:0%');
  expect(trailingNode.props.numberOfLines).toBe(1);
  act(() => trailingRenderer.unmount());

  act(() => sub.onPress());
  expect(mockOnBeforeNavigate).toHaveBeenCalled();
  expect(mockPush).toHaveBeenCalledWith('/settings/usage');
  act(() => renderer.unmount());
});

test('cycles trigger ring ratios without re-rendering the account menu or recomputing its summary', async () => {
  mockAccountState = { ...baseAccount, isSignedIn: true };
  mockCloudState = subscribedState;
  const selectSummary = jest.spyOn(cloudSubscriptionSummary, 'selectCloudSubscriptionSummary');
  jest.useFakeTimers();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  const subscribe = jest.spyOn(AccessibilityInfo, 'addEventListener');
  const previousAppState = AppState.currentState;
  AppState.currentState = 'active';
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => {
      renderer = create(<AccountAvatarMenu active />);
    });
    const triggerRing = () =>
      renderer.root.findAllByType(CloudAvatarRing).find((entry) => entry.props.size === undefined)!;
    const menuRenders = jest.mocked(useCloud).mock.calls.length;
    const popoverRenders = jest.mocked(PopoverMenu).mock.calls.length;
    const summaryCalls = selectSummary.mock.calls.length;
    expect(triggerRing().props.active).toBe(true);
    expect(triggerRing().props.ratio).toBeUndefined();
    act(() => jest.advanceTimersByTime(4000));
    expect(triggerRing().props.ratio).toBe(0);
    act(() => jest.advanceTimersByTime(3000));
    expect(triggerRing().props.ratio).toBe(0.68);
    const changeMotion = subscribe.mock.calls.find(
      ([event]) => event === 'reduceMotionChanged',
    )![1];
    act(() => changeMotion(true));
    expect(triggerRing().props.active).toBe(false);
    expect(triggerRing().props.ratio).toBe(0);
    act(() => jest.advanceTimersByTime(7000));
    expect(triggerRing().props.ratio).toBe(0);
    act(() => changeMotion(false));
    expect(triggerRing().props.active).toBe(true);
    expect(triggerRing().props.ratio).toBeUndefined();
    expect(PopoverMenu).toHaveBeenCalledTimes(popoverRenders);
    expect(useCloud).toHaveBeenCalledTimes(menuRenders);
    expect(selectSummary).toHaveBeenCalledTimes(summaryCalls);
    expect(selectSummary).toHaveBeenLastCalledWith(
      subscribedState,
      expect.objectContaining({ includeModels: false, isEnterprise: false }),
    );
  } finally {
    AppState.currentState = previousAppState;
    act(() => renderer?.unmount());
    jest.useRealTimers();
  }
});

test.each([0, 2000, 4000])(
  'removes the expired ring after %i ms of suspended timers',
  (sleepTime) => {
    mockAccountState = { ...baseAccount, isSignedIn: true };
    jest.useFakeTimers();
    const listeners = new Set<(status: AppStateStatus) => void>();
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    });
    const now = Date.now();
    const expiresAt = now + 4000;
    const account = subscribedState.account!;
    mockCloudState = {
      ...subscribedState,
      account: {
        ...account,
        entitlements: [
          { ...account.entitlements[0], expires_at: new Date(expiresAt).toISOString() },
        ],
      },
    };
    let renderer: ReactTestRenderer | undefined;
    try {
      ({ renderer } = renderMenu(false));
      expect(renderer.root.findAllByType(CloudAvatarRing)).toHaveLength(2);

      if (sleepTime > 0) {
        act(() => listeners.forEach((listener) => listener('background')));
        jest.setSystemTime(now + sleepTime);
        act(() => listeners.forEach((listener) => listener('active')));
      }

      const remaining = expiresAt - Date.now();
      if (remaining > 0) {
        act(() => jest.advanceTimersByTime(remaining - 1));
        expect(renderer.root.findAllByType(CloudAvatarRing)).toHaveLength(2);
        act(() => jest.advanceTimersByTime(1));
      }

      expect(renderer.root.findAllByType(CloudAvatarRing)).toHaveLength(0);
      expect(lastPopoverProps?.accessibilityValue?.text).not.toContain('Cherry Pro');
    } finally {
      act(() => renderer?.unmount());
      jest.useRealTimers();
    }
  },
);

test('checks the earliest paid expiry even when the displayed plan expires later', () => {
  mockAccountState = { ...baseAccount, isSignedIn: true };
  const selectSummary = jest.spyOn(cloudSubscriptionSummary, 'selectCloudSubscriptionSummary');
  jest.useFakeTimers();
  const now = Date.now();
  const account = subscribedState.account!;
  const entitlement = account.entitlements[0];
  mockCloudState = {
    ...subscribedState,
    account: {
      ...account,
      entitlements: [
        { ...entitlement, expires_at: new Date(now + 8000).toISOString() },
        { ...entitlement, plan_id: 'other-plan', expires_at: new Date(now + 4000).toISOString() },
      ],
    },
  };
  let renderer: ReactTestRenderer | undefined;
  try {
    const menu = renderMenu(false);
    renderer = menu.renderer;
    expect(menu.item('subscription')?.accessibilityValue?.text).toContain('Cherry Pro');

    act(() => jest.advanceTimersByTime(4000));
    expect(selectSummary).toHaveBeenLastCalledWith(
      mockCloudState,
      expect.objectContaining({ now: now + 4000 }),
    );
    expect(menu.item('subscription')?.accessibilityValue?.text).toContain('Cherry Pro');

    act(() => jest.advanceTimersByTime(4000));
    expect(renderer.root.findAllByType(CloudAvatarRing)).toHaveLength(0);
  } finally {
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
  expect(renderer.root.findAllByType(CloudAvatarRing)).toHaveLength(0);
  expect(renderer.root.findAll((node) => Boolean(node.props['aria-hidden']))).toHaveLength(0);
  expect(items.map((entry) => entry.id)).toEqual([
    'feedback',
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
  expect(renderer.root.findAllByType(CloudAvatarRing)).toHaveLength(0);
  expect(renderer.root.findAll((node) => Boolean(node.props['aria-hidden']))).toHaveLength(0);
  expect(items.map((entry) => entry.id)).toEqual(['feedback', 'switch-account', 'sign-out']);
  act(() => renderer.unmount());
});

test('skips duplicate push when already on target page and disables account actions while busy', () => {
  mockAccountState = { ...baseAccount, isBusy: true, isSignedIn: true, name: 'Lin' };
  mockCloudState = subscribedState;
  const { items, renderer } = renderMenu();

  setCurrentAccountRoute({ pathname: '/settings/profile', returnTo: '/settings/profile' });
  act(() => lastPopoverProps!.onHeaderPress!());
  expect(mockOnBeforeNavigate).not.toHaveBeenCalled();
  expect(mockPush).not.toHaveBeenCalled();

  for (const id of ['switch-organization', 'switch-account', 'sign-out']) {
    expect(items.find((entry) => entry.id === id)?.disabled).toBe(true);
  }
  expect(items.find((entry) => entry.id === 'subscription')?.disabled).toBeUndefined();
  expect(items.find((entry) => entry.id === 'feedback')?.disabled).toBeUndefined();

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

test('passes active foreground-refresh intent only for non-enterprise surfaces', () => {
  const inactive = renderMenu(false);
  expect(mockUseCloudForegroundRefresh).toHaveBeenLastCalledWith(false);
  act(() => inactive.renderer.unmount());

  mockAccountState = { ...baseAccount, isEnterprise: true, isSignedIn: true };
  const enterprise = renderMenu(true);
  expect(mockUseCloudForegroundRefresh).toHaveBeenLastCalledWith(false);
  act(() => enterprise.renderer.unmount());

  mockAccountState = { ...baseAccount, isEnterprise: false, isSignedIn: true };
  const community = renderMenu(true);
  expect(mockUseCloudForegroundRefresh).toHaveBeenLastCalledWith(true);
  act(() => community.renderer.unmount());
});

test('uses replace instead of push when switching between settings subpages directly', () => {
  mockAccountState = { ...baseAccount, isSignedIn: true, name: 'Lin' };
  mockCloudState = subscribedState;
  const { item, renderer } = renderMenu();

  setCurrentAccountRoute({ pathname: '/settings', returnTo: '/settings' });
  act(() => lastPopoverProps!.onHeaderPress!());
  expect(mockPush).toHaveBeenCalledWith('/settings/profile');
  expect(mockReplace).not.toHaveBeenCalled();

  jest.clearAllMocks();
  setCurrentAccountRoute({ pathname: '/settings/profile', returnTo: '/settings/profile' });
  act(() => item('subscription')!.onPress());
  expect(mockReplace).toHaveBeenCalledWith('/settings/usage');
  expect(mockPush).not.toHaveBeenCalled();

  act(() => renderer.unmount());
});

test('hides subscribed row and ring when signed out even if cached entitlements remain', () => {
  mockAccountState = { ...baseAccount, isSignedIn: false };
  mockCloudState = subscribedState;
  const { item, renderer } = renderMenu();

  expect(item('subscription')).toBeUndefined();
  expect(renderer.root.findAllByType(CloudAvatarRing)).toHaveLength(0);
  expect(mockPush).not.toHaveBeenCalled();
  expect(mockReplace).not.toHaveBeenCalled();

  act(() => renderer.unmount());
});

test('feedback menu item opens feedback form directly via subpage callback or router navigation', () => {
  mockAccountState = { ...baseAccount, isSignedIn: true, name: 'Lin' };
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

  act(() => lastPopoverProps!.items.find((entry) => entry.id === 'feedback')!.onPress());
  expect(mockOpenSettingsSubpage).toHaveBeenCalledWith('/settings/about/feedback/new');
  expect(mockPush).not.toHaveBeenCalled();
  act(() => renderer.unmount());

  const routerMenu = renderMenu();
  act(() => routerMenu.item('feedback')!.onPress());
  expect(mockOnBeforeNavigate).toHaveBeenCalledTimes(1);
  expect(mockPush).toHaveBeenCalledWith('/settings/about/feedback/new');

  jest.clearAllMocks();
  setCurrentAccountRoute({
    pathname: '/settings/profile',
    returnTo: '/settings/profile',
  });
  act(() => routerMenu.item('feedback')!.onPress());
  expect(mockReplace).toHaveBeenCalledWith('/settings/about/feedback/new');
  expect(mockPush).not.toHaveBeenCalled();

  jest.clearAllMocks();
  setCurrentAccountRoute({
    pathname: '/settings/about/feedback/new',
    returnTo: '/settings/about/feedback/new',
  });
  act(() => routerMenu.item('feedback')!.onPress());
  expect(mockPush).not.toHaveBeenCalled();
  expect(mockReplace).not.toHaveBeenCalled();
  expect(mockOnBeforeNavigate).not.toHaveBeenCalled();
  act(() => routerMenu.renderer.unmount());
});

test('dock keeps subscription available after sign-in while the avatar switches to the account menu', () => {
  const { renderer: avatarRenderer } = renderMenu(true, 'avatar');
  expect(
    avatarRenderer.root.findAllByProps({ testID: 'account-avatar-menu-subscribe' }),
  ).toHaveLength(0);
  act(() => avatarRenderer.unmount());

  mockAccountState = { ...baseAccount, isBusy: true };
  const { renderer: busyRenderer } = renderMenu(true, 'dock');
  expect(
    busyRenderer.root.findByProps({ testID: 'account-avatar-menu', accessibilityRole: 'button' })
      .props,
  ).toMatchObject({
    disabled: true,
    accessibilityState: { disabled: true },
  });
  expect(PopoverMenu).not.toHaveBeenCalled();
  act(() => busyRenderer.unmount());

  mockAccountState = { ...baseAccount, isBusy: false };
  const { renderer } = renderMenu(true, 'dock');
  expect(PopoverMenu).not.toHaveBeenCalled();

  const avatarBtn = renderer.root.findByProps({
    testID: 'account-avatar-menu',
    accessibilityRole: 'button',
  });
  expect(avatarBtn.props).toMatchObject({
    accessibilityLabel: 'account.login.signIn',
    accessibilityState: { disabled: false },
  });
  act(() => avatarBtn.props.onPress());
  expect(mockOpenSignIn).toHaveBeenCalledTimes(1);

  const subscribeBtn = renderer.root.findByProps({ testID: 'account-avatar-menu-subscribe' });
  act(() => subscribeBtn.props.onPress());
  expect(mockOpenSubscriptionSheet).toHaveBeenCalledWith({ source: 'sidebar' });

  mockAccountState = { ...baseAccount, isSignedIn: true, name: 'Lin' };
  mockCloudState = freeState;
  act(() =>
    renderer.update(
      <AccountAvatarMenu active onBeforeNavigate={mockOnBeforeNavigate} triggerVariant="dock" />,
    ),
  );
  const signedInSubscribe = renderer.root.findByProps({ testID: 'account-avatar-menu-subscribe' });
  expect(signedInSubscribe.findByType(Text).props.children).toBe('cloud.subscription');
  act(() => signedInSubscribe.props.onPress());
  expect(mockOpenSubscriptionSheet).toHaveBeenCalledTimes(2);
  expect(mockOpenSubscriptionSheet).toHaveBeenLastCalledWith({ source: 'sidebar' });
  expect(mockOpenSignIn).toHaveBeenCalledTimes(1);
  expect(PopoverMenu).toHaveBeenCalled();
  expect(lastPopoverProps!.items.map((entry) => entry.id)).toContain('feedback');

  mockAccountState = {
    ...baseAccount,
    isEnterprise: true,
    isSignedIn: true,
    organizationName: 'Acme',
  };
  act(() =>
    renderer.update(
      <AccountAvatarMenu active onBeforeNavigate={mockOnBeforeNavigate} triggerVariant="dock" />,
    ),
  );
  expect(renderer.root.findAllByProps({ testID: 'account-avatar-menu-subscribe' })).toHaveLength(0);
  expect(renderer.root.findAllByProps({ testID: 'account-avatar-menu-usage' })).toHaveLength(0);
  act(() => renderer.unmount());
});

test('dock switches from subscription to confirmed remaining quota and opens usage independently of the avatar', () => {
  const openSubpage = jest.fn();
  mockAccountState = { ...baseAccount, isSignedIn: true };
  mockCloudState = freeState;
  const dock = () => (
    <AccountAvatarMenu
      onOpenSettingsSubpage={openSubpage}
      testID="sidebar-account-menu"
      triggerVariant="dock"
    />
  );
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(dock());
  });
  const usage = () => renderer.root.findByProps({ testID: 'sidebar-account-menu-usage' });
  const subscribe = () => renderer.root.findByProps({ testID: 'sidebar-account-menu-subscribe' });
  expect(subscribe().findByType(Text).props.children).toBe('cloud.subscription');

  mockCloudState = subscribedState;
  act(() => renderer.update(dock()));
  expect(renderer.root.findAllByProps({ testID: 'sidebar-account-menu-subscribe' })).toHaveLength(
    0,
  );
  expect(usage().findByType(Text).props.children).toBe('cloud.remainingPercentShort:0%');
  expect(renderer.root.findByType(AvatarTrigger).props.ratios).toEqual([0]);
  expect(usage().props.accessibilityLabel).toContain('cloud.subscriptionMonth');
  expect(usage().props.accessibilityLabel).toContain('cloud.remainingPercent:0%');
  act(() => usage().props.onPress());
  expect(openSubpage).toHaveBeenCalledTimes(1);
  expect(openSubpage).toHaveBeenCalledWith('/settings/usage');
  expect(mockOpenSubscriptionSheet).not.toHaveBeenCalled();
  expect(mockPush).not.toHaveBeenCalled();

  mockCloudState = {
    ...subscribedState,
    account: {
      ...subscribedState.account!,
      quota_pools: [{ ...pool, windows: [dailyWindow] }],
    },
  };
  act(() => renderer.update(dock()));
  expect(usage().findByType(Text).props.children).toBe('cloud.remainingPercentShort:68%');
  expect(renderer.root.findByType(AvatarTrigger).props.ratios).toEqual([0.68]);

  mockAccountState = baseAccount;
  act(() => renderer.update(dock()));
  expect(renderer.root.findAllByProps({ testID: 'sidebar-account-menu-usage' })).toHaveLength(0);
  expect(subscribe().findByType(Text).props.children).toBe('cloud.subscription');
  act(() => renderer.unmount());
});

test('dock keeps usage available without a quota snapshot and never fabricates a percentage', () => {
  mockAccountState = { ...baseAccount, isSignedIn: true };
  mockCloudState = {
    ...subscribedState,
    account: { ...subscribedState.account!, quota_pools: [] },
  };
  const { renderer } = renderMenu(true, 'dock');
  const usage = renderer.root.findByProps({ testID: 'account-avatar-menu-usage' });
  expect(usage.findByType(Text).props.children).toBe('Cherry Pro');
  act(() => usage.props.onPress());
  expect(mockPush).toHaveBeenCalledWith('/settings/usage');
  expect(mockOpenSubscriptionSheet).not.toHaveBeenCalled();
  act(() => renderer.unmount());
});

test('dock variant hides fused subscription trigger when Google Play billing cannot purchase', () => {
  jest.replaceProperty(Platform, 'OS', 'android');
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
  const { renderer } = renderMenu(true, 'dock');
  expect(renderer.root.findAllByProps({ testID: 'account-avatar-menu-subscribe' })).toHaveLength(0);
  expect(PopoverMenu).not.toHaveBeenCalled();
  act(() =>
    renderer.root
      .findByProps({ testID: 'account-avatar-menu', accessibilityRole: 'button' })
      .props.onPress(),
  );
  expect(mockOpenSignIn).toHaveBeenCalledTimes(1);
  mockAccountState = { ...baseAccount, isSignedIn: true };
  act(() => renderer.update(<AccountAvatarMenu triggerVariant="dock" />));
  expect(renderer.root.findAllByProps({ testID: 'account-avatar-menu-subscribe' })).toHaveLength(0);
  mockCloudState = {
    ...subscribedState,
    distributionChannel: mockCloudState.distributionChannel,
    billing: mockCloudState.billing,
  };
  act(() => renderer.update(<AccountAvatarMenu triggerVariant="dock" />));
  const usage = renderer.root.findByProps({ testID: 'account-avatar-menu-usage' });
  act(() => usage.props.onPress());
  expect(mockPush).toHaveBeenCalledWith('/settings/usage');
  expect(mockOpenSubscriptionSheet).not.toHaveBeenCalled();
  act(() => renderer.unmount());
});
