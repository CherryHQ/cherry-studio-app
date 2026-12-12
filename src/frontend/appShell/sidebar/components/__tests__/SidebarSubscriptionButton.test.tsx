import { type ReactNode } from 'react';
import { Platform, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { type CloudState } from '@/shared/contracts/cloud';

import { SidebarSubscriptionButton } from '../SidebarSubscriptionButton';

const mockOpenSubscription = jest.fn();
const mockOpenSettingsSubpage = jest.fn();
const signedOut: CloudState = {
  phase: 'signed_out',
  account: null,
  models: [],
  plans: null,
  isRefreshing: false,
};
let mockAccount: { isEnterprise: boolean; isSignedIn: boolean };
let mockCloud: CloudState;
let renderer: ReactTestRenderer;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    Surface: ({ children, ...props }: { children: ReactNode }) =>
      createElement('Surface', props, children),
  };
});
jest.mock('@cherrystudio/app-icons/icons/sparkles', () => () => null);
jest.mock('react-native-gesture-handler', () => {
  const { createElement } = jest.requireActual('react');
  return {
    Pressable: ({ children, ...props }: { children?: ReactNode }) =>
      createElement('Pressable', props, children),
  };
});
jest.mock('@/frontend/appShell/account', () => ({ useAccount: () => ({ state: mockAccount }) }));
jest.mock('@/frontend/hooks/useCloud', () => ({ useCloud: () => ({ state: mockCloud }) }));
jest.mock('@/frontend/appShell/cloud', () => {
  const billing = jest.requireActual('@/frontend/appShell/cloud/billingChannel');
  const subscription = jest.requireActual('@/frontend/appShell/cloud/cloudSubscriptionSummary');
  return {
    canShowCloudUpgradeEntries: billing.canShowCloudUpgradeEntries,
    selectCloudSubscriptionSummary: subscription.selectCloudSubscriptionSummary,
    openSubscriptionSheet: (request: unknown) => mockOpenSubscription(request),
  };
});
jest.mock('../../context', () => ({
  useSidebarActions: () => ({ openSettingsSubpage: mockOpenSettingsSubpage }),
}));

beforeEach(() => {
  jest.clearAllMocks();
  jest.replaceProperty(Platform, 'OS', 'android');
  mockAccount = { isEnterprise: false, isSignedIn: false };
  mockCloud = { ...signedOut, distributionChannel: 'production-apk' };
});

afterEach(() => {
  act(() => renderer.unmount());
  jest.restoreAllMocks();
});

function renderButton(disabled = false) {
  act(() => {
    renderer = create(<SidebarSubscriptionButton disabled={disabled} />);
  });
  return renderer.root;
}

test('opens a sidebar subscription request with a visible pill label while signed out on an eligible channel', () => {
  const root = renderButton();
  const surface = root.findByType('Surface' as never);
  const entry = root.findByProps({ testID: 'sidebar-subscription' });
  expect(surface.props).toMatchObject({ interactive: true, shape: 'pill' });
  expect(entry.props.accessibilityLabel).toBe('cloud.subscription');
  expect(entry.findByType(Text).props.children).toBe('cloud.subscription');
  act(() => entry.props.onPress());
  expect(mockOpenSubscription).toHaveBeenCalledWith({ source: 'sidebar' });
  expect(mockOpenSettingsSubpage).not.toHaveBeenCalled();
});

test('preserves the subscribed usage shortcut when new Play purchases are unavailable', () => {
  mockAccount.isSignedIn = true;
  mockCloud = {
    ...signedOut,
    phase: 'ready',
    distributionChannel: 'production-google-play',
    account: {
      measured_at: '2026-01-01T00:00:00Z',
      account: { id: 'account', status: 'active' },
      device: { id: 'device' },
      entitlements: [{ is_free: false, plan_id: 'plus', status: 'active', model_ids: [] }],
      quota_pools: [],
    },
    plans: {
      measured_at: '2026-01-01T00:00:00Z',
      available_plans: [{ id: 'plus', display_name: 'Plus', is_free: false }],
      entitlements: [],
    },
  };
  const entry = renderButton().findByProps({ testID: 'sidebar-subscription' });
  expect(entry.props.accessibilityLabel).toBe('Plus');
  expect(entry.findByType(Text).props.children).toBe('Plus');
  act(() => entry.props.onPress());
  expect(mockOpenSettingsSubpage).toHaveBeenCalledWith('/settings/usage');
  expect(mockOpenSubscription).not.toHaveBeenCalled();
});

test.each(['enterprise', 'unavailable Play purchases'])(
  'hides the upgrade action for %s',
  (reason) => {
    mockAccount.isEnterprise = reason === 'enterprise';
    if (!mockAccount.isEnterprise)
      mockCloud = { ...mockCloud, distributionChannel: 'production-google-play' };
    expect(renderButton().findAllByProps({ testID: 'sidebar-subscription' })).toHaveLength(0);
  },
);

test('is disabled while the footer is unavailable', () => {
  const entry = renderButton(true).findByProps({ testID: 'sidebar-subscription' });
  expect(entry.props).toMatchObject({ disabled: true, accessibilityState: { disabled: true } });
});
