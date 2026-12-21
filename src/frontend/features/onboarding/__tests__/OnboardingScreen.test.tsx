import { Redirect } from 'expo-router';
import { type ReactNode } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { PreferenceProvider } from '@/frontend/data/PreferenceProvider';
import type { AccountModule, AccountState } from '@/shared/contracts/account';
import type { PreferenceSchema } from '@/shared/data/preference';
import { LATEST_PRIVACY_POLICY_VERSION } from '@/shared/utils/privacyConsent';

import { OnboardingScreen } from '../OnboardingScreen';
import { createPreferenceClient } from '../setup/__tests__/_onboardingTestUtils';

let mockFocused = true;
const mockReplace = jest.fn();
const mockToastShow = jest.fn();
const mockReportError = jest.fn();

let mockAccountState: AccountState;
const mockAccount: jest.Mocked<
  Pick<AccountModule, 'dismissPrompt' | 'inspectPrivateServer' | 'signIn'>
> = {
  dismissPrompt: jest.fn(),
  inspectPrivateServer: jest.fn(),
  signIn: jest.fn(),
};

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const FirstUse = {
    Button: ({
      children,
      disabled,
      loading,
      onPress,
      testID,
      variant,
    }: {
      children?: ReactNode;
      disabled?: boolean;
      loading?: boolean;
      onPress?: () => void;
      testID?: string;
      variant?: string;
    }) =>
      createElement(
        'OnboardingButton',
        { disabled: Boolean(disabled || loading), onPress, testID, variant },
        children,
      ),
    Consent: ({
      checked,
      children,
      controlTestID,
      disabled,
      onPress,
    }: {
      checked?: boolean;
      children?: ReactNode;
      controlTestID?: string;
      disabled?: boolean;
      onPress?: () => void;
    }) =>
      createElement(
        'OnboardingConsent',
        {
          accessibilityState: { checked: Boolean(checked), disabled: Boolean(disabled) },
          disabled: Boolean(disabled),
          onPress,
          testID: controlTestID,
        },
        children,
      ),
    QuietActions: ({
      actions,
    }: {
      actions: readonly {
        disabled?: boolean;
        label: string;
        onPress: () => void;
        testID?: string;
      }[];
    }) =>
      createElement(
        'OnboardingQuietActions',
        null,
        actions.map((action) =>
          createElement(
            'OnboardingQuietAction',
            {
              disabled: Boolean(action.disabled),
              key: action.testID ?? action.label,
              onPress: action.onPress,
              testID: action.testID,
            },
            action.label,
          ),
        ),
      ),
  };

  return {
    FirstUse,
    Input: (props: object) => createElement('Input', props),
    TextField: Object.assign(
      ({ children }: { children?: ReactNode }) => createElement('TextField', null, children),
      {
        Label: ({ children }: { children?: ReactNode }) =>
          createElement('TextFieldLabel', null, children),
      },
    ),
    Typography: {
      Caption: ({ children }: { children?: ReactNode }) => children,
      Span: ({ children, ...props }: { children?: ReactNode }) =>
        createElement('TypographySpan', props, children),
    },
    useToast: () => ({ toast: { show: mockToastShow } }),
  };
});

jest.mock('@cherrystudio/ui/layout', () => ({
  ContentStack: ({ children }: { children?: ReactNode }) =>
    jest
      .requireActual<typeof import('react')>('react')
      .createElement('ContentStack', null, children),
}));

jest.mock('react-i18next', () => ({
  Trans: ({ i18nKey }: { i18nKey: string }) => i18nKey,
  useTranslation: () => ({
    i18n: { language: 'zh-CN', resolvedLanguage: 'zh-CN' },
    t: (key: string) => key,
  }),
}));

jest.mock('expo-router', () => ({
  Redirect: (props: object) =>
    jest.requireActual<typeof import('react')>('react').createElement('Redirect', props),
  useFocusEffect: (effect: () => (() => void) | undefined) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    const isFocused = mockFocused;
    useEffect(() => (isFocused ? effect() : undefined), [effect, isFocused]);
  },
  useRouter: () => ({ replace: mockReplace }),
}));

jest.mock('expo-router/react-navigation', () => ({
  useIsFocused: () => mockFocused,
}));

jest.mock('@/frontend/data', () => jest.requireActual('@/frontend/data/hooks/usePreference'));
jest.mock('@/frontend/data/CacheService', () => ({
  cacheService: { setPersist: jest.fn() },
}));
jest.mock('@/frontend/utils/openExternalUrl', () => ({
  openExternalUrl: jest.fn(async () => undefined),
}));
jest.mock('@/frontend/appShell/privacy', () => ({
  usePrivacyConsent: () =>
    jest
      .requireActual<typeof import('@/frontend/appShell/privacy/usePrivacyConsent')>(
        '@/frontend/appShell/privacy/usePrivacyConsent',
      )
      .usePrivacyConsent(),
}));
jest.mock('@/frontend/appShell/account/useAccount', () => ({
  useAccount: () => ({ account: mockAccount, state: mockAccountState }),
}));
jest.mock('@/frontend/appShell/account/useAccountErrorReporter', () => ({
  useAccountErrorReporter: () => mockReportError,
}));
jest.mock('@/frontend/appShell/account', () => ({
  // The shared fields render inside a stand-in that exposes the form to the tests.
  AccountSignInFields: (
    props: Parameters<
      typeof import('@/frontend/appShell/account/AccountSignInFields').AccountSignInFields
    >[0],
  ) => {
    const { createElement } = jest.requireActual<typeof import('react')>('react');
    const { AccountSignInFields } = jest.requireActual<
      typeof import('@/frontend/appShell/account/AccountSignInFields')
    >('@/frontend/appShell/account/AccountSignInFields');
    return createElement(
      'AccountSignInFields',
      { form: props.form },
      createElement(AccountSignInFields, props),
    );
  },
  PrivateServerChip: (props: object) =>
    jest.requireActual<typeof import('react')>('react').createElement('PrivateServerChip', props),
  useAccount: () => ({ account: mockAccount, state: mockAccountState }),
  useAccountSignInForm: (
    options: Parameters<
      typeof import('@/frontend/appShell/account/useAccountSignInForm').useAccountSignInForm
    >[0],
  ) =>
    jest
      .requireActual<typeof import('@/frontend/appShell/account/useAccountSignInForm')>(
        '@/frontend/appShell/account/useAccountSignInForm',
      )
      .useAccountSignInForm(options),
}));
jest.mock('../components/OnboardingPage', () => ({
  OnboardingPage: ({
    children,
    description,
    footer,
    onBack,
    testID,
    title,
    variant,
  }: {
    children?: ReactNode;
    description?: string;
    footer?: ReactNode;
    onBack?: () => void;
    testID?: string;
    title: string;
    variant?: string;
  }) =>
    jest
      .requireActual<typeof import('react')>('react')
      .createElement(
        'OnboardingPage',
        { description, onBack, testID, title, variant },
        children,
        footer,
      ),
}));

function findByTestId(root: ReactTestInstance, testID: string): ReactTestInstance {
  return root.find((node) => node.props.testID === testID);
}

function hasTestId(root: ReactTestInstance, testID: string): boolean {
  return root.findAll((node) => node.props.testID === testID).length > 0;
}

async function renderScreen(initialPreferences: Partial<PreferenceSchema> = {}) {
  const client = createPreferenceClient({
    'app.onboarding.status': 'welcome',
    ...initialPreferences,
  });
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <PreferenceProvider preference={client}>
        <OnboardingScreen />
      </PreferenceProvider>,
    );
  });
  return {
    client,
    renderer,
    unmount: async () => {
      await act(async () => {
        renderer.unmount();
      });
    },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockFocused = true;
  mockAccountState = {
    hasPrompted: false,
    isBusy: false,
    isEnterprise: false,
    isRestoringCommunitySession: false,
    isRestoringSession: false,
    isSignedIn: false,
    needsSignIn: false,
  };
  mockAccount.signIn.mockResolvedValue(true);
  mockAccount.inspectPrivateServer.mockResolvedValue({
    address: 'https://enterprise.example.com',
    sso: false,
    canUsePassword: true,
  });
});

it('shows hero login with inline privacy checked by default without persisting on mount', async () => {
  const { client, renderer, unmount } = await renderScreen();
  const page = findByTestId(renderer.root, 'onboarding-account');
  expect(page.props.variant).toBe('welcome');
  expect(findByTestId(renderer.root, 'onboarding-local-storage-notice').props.children).toBe(
    'account.login.localStorageNotice',
  );
  expect(findByTestId(renderer.root, 'onboarding-analytics').props.accessibilityState).toEqual({
    checked: true,
    disabled: false,
  });
  expect(hasTestId(renderer.root, 'onboarding-sign-in')).toBe(true);
  expect(hasTestId(renderer.root, 'onboarding-use-own-provider')).toBe(true);
  expect(hasTestId(renderer.root, 'onboarding-private-login')).toBe(true);
  expect(hasTestId(renderer.root, 'onboarding-skip')).toBe(true);
  expect(client.setMultiple).not.toHaveBeenCalled();
  expect(client.getCachedValue('app.privacy.policy_version')).toBeUndefined();
  await unmount();
});

it.each(['sign-in', 'byok', 'skip'] as const)(
  'persists declined privacy consent when unchecked before %s',
  async (action) => {
    const { client, renderer, unmount } = await renderScreen();

    await act(async () => {
      findByTestId(renderer.root, 'onboarding-analytics').props.onPress();
    });
    expect(findByTestId(renderer.root, 'onboarding-analytics').props.accessibilityState).toEqual({
      checked: false,
      disabled: false,
    });

    await act(async () => {
      if (action === 'sign-in') findByTestId(renderer.root, 'onboarding-sign-in').props.onPress();
      else if (action === 'byok')
        findByTestId(renderer.root, 'onboarding-use-own-provider').props.onPress();
      else findByTestId(renderer.root, 'onboarding-skip').props.onPress();
    });

    expect(client.setMultiple).toHaveBeenCalledWith(
      {
        'app.privacy.data_collection.enabled': false,
        'app.privacy.policy_version': LATEST_PRIVACY_POLICY_VERSION,
      },
      { optimistic: false },
    );
    await unmount();
  },
);

it('commits privacy and login status before signIn, then marks completed on success', async () => {
  const callOrder: string[] = [];
  const { client, renderer, unmount } = await renderScreen();
  const originalSetMultiple = client.setMultiple.getMockImplementation()!;
  client.setMultiple.mockImplementation(async (updates, options) => {
    callOrder.push(`prefs:${JSON.stringify(updates)}`);
    return originalSetMultiple(updates, options);
  });
  mockAccount.signIn.mockImplementation(async () => {
    callOrder.push('signIn');
    return true;
  });

  await act(async () => {
    findByTestId(renderer.root, 'onboarding-sign-in').props.onPress();
  });

  expect(callOrder).toEqual([
    `prefs:${JSON.stringify({
      'app.privacy.data_collection.enabled': true,
      'app.privacy.policy_version': LATEST_PRIVACY_POLICY_VERSION,
    })}`,
    `prefs:${JSON.stringify({ 'app.onboarding.status': 'login' })}`,
    'signIn',
    `prefs:${JSON.stringify({ 'app.onboarding.status': 'completed' })}`,
  ]);
  expect(renderer.root.findByType(Redirect).props.href).toBe('/');
  await unmount();
});

it('commits privacy, dismisses prompt, saves pending, and opens provider setup on BYOK', async () => {
  const { client, renderer, unmount } = await renderScreen();

  await act(async () => {
    findByTestId(renderer.root, 'onboarding-use-own-provider').props.onPress();
  });

  expect(client.setMultiple).toHaveBeenNthCalledWith(
    1,
    {
      'app.privacy.data_collection.enabled': true,
      'app.privacy.policy_version': LATEST_PRIVACY_POLICY_VERSION,
    },
    { optimistic: false },
  );
  expect(mockAccount.dismissPrompt).toHaveBeenCalledTimes(1);
  expect(client.setMultiple).toHaveBeenNthCalledWith(
    2,
    { 'app.onboarding.status': 'pending' },
    { optimistic: false },
  );
  expect(mockReplace).toHaveBeenCalledWith('/onboarding/provider');
  await unmount();
});

it('commits privacy, dismisses prompt, and skips to root on Set up later', async () => {
  const { client, renderer, unmount } = await renderScreen();

  await act(async () => {
    findByTestId(renderer.root, 'onboarding-skip').props.onPress();
  });

  expect(client.setMultiple).toHaveBeenNthCalledWith(
    1,
    {
      'app.privacy.data_collection.enabled': true,
      'app.privacy.policy_version': LATEST_PRIVACY_POLICY_VERSION,
    },
    { optimistic: false },
  );
  expect(mockAccount.dismissPrompt).toHaveBeenCalledTimes(1);
  expect(client.setMultiple).toHaveBeenNthCalledWith(
    2,
    { 'app.onboarding.status': 'skipped' },
    { optimistic: false },
  );
  expect(mockReplace).toHaveBeenCalledWith('/');
  await unmount();
});

it.each(['sign-in', 'byok', 'skip'] as const)(
  'shows danger toast and blocks %s when saving privacy consent fails',
  async (action) => {
    const { client, renderer, unmount } = await renderScreen();
    client.setMultiple.mockRejectedValueOnce(new Error('disk full'));

    await act(async () => {
      if (action === 'sign-in') findByTestId(renderer.root, 'onboarding-sign-in').props.onPress();
      else if (action === 'byok')
        findByTestId(renderer.root, 'onboarding-use-own-provider').props.onPress();
      else findByTestId(renderer.root, 'onboarding-skip').props.onPress();
    });

    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'privacyConsent.saveFailed',
      variant: 'danger',
    });
    expect(mockAccount.signIn).not.toHaveBeenCalled();
    expect(mockAccount.dismissPrompt).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(client.setMultiple).toHaveBeenCalledTimes(1);
    await unmount();
  },
);

it('toggles private deployment mode, commits privacy before inspect, and switches back', async () => {
  const { client, renderer, unmount } = await renderScreen();

  await act(async () => {
    findByTestId(renderer.root, 'onboarding-private-login').props.onPress();
  });

  expect(findByTestId(renderer.root, 'onboarding-account').props.variant).toBe('step');
  expect(hasTestId(renderer.root, 'onboarding-analytics')).toBe(true);
  expect(hasTestId(renderer.root, 'onboarding-private-continue')).toBe(true);
  expect(client.setMultiple).not.toHaveBeenCalled();

  await act(async () => {
    renderer.root
      .findByType('AccountSignInFields' as never)
      .props.form.setAddress('https://enterprise.example.com');
  });
  await act(async () => {
    findByTestId(renderer.root, 'onboarding-private-continue').props.onPress();
  });

  expect(client.setMultiple).toHaveBeenCalledWith(
    {
      'app.privacy.data_collection.enabled': true,
      'app.privacy.policy_version': LATEST_PRIVACY_POLICY_VERSION,
    },
    { optimistic: false },
  );
  expect(mockAccount.inspectPrivateServer).toHaveBeenCalledWith('https://enterprise.example.com');

  await act(async () => {
    findByTestId(renderer.root, 'onboarding-private-login').props.onPress();
  });
  expect(findByTestId(renderer.root, 'onboarding-account').props.variant).toBe('welcome');
  expect(hasTestId(renderer.root, 'onboarding-use-own-provider')).toBe(true);
  await unmount();
});

it.each([
  ['allows passwords', true, { sso: true, signIn: true, username: true, password: true }],
  [
    'requires single sign-on',
    false,
    { sso: true, signIn: false, username: false, password: false },
  ],
])(
  'offers a private deployment that %s only the methods it accepts',
  async (_case, canUsePassword, expected) => {
    mockAccount.inspectPrivateServer.mockResolvedValue({
      address: 'https://enterprise.example.com',
      sso: true,
      canUsePassword,
    });
    const { renderer, unmount } = await renderScreen();
    await act(async () => {
      findByTestId(renderer.root, 'onboarding-private-login').props.onPress();
    });
    await act(async () => {
      renderer.root
        .findByType('AccountSignInFields' as never)
        .props.form.setAddress('https://enterprise.example.com');
    });
    await act(async () => {
      findByTestId(renderer.root, 'onboarding-private-continue').props.onPress();
    });

    const inputs = new Set(
      renderer.root
        .findAll((node) => node.type === 'Input')
        .map((node) => node.props.accessibilityLabel),
    );
    expect({
      sso: hasTestId(renderer.root, 'onboarding-sso'),
      signIn: hasTestId(renderer.root, 'onboarding-sign-in'),
      username: inputs.has('account.username'),
      password: inputs.has('account.password'),
    }).toEqual(expected);
    await unmount();
  },
);

it('renders login directly for legacy status and toggles privacy visibility from consent state', async () => {
  const consented = await renderScreen({
    'app.onboarding.status': 'permissions',
    'app.privacy.policy_version': LATEST_PRIVACY_POLICY_VERSION,
  });
  expect(hasTestId(consented.renderer.root, 'onboarding-account')).toBe(true);
  expect(hasTestId(consented.renderer.root, 'onboarding-analytics')).toBe(false);
  await consented.unmount();

  const pending = await renderScreen({
    'app.onboarding.status': 'permissions',
    'app.privacy.policy_version': '',
  });
  expect(hasTestId(pending.renderer.root, 'onboarding-account')).toBe(true);
  expect(hasTestId(pending.renderer.root, 'onboarding-analytics')).toBe(true);
  await pending.unmount();
});

it('handles restored sessions based on privacy consent state', async () => {
  mockAccountState = {
    ...mockAccountState,
    isSignedIn: true,
  };

  const pending = await renderScreen({ 'app.privacy.policy_version': '' });
  expect(hasTestId(pending.renderer.root, 'onboarding-analytics')).toBe(true);
  expect(hasTestId(pending.renderer.root, 'onboarding-continue')).toBe(true);
  expect(pending.client.setMultiple).not.toHaveBeenCalled();

  await act(async () => {
    findByTestId(pending.renderer.root, 'onboarding-continue').props.onPress();
  });

  expect(pending.client.setMultiple).toHaveBeenNthCalledWith(
    1,
    {
      'app.privacy.data_collection.enabled': true,
      'app.privacy.policy_version': LATEST_PRIVACY_POLICY_VERSION,
    },
    { optimistic: false },
  );
  expect(pending.client.setMultiple).toHaveBeenNthCalledWith(
    2,
    { 'app.onboarding.status': 'completed' },
    { optimistic: false },
  );
  await pending.unmount();

  const consented = await renderScreen({
    'app.privacy.policy_version': LATEST_PRIVACY_POLICY_VERSION,
  });
  expect(consented.client.setMultiple).toHaveBeenCalledWith(
    { 'app.onboarding.status': 'completed' },
    { optimistic: false },
  );
  await consented.unmount();
});
