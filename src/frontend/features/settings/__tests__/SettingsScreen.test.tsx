import type { ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import SettingsScreen from '../SettingsScreen';

let mockInsets = { bottom: 34, left: 0, right: 0, top: 59 };
let mockSpeechInset = 0;

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn() }),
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
  useAccount: () => ({ state: { isEnterprise: false, isSignedIn: false } }),
}));

jest.mock('@/frontend/appShell/cloud', () => ({
  CloudAvatarRing: ({ children }: { children?: ReactNode }) => children ?? null,
  formatQuotaPercent: () => '100%',
  openSubscriptionSheet: jest.fn(),
  selectCloudSubscriptionSummary: () => ({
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
  }),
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
    mockInsets = { bottom: 34, left: 0, right: 0, top: 59 };
    mockSpeechInset = 0;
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
});
