import { Platform, Pressable } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  CloudModelSchema,
  type CloudModel,
  type CloudModule,
  type CloudState,
} from '@/shared/contracts/cloud';

import type { SubscriptionSheetSource } from '../subscriptionSheetStore';
import { useCloudModelBrowser } from '../useCloudModelBrowser';

const mockRefresh = jest.fn(async () => undefined);
const mockRefreshProvider = jest.fn(async () => undefined);
const mockRefreshAmd = jest.fn(async () => undefined);
const mockShowAlert = jest.fn();
const mockPush = jest.fn();
const mockOpenSubscriptionSheet = jest.fn();

const signedOutState: CloudState = {
  phase: 'signed_out',
  isRefreshing: false,
  account: null,
  plans: null,
  models: [],
  guestCatalog: 'ready',
};

let mockCloudState: CloudState = signedOutState;

const mockCloud: CloudModule = {
  getState: () => mockCloudState,
  subscribe: () => () => undefined,
  refresh: mockRefresh,
  refreshProvider: mockRefreshProvider,
  refreshAccountClosure: jest.fn(async () => false),
  readAccountClosureStatus: jest.fn(async () => undefined),
  refreshAmd: mockRefreshAmd,
  createActivationEntry: jest.fn(async () => ''),
};

jest.mock('@cherrystudio/ui/components', () => ({
  useAlert: () => ({ alert: { show: mockShowAlert } }),
}));

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@/frontend/appShell/account', () => ({
  accountSignInHref: jest.fn(() => '/login'),
  rememberCloudModelTap: jest.fn((href: string) => href),
  useAccount: () => ({
    account: { getState: () => ({ isEnterprise: false, isRestoringSession: false }) },
    state: { isEnterprise: false, isRestoringSession: false },
  }),
}));

jest.mock('@/frontend/hooks/useCloud', () => ({
  useCloud: () => ({ cloud: mockCloud, state: mockCloudState }),
}));

jest.mock('../useCloudModelActivation', () => ({
  useCloudModelActivation: () => jest.fn(),
}));
jest.mock('../subscriptionSheetStore', () => ({
  openSubscriptionSheet: (...args: unknown[]) => mockOpenSubscriptionSheet(...args),
}));

const lockedAmdModel: CloudModel = {
  id: 'amd/gpt-oss',
  display_name: 'GPT-OSS',
  endpoint_type: 'openai-chat-completions',
  context_window: 8000,
  max_output_tokens: 512,
  capabilities: [],
  available_features: ['chat', 'translate'],
  requires_login: true,
  requires_plan: false,
  is_free: true,
  is_default: false,
  standalone: false,
  provider: 'amd',
  activation_required: true,
  activation_endpoint: '/api/v1/amd/desktop/entry',
};

const readyAccountState: CloudState = {
  phase: 'ready',
  isRefreshing: false,
  account: {
    measured_at: '2026-11-25T00:00:00Z',
    account: { id: 'account-1', status: 'active' },
    device: { id: 'device-1' },
    entitlements: [],
    quota_pools: [],
  },
  plans: null,
  models: [lockedAmdModel],
};

function Probe({
  autoRefresh,
  close,
  enabled,
  modelId,
  source,
}: {
  autoRefresh?: boolean;
  close?: () => void;
  enabled: boolean;
  modelId?: string;
  source?: SubscriptionSheetSource;
}) {
  const { press, refresh } = useCloudModelBrowser(enabled, 'agent', { autoRefresh, source });
  return modelId ? (
    <Pressable onPress={() => press(modelId, '/settings/model', close)} testID="cloud-offer" />
  ) : (
    <Pressable onPress={refresh} testID="manual-refresh" />
  );
}

describe('useCloudModelBrowser', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockCloudState = signedOutState;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.restoreAllMocks();
  });

  it.each([
    { source: undefined, expectedSource: 'model_picker' },
    { source: 'provider_detail', expectedSource: 'provider_detail' },
  ] as const)(
    'opens sign-in or the subscription sheet for a paid chat-only offer from $expectedSource',
    ({ source, expectedSource }) => {
      const paid = CloudModelSchema.parse({
        id: 'paid',
        display_name: 'Paid Chat Model',
        available_features: ['chat'],
      });
      const close = jest.fn();
      mockCloudState = { ...signedOutState, models: [paid] };
      act(() => {
        renderer = create(<Probe close={close} enabled modelId={paid.id} source={source} />);
      });
      const pressOffer = () =>
        renderer!.root.findByProps({ testID: 'cloud-offer' }).props.onPress();
      act(pressOffer);
      expect(mockPush).toHaveBeenCalledWith('/login');
      expect(mockShowAlert).not.toHaveBeenCalled();
      expect(mockOpenSubscriptionSheet).not.toHaveBeenCalled();

      close.mockClear();
      mockCloudState = { ...readyAccountState, models: [paid] };
      act(pressOffer);
      expect(mockPush).toHaveBeenCalledTimes(1);
      expect(mockShowAlert).not.toHaveBeenCalled();
      expect(mockOpenSubscriptionSheet).toHaveBeenCalledWith({
        source: expectedSource,
        modelId: paid.id,
        modelName: paid.display_name,
      });
      expect(close).toHaveBeenCalledTimes(1);
      expect(close.mock.invocationCallOrder[0]).toBeLessThan(
        mockOpenSubscriptionSheet.mock.invocationCallOrder[0]!,
      );
    },
  );

  it('shows a plan-required notice without closing the picker when Play becomes unpurchasable', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const paid = CloudModelSchema.parse({
      id: 'paid',
      display_name: 'Paid Chat Model',
      available_features: ['chat'],
    });
    const close = jest.fn();
    mockCloudState = { ...readyAccountState, models: [paid] };
    act(() => {
      renderer = create(<Probe close={close} enabled modelId={paid.id} />);
    });
    mockCloudState = {
      ...mockCloudState,
      distributionChannel: 'production-google-play',
      billing: { phase: 'unsupported' },
    };

    act(() => renderer!.root.findByProps({ testID: 'cloud-offer' }).props.onPress());
    expect(close).not.toHaveBeenCalled();
    expect(mockOpenSubscriptionSheet).not.toHaveBeenCalled();
    expect(mockShowAlert).toHaveBeenCalledWith({
      title: paid.display_name,
      description: 'cloud.planRequired',
    });
  });

  it('refreshes AMD status when signed in and browsing locked AMD offers', () => {
    mockCloudState = readyAccountState;

    act(() => {
      renderer = create(<Probe enabled />);
    });

    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockRefreshAmd).toHaveBeenCalledTimes(1);
  });

  it('skips mount refreshes when autoRefresh is disabled while preserving manual refresh', () => {
    mockCloudState = readyAccountState;

    act(() => {
      renderer = create(<Probe autoRefresh={false} enabled />);
    });

    expect(mockRefresh).not.toHaveBeenCalled();
    expect(mockRefreshAmd).not.toHaveBeenCalled();
    expect(mockRefreshProvider).not.toHaveBeenCalled();

    act(() => {
      renderer!.root.findByProps({ testID: 'manual-refresh' }).props.onPress();
    });

    expect(mockRefreshProvider).toHaveBeenCalledTimes(1);
  });

  it('does not refresh AMD status while signed out', () => {
    mockCloudState = { ...signedOutState, models: [lockedAmdModel] };

    act(() => {
      renderer = create(<Probe enabled />);
    });

    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockRefreshAmd).not.toHaveBeenCalled();
  });

  it('does not refresh AMD status when no locked AMD offer exists', () => {
    mockCloudState = {
      ...readyAccountState,
      models: [{ ...lockedAmdModel, activation_required: false }],
    };

    act(() => {
      renderer = create(<Probe enabled />);
    });

    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockRefreshAmd).not.toHaveBeenCalled();
  });

  it('does not refresh catalog or AMD status while disabled', () => {
    mockCloudState = readyAccountState;

    act(() => {
      renderer = create(<Probe enabled={false} />);
    });

    expect(mockRefresh).not.toHaveBeenCalled();
    expect(mockRefreshAmd).not.toHaveBeenCalled();
  });

  it('re-probes AMD status when reopening the picker after unsupported without looping while open', () => {
    mockCloudState = readyAccountState;

    act(() => {
      renderer = create(<Probe enabled />);
    });
    expect(mockRefreshAmd).toHaveBeenCalledTimes(1);

    mockCloudState = { ...readyAccountState, amd: { phase: 'unsupported' } };
    act(() => {
      renderer!.update(<Probe enabled />);
    });
    expect(mockRefreshAmd).toHaveBeenCalledTimes(1);

    act(() => {
      renderer!.update(<Probe enabled={false} />);
    });
    act(() => {
      renderer!.update(<Probe enabled />);
    });
    expect(mockRefreshAmd).toHaveBeenCalledTimes(2);
  });

  it('probes AMD status on mount when starting in unsupported state', () => {
    mockCloudState = { ...readyAccountState, amd: { phase: 'unsupported' } };

    act(() => {
      renderer = create(<Probe enabled />);
    });

    expect(mockRefreshAmd).toHaveBeenCalledTimes(1);
  });

  it.each<{ label: string; state: CloudState }>([
    {
      label: 'account status is disabled',
      state: {
        ...readyAccountState,
        account: {
          ...readyAccountState.account!,
          account: { id: 'account-1', status: 'disabled' },
        },
      },
    },
    {
      label: 'accountIssue is set',
      state: {
        ...readyAccountState,
        accountIssue: 'reauth_required',
      },
    },
    {
      label: 'activation_endpoint is null',
      state: {
        ...readyAccountState,
        models: [{ ...lockedAmdModel, activation_endpoint: null }],
      },
    },
    {
      label: 'model requires a plan without entitlement',
      state: {
        ...readyAccountState,
        models: [{ ...lockedAmdModel, requires_plan: true }],
      },
    },
  ])('does not refresh AMD status when $label', ({ state }) => {
    mockCloudState = state;

    act(() => {
      renderer = create(<Probe enabled />);
    });

    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockRefreshAmd).not.toHaveBeenCalled();
  });
});
