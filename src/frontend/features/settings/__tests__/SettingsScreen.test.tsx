import { useFocusEffect } from 'expo-router';
import type { ReactNode } from 'react';
import { AppState, type AppStateStatus, Platform, ScrollView } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { CloudModelSchema, type CloudState } from '@/shared/contracts/cloud';

import { getNativeStoreBilling } from '../../../../../modules/store-billing';
import { SettingsScrollPage } from '../components/SettingsScrollPage';
import { CloudProviderDetail } from '../provider/detail/components/CloudProviderDetail';
import SettingsScreen from '../SettingsScreen';
import { CloudUsageScreen } from '../usage/CloudUsageScreen';

let mockInsets = { bottom: 34, left: 0, right: 0, top: 59 };
let mockSpeechInset = 0;
const mockPush = jest.fn();
const mockCloud = {
  getState: () => mockCloudState,
  refresh: jest.fn(async () => {}),
  refreshAmd: jest.fn(async () => {}),
  refreshBillingMethods: jest.fn(async () => {}),
  refreshProvider: jest.fn(async () => {}),
};
const mockOpenSubscriptionSheet = jest.fn();
let mockAccount = { isEnterprise: false, isSignedIn: false };
let mockCloudState: CloudState = {
  account: null,
  isRefreshing: false,
  models: [],
  phase: 'signed_out',
  plans: null,
};
let mockSummary: {
  activePlan?: { display_name: string };
  activePlanEntry?: unknown;
  activeQuotaWindows: unknown[];
  availablePaidPlans: unknown[];
  featuredAvailablePlan?: unknown;
  freeModels: unknown[];
  includedModels: unknown[];
  isEligible: boolean;
  isSubscribed: boolean;
  primaryQuotaWindow?: { ratio: number };
};

jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  useRouter: () => ({ push: mockPush }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ i18n: { language: 'en-US' }, t: (key: string) => key }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => mockInsets,
}));

jest.mock('@test/cherry-ui/image', () => jest.requireActual('@test/cherry-ui').forward('Image'));

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  const Button = (props: object) => createElement('Button', props);
  const Section = ({ children, ...props }: { children?: ReactNode }) =>
    createElement('Section', props, children);
  Section.Item = (props: object) => createElement('SectionItem', props);
  return {
    Badge: jest.requireActual('@cherrystudio/ui/components').Badge,
    AvatarTrigger: jest.requireActual('@cherrystudio/ui/components').AvatarTrigger,
    Usage: jest.requireActual('@cherrystudio/ui/components').Usage,
    Image: () => null,
    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    Button,
    ContentState: {
      Empty: () => null,
      Error: (props: object) => createElement('ContentError', props),
    },
    Section,
  };
});

jest.mock('@/frontend/appShell/account', () => ({
  ...jest.requireActual('@/frontend/appShell/account/accountRoute'),
  organizationLabel: () => undefined,
  useAccount: () => ({ state: mockAccount }),
}));

jest.mock('@/frontend/appShell/cloud', () => ({
  canShowCloudUpgradeEntries: jest.requireActual('@/frontend/appShell/cloud/billingChannel')
    .canShowCloudUpgradeEntries,
  CloudAvatarRing: ({ children }: { children?: ReactNode }) => children ?? null,
  formatQuotaPercent: () => '82%',
  openSubscriptionSheet: (...args: unknown[]) => mockOpenSubscriptionSheet(...args),
  selectCloudSubscriptionSummary: () => mockSummary,
  toCloudModelPreview: jest.requireActual('@/frontend/appShell/cloud/cloudModelPreview')
    .toCloudModelPreview,
  useCloudModelBrowser: () => ({
    accountState: mockAccount,
    state: mockCloudState,
    offers: new Map(),
  }),
  useReturnedCloudModel: () => {},
}));

jest.mock('../../../../../modules/store-billing', () => ({ getNativeStoreBilling: jest.fn() }));
jest.mock('@/frontend/appShell/branding', () => ({ getAppLogo: () => undefined }));

jest.mock('@/frontend/appShell/header', () => ({
  RouteHeader: () => null,
}));

jest.mock('@/frontend/appShell/speechPlayback', () => ({
  useSpeechPlaybackInset: () => mockSpeechInset,
}));

jest.mock('@/frontend/components/Avatar', () => ({
  ProfileAvatarImage: () => null,
}));
jest.mock('@/frontend/components/CloudModelLock', () => ({
  CloudModelLock: () => null,
}));

jest.mock('@/frontend/components/Policy', () => ({
  CapabilityLabel: ({ label }: { label: string }) => label,
}));

jest.mock('@/frontend/data/hooks', () => ({
  usePreference: () => ['Cherry', jest.fn()],
}));

jest.mock('@/frontend/hooks/useCloud', () => ({
  useCloud: () => ({
    cloud: mockCloud,
    state: mockCloudState,
  }),
}));

jest.mock('../provider/models/components/ProviderModelRow', () => ({
  ProviderModelRow: (props: object) => jest.requireActual('react').createElement('ModelRow', props),
}));

jest.mock('../provider', () => ({
  useProviderListNavigation: () => ({
    openProviderList: jest.fn(),
    prepareProviderList: jest.fn(),
  }),
}));

describe('SettingsScreen', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.restoreAllMocks();
    jest.mocked(getNativeStoreBilling).mockReturnValue(null);
    mockAccount = { isEnterprise: false, isSignedIn: false };
    mockCloudState = {
      account: null,
      isRefreshing: false,
      models: [],
      phase: 'signed_out',
      plans: null,
    };
    mockInsets = { bottom: 34, left: 0, right: 0, top: 59 };
    mockSpeechInset = 0;
    mockPush.mockClear();
    mockOpenSubscriptionSheet.mockClear();
    mockSummary = {
      activePlan: undefined,
      activePlanEntry: undefined,
      activeQuotaWindows: [],
      availablePaidPlans: [],
      featuredAvailablePlan: undefined,
      freeModels: [],
      includedModels: [],
      isEligible: true,
      isSubscribed: false,
      primaryQuotaWindow: undefined,
    };
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('adds breathing bottom padding above insets.bottom so the last section is not clipped', () => {
    mockInsets = { bottom: 34, left: 0, right: 0, top: 59 };
    mockSpeechInset = 12;

    act(() => {
      renderer = create(<SettingsScreen />);
    });

    const scrollView = renderer!.root.findByType(ScrollView);
    expect(scrollView.props.contentContainerStyle).toEqual({
      paddingBottom: 58,
      paddingTop: 12,
    });
  });

  it('opens trash directly from the dedicated Settings row', () => {
    act(() => {
      renderer = create(<SettingsScreen />);
    });

    const trashRow = renderer!.root.findByProps({ testID: 'settings-trash' });
    expect(trashRow.props.label).toBe('trash.settingsTitle');

    act(() => trashRow.props.onPress());
    expect(mockPush).toHaveBeenCalledWith('/settings/trash');
  });

  it('merges subscription into a single row while keeping AI usage stats independent', () => {
    act(() => {
      renderer = create(<SettingsScreen />);
    });

    expect(renderer!.root.findAllByProps({ testID: 'settings-cloud-usage' })).toHaveLength(0);

    const subRow = renderer!.root.findByProps({ testID: 'settings-cloud-subscription' });
    expect(subRow.props.label).toBe('cloud.subscription');
    expect(subRow.props.trailing.props.children).toBe('cloud.upgrade');

    act(() => subRow.props.onPress());
    expect(mockOpenSubscriptionSheet).toHaveBeenCalledWith({ source: 'settings' });
    expect(mockPush).not.toHaveBeenCalled();

    const aiUsageRow = renderer!.root.findByProps({ testID: 'settings-ai-usage' });
    act(() => aiUsageRow.props.onPress());
    expect(mockPush).toHaveBeenCalledWith('/home/ai-usage');
  });

  it('gives signed-out users separate profile and sign-in controls', () => {
    act(() => {
      renderer = create(<SettingsScreen />);
    });

    const profile = renderer!.root.findAllByProps({
      accessibilityHint: 'settings.profile.edit',
    })[0]!;
    const signIn = renderer!.root.findByType('Button' as never);
    expect(profile.findAllByType('Button' as never)).toHaveLength(0);
    expect(profile.props.accessibilityRole).toBe('button');
    expect(signIn.props.children).toBe('account.login.signIn');
    act(() => signIn.props.onPress());
    expect(mockPush.mock.calls).toEqual([
      [{ pathname: '/login', params: { returnTo: '/settings' } }],
    ]);
    act(() => profile.props.onPress());
    expect(mockPush).toHaveBeenLastCalledWith('/settings/profile');
  });

  it('navigates the merged subscription row to details when signed in and subscribed', () => {
    mockAccount = { isEnterprise: false, isSignedIn: true };
    mockSummary = {
      ...mockSummary,
      activePlan: { display_name: 'Cherry Plus' },
      isSubscribed: true,
      primaryQuotaWindow: { ratio: 0.82 },
    };

    act(() => {
      renderer = create(<SettingsScreen />);
    });

    const subRow = renderer!.root.findByProps({ testID: 'settings-cloud-subscription' });
    expect(subRow.props.trailing.props.children).toBe('Cherry Plus · cloud.remainingPercent');

    act(() => subRow.props.onPress());
    expect(mockPush).toHaveBeenCalledWith('/settings/usage');
    expect(mockOpenSubscriptionSheet).not.toHaveBeenCalled();
  });

  it('refreshes stale usage on focus and foreground and forces refresh from the header', () => {
    mockAccount = { isEnterprise: false, isSignedIn: true };
    mockCloudState = { ...mockCloudState, phase: 'ready' };
    const { refresh, refreshBillingMethods, refreshProvider } = mockCloud;
    refresh.mockClear();
    refreshBillingMethods.mockClear();
    refreshProvider.mockClear();
    let onAppStateChange: ((state: AppStateStatus) => void) | undefined;
    const remove = jest.fn();
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      onAppStateChange = listener;
      return { remove };
    });

    act(() => {
      renderer = create(<CloudUsageScreen />);
    });
    const focus = jest.mocked(useFocusEffect).mock.lastCall?.[0];
    const blur = focus?.();
    expect(refresh).toHaveBeenCalledWith('if-stale');
    expect(refreshBillingMethods).toHaveBeenCalledWith('if-stale');
    onAppStateChange?.('background');
    expect(refresh).toHaveBeenCalledTimes(1);
    onAppStateChange?.('active');
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(refreshBillingMethods).toHaveBeenCalledTimes(2);
    expect(refreshProvider).not.toHaveBeenCalled();

    const { rightActions } = renderer!.root.findByType(SettingsScrollPage).props.headerProps;
    rightActions[0].onPress();
    expect(refreshProvider).toHaveBeenCalledTimes(1);
    blur?.();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('retries AMD availability on provider focus and foreground when recovery is needed', () => {
    mockAccount = { isEnterprise: false, isSignedIn: true };
    mockCloudState = { ...mockCloudState, phase: 'ready' };
    mockCloud.refreshAmd.mockClear();
    const lifecycle = jest.spyOn(AppState, 'addEventListener');
    act(() => {
      renderer = create(<CloudProviderDetail />);
    });
    const blur = jest.mocked(useFocusEffect).mock.lastCall?.[0]();
    try {
      expect(mockCloud.refreshAmd).toHaveBeenCalledTimes(1);
      const resume = lifecycle.mock.lastCall?.[1];
      for (const phase of ['error', 'unsupported', 'loading'] as const) {
        mockCloudState = { ...mockCloudState, amd: { phase } };
        resume?.('active');
        expect(mockCloud.refreshAmd).toHaveBeenCalledTimes(phase === 'error' ? 2 : 3);
      }
    } finally {
      blur?.();
    }
  });

  it.each(['account_disabled', 'reauth_required'] as const)(
    'shows the %s account issue in usage even with a cached catalog',
    (accountIssue) => {
      mockAccount = { isEnterprise: false, isSignedIn: true };
      mockCloudState = {
        ...mockCloudState,
        phase: 'error',
        accountIssue,
        models: [CloudModelSchema.parse({ id: 'cached' })],
      };
      act(() => {
        renderer = create(<CloudUsageScreen />);
      });

      const error = renderer!.root.findByType('ContentError' as never);
      if (accountIssue === 'account_disabled') {
        expect(error.props.title).toBe('cloud.accountDisabled');
        expect(error.props.primaryAction).toBeUndefined();
      } else {
        expect(error.props.title).toBe('cloud.sessionExpired');
        act(() => error.props.primaryAction.onPress());
        expect(mockPush).toHaveBeenCalledWith({
          pathname: '/login',
          params: { returnTo: '/settings/usage', cancelTo: '/settings/usage', purpose: 'sign-in' },
        });
      }
    },
  );

  it('shows the usage model section only when the plan includes catalog models', () => {
    const included = CloudModelSchema.parse({ id: 'covered' });
    mockAccount = { isEnterprise: false, isSignedIn: true };
    mockCloudState = {
      ...mockCloudState,
      phase: 'ready',
      models: [included, CloudModelSchema.parse({ id: 'uncovered' })],
    };
    act(() => {
      renderer = create(<CloudUsageScreen />);
    });
    expect(renderer!.root.findAllByProps({ title: 'cloud.usage.includedModels' })).toHaveLength(0);

    mockSummary = { ...mockSummary, includedModels: [included] };
    act(() => renderer!.update(<CloudUsageScreen />));
    const modelSection = renderer!.root
      .findAllByType('Section' as never)
      .find(({ props }) => props.title === 'cloud.usage.includedModels');
    expect(modelSection).toBeDefined();
    expect(modelSection?.props.footer).toBeUndefined();
    expect(modelSection?.findByType('ModelRow' as never).props.model.modelId).toBe(included.id);
  });

  it('hides the unsubscribed subscription row on Android Play builds until Google Play purchasing is ready', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    mockCloudState = {
      ...mockCloudState,
      distributionChannel: 'production-google-play',
    };

    act(() => {
      renderer = create(<SettingsScreen />);
    });
    expect(renderer!.root.findAllByProps({ testID: 'settings-cloud-subscription' })).toHaveLength(
      0,
    );

    mockAccount = { isEnterprise: false, isSignedIn: true };
    mockSummary = {
      ...mockSummary,
      activePlan: { display_name: 'Cherry Plus' },
      isSubscribed: true,
      primaryQuotaWindow: { ratio: 0.82 },
    };
    act(() => renderer!.update(<SettingsScreen />));
    expect(
      renderer!.root
        .findAllByType('SectionItem' as never)
        .filter((node) => node.props.testID === 'settings-cloud-subscription'),
    ).toHaveLength(1);

    mockSummary = {
      ...mockSummary,
      activePlan: undefined,
      isSubscribed: false,
      primaryQuotaWindow: undefined,
    };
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
      phase: 'ready',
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
    act(() => renderer!.update(<SettingsScreen />));
    expect(
      renderer!.root
        .findAllByType('SectionItem' as never)
        .filter((node) => node.props.testID === 'settings-cloud-subscription'),
    ).toHaveLength(1);
  });
});
