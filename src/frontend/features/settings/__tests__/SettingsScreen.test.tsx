import type { ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import SettingsScreen from '../SettingsScreen';

let mockInsets = { bottom: 34, left: 0, right: 0, top: 59 };
let mockSpeechInset = 0;
const mockPush = jest.fn();
const mockOpenSubscriptionSheet = jest.fn();
let mockAccount = { isEnterprise: false, isSignedIn: false };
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
  useRouter: () => ({ push: mockPush }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ i18n: { language: 'en-US' }, t: (key: string) => key }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => mockInsets,
}));

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  const Button = (props: object) => createElement('Button', props);
  const Section = ({ children }: { children?: ReactNode }) =>
    createElement('Section', null, children);
  Section.Item = (props: object) => createElement('SectionItem', props);
  return { Button, Section };
});

jest.mock('@/frontend/appShell/account', () => ({
  accountSignInHref: (returnTo: string) => returnTo,
  organizationLabel: () => undefined,
  useAccount: () => ({ state: mockAccount }),
}));

jest.mock('@/frontend/appShell/cloud', () => ({
  CloudAvatarRing: ({ children }: { children?: ReactNode }) => children ?? null,
  formatQuotaPercent: () => '82%',
  openSubscriptionSheet: (...args: unknown[]) => mockOpenSubscriptionSheet(...args),
  selectCloudSubscriptionSummary: () => mockSummary,
}));

jest.mock('@/frontend/appShell/header', () => ({
  RouteHeader: () => null,
}));

jest.mock('@/frontend/appShell/speechPlayback', () => ({
  useSpeechPlaybackInset: () => mockSpeechInset,
}));

jest.mock('@/frontend/components/Avatar', () => ({
  ProfileAvatarImage: () => null,
}));

jest.mock('@/frontend/components/Policy', () => ({
  CapabilityLabel: ({ label }: { label: string }) => label,
}));

jest.mock('@/frontend/data/hooks', () => ({
  usePreference: () => ['Cherry', jest.fn()],
}));

jest.mock('@/frontend/hooks/useCloud', () => ({
  useCloud: () => ({
    state: {
      account: null,
      isRefreshing: false,
      models: [],
      phase: 'signed_out',
      plans: null,
    },
  }),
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
    mockAccount = { isEnterprise: false, isSignedIn: false };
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
});
