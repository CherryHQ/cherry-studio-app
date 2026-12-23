import type { BottomSheetSize } from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PolicyScope } from '@/frontend/components/Policy';
import {
  CLOUD_PROVIDER_ID,
  CLOUD_PROVIDER_NAME,
  CloudModelSchema,
  type CloudState,
} from '@/shared/contracts/cloud';
import { agentPolicy } from '@/shared/data/managedPolicy';
import { createUniqueModelId } from '@/shared/data/types/model';
import {
  DEFAULT_API_FEATURES,
  DEFAULT_PROVIDER_SETTINGS,
  type Provider,
} from '@/shared/data/types/provider';

import type { ModelPickerGroup, ModelPickerModelItem } from '../../utils/modelPickerData';
import type { ModelPickerListItem } from '../../utils/modelPickerListItems';
import { ModelPickerDrawer } from '../ModelPickerDrawer';

let mockEnabledProviders = [{ id: CLOUD_PROVIDER_ID }];
let mockGroups: ModelPickerGroup[] = [];
const signedOutCloud: CloudState = {
  account: null,
  isRefreshing: false,
  models: [],
  phase: 'signed_out',
  plans: null,
};
const cloudWithLockedAmd: CloudState = {
  ...signedOutCloud,
  account: {
    account: { id: 'account', status: 'active' },
    device: { id: 'device' },
    entitlements: [],
    measured_at: '2026-01-01T00:00:00Z',
    quota_pools: [],
  },
  models: [
    {
      requires_login: true,
      requires_plan: false,
      standalone: false,
      is_free: true,
      is_default: false,
      activation_endpoint: '/api/v1/amd/desktop/entry',
      activation_required: true,
      available_features: ['agent'],
      capabilities: [],
      context_window: 4096,
      display_name: 'GPT-OSS',
      endpoint_type: 'openai-chat-completions',
      id: 'amd/gpt-oss',
      max_output_tokens: 1024,
      provider: 'amd',
    },
  ],
  phase: 'ready',
};
const paidModel = CloudModelSchema.parse({
  id: 'paid-model',
  display_name: 'Paid Chat Model',
  available_features: ['chat'],
});
let mockCloudState = signedOutCloud;
const mockCloudPress = jest.fn();
const mockOpenSubscriptionSheet = jest.fn();
let mockAccountState: { isRestoringSession: boolean; isSignedIn?: boolean } = {
  isRestoringSession: false,
};
let mockListProps:
  | {
      bottomInset?: number;
      emptyText?: string;
      emptyAction?: { label: string; onPress: () => void };
      listItems: readonly ModelPickerListItem[];
      maxSelectedCount?: number;
      onPressRow(key: string): void;
      selectedModelIds?: readonly string[];
    }
  | undefined;
let mockSheetProps:
  | {
      bodyInset?: string;
      onClosed?: () => void;
      onSizeChange?: (size: BottomSheetSize) => void;
      open: boolean;
      presentation?: string;
      size: string;
      sizes?: readonly string[];
    }
  | undefined;
let mockOnSizeChange: ((size: BottomSheetSize) => void) | undefined;
let mockFilterItems: { id: string; onPress: () => void }[] = [];
const chosenModelId = 'provider::chosen';
const localProvider: Provider = {
  apiFeatures: DEFAULT_API_FEATURES,
  apiKeys: [],
  authType: 'api-key',
  id: 'provider',
  isEnabled: true,
  name: 'Provider',
  settings: DEFAULT_PROVIDER_SETTINGS,
};

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 34, left: 0, right: 0, top: 59 }),
}));

jest.mock('@/frontend/components/ModelRegistry', () => ({
  ModelRegistryGate: ({ children }: { children: ReactNode }) => children,
}));

jest.mock('@cherrystudio/ui/components', () => {
  const {
    Text: MockText,
    TextInput: MockTextInput,
    View: MockView,
  } = jest.requireActual('react-native');
  const { createElement } = jest.requireActual('react');
  const Button = (props: object) => createElement('Button', props);
  Button.Label = function ButtonLabel({ children }: { children: ReactNode }) {
    return <MockText>{children}</MockText>;
  };

  return {
    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

    EmptyIllustration: () => null,

    Picker: jest.requireActual('@cherrystudio/ui/components').Picker,
    useSearchablePickerSheet: jest.requireActual('@cherrystudio/ui/components')
      .useSearchablePickerSheet,

    Badge: jest.requireActual('@cherrystudio/ui/components').Badge,

    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    BottomSheet: ({
      bodyInset,
      children,
      footer,
      headerAction,
      onClosed,
      onSizeChange,
      open,
      presentation,
      size,
      sizes,
      testID,
      title,
    }: {
      bodyInset?: string;
      children: ReactNode;
      footer?: ReactNode;
      headerAction?: ReactNode;
      onClosed?: () => void;
      onSizeChange?: (size: BottomSheetSize) => void;
      open: boolean;
      presentation?: string;
      size: string;
      sizes?: readonly string[];
      testID: string;
      title: string;
    }) => {
      // Like the real portal, the sheet's content sits outside the screen's PolicyScope.
      const { PolicyScope: MockPolicyScope } = jest.requireActual(
        '@/frontend/components/Policy/PolicyScope',
      );
      const { OPEN_POLICY } = jest.requireActual('@/shared/data/managedPolicy');
      mockOnSizeChange = onSizeChange;
      mockSheetProps = { bodyInset, onClosed, onSizeChange, open, presentation, size, sizes };
      return (
        <MockView
          accessibilityLabel={title}
          accessibilityValue={{ text: size }}
          testID={`${testID}-surface`}
        >
          {headerAction}
          <MockPolicyScope policy={OPEN_POLICY}>{children}</MockPolicyScope>
          {footer}
        </MockView>
      );
    },
    Button,
    SearchField: ({ trailing, ...props }: Record<string, unknown>) => (
      <MockView>
        <MockTextInput onBlur={jest.fn()} {...props} testID={`${props.testID}-input`} />
        {trailing as ReactNode}
      </MockView>
    ),
    ActionMenu: ({ children, items }: { children: ReactNode; items: typeof mockFilterItems }) => {
      mockFilterItems = items;
      return <MockView>{children}</MockView>;
    },
  };
});

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@/frontend/appShell/cloud/subscriptionSheetStore', () => ({
  openSubscriptionSheet: (...args: unknown[]) => mockOpenSubscriptionSheet(...args),
}));

jest.mock('@/frontend/appShell/cloud', () => ({
  toCloudModelPreview: jest.requireActual('@/frontend/appShell/cloud/cloudModelPreview')
    .toCloudModelPreview,
  useCloudModelBrowser: (_enabled: boolean, use: 'agent' | 'general') => ({
    state: mockCloudState,
    accountState: mockAccountState,
    offers: jest
      .requireActual('@/frontend/appShell/cloud/cloudModelOffers')
      .getCloudModelOffers(mockCloudState, use),
    press: mockCloudPress,
    refresh: jest.fn(),
  }),
  useReturnedCloudModel: () => {},
}));

jest.mock('../../hooks/useModelPickerData', () => ({
  useModelPickerData: () => ({
    cloudState: mockCloudState,
    groups: mockGroups,
    providers: mockEnabledProviders,
    hasLoadedCatalog: true,
    isLoading: false,
  }),
}));

jest.mock('../ModelPickerList', () => {
  const { View: MockView } = jest.requireActual('react-native');

  return {
    ModelPickerList: (props: NonNullable<typeof mockListProps>) => {
      mockListProps = props;
      return <MockView />;
    },
  };
});

jest.mock('../ModelPickerCherryAiEntry', () => ({ ModelPickerCherryAiEntry: () => null }));

describe('ModelPickerDrawer', () => {
  let renderer: ReactTestRenderer;

  beforeEach(() => {
    mockCloudState = signedOutCloud;
    mockCloudPress.mockClear();
    mockOpenSubscriptionSheet.mockClear();
    mockAccountState = { isRestoringSession: false };
    mockGroups = [];
    mockEnabledProviders = [{ id: CLOUD_PROVIDER_ID }];
    mockListProps = undefined;
    mockSheetProps = undefined;
    mockOnSizeChange = undefined;
    mockFilterItems = [];
    act(() => {
      renderer = create(
        <ModelPickerDrawer
          modelType="text"
          onClose={jest.fn()}
          onSelect={jest.fn()}
          open
          selectedModelId={null}
        />,
      );
    });
  });

  afterEach(() => {
    act(() => renderer.unmount());
  });

  test('shows the empty CherryAI group only while the provider is enabled', () => {
    expect(mockListProps?.listItems).toEqual([]);

    const renderChat = () =>
      act(() => {
        renderer.update(
          <ModelPickerDrawer
            modelType="text"
            onClose={jest.fn()}
            onSelect={jest.fn()}
            open
            selectedModelId={null}
            variant="chat"
          />,
        );
      });

    renderChat();
    expect(mockListProps?.listItems).toEqual([
      expect.objectContaining({
        provider: expect.objectContaining({ id: CLOUD_PROVIDER_ID }),
        title: CLOUD_PROVIDER_NAME,
        type: 'groupHeader',
      }),
    ]);
    mockEnabledProviders = [];
    renderChat();
    expect(mockListProps?.listItems).toEqual([]);
  });

  test('finds the locked AMD row by name and by the free badge without a local projection', () => {
    mockCloudState = cloudWithLockedAmd;
    const render = (variant: 'chat' | 'usage') =>
      act(() => {
        renderer.update(
          <ModelPickerDrawer
            modelType="text"
            onClose={jest.fn()}
            onSelect={jest.fn()}
            open
            selectedModelId={null}
            variant={variant}
          />,
        );
      });

    render('chat');
    act(() => {
      renderer.root
        .findByProps({ testID: 'model-picker-search-input' })
        .props.onChangeText('gpt-oss');
      mockFilterItems.find((item) => item.id === 'free')?.onPress();
    });

    expect(mockListProps?.listItems).toMatchObject([
      { type: 'groupHeader', title: CLOUD_PROVIDER_NAME, content: undefined },
      {
        type: 'model',
        name: 'GPT-OSS',
        badges: ['free'],
        tag: { label: 'cloud.amd.tag' },
      },
    ]);

    render('usage');
    expect(mockListProps?.listItems).toEqual([]);
    mockEnabledProviders = [];
    render('chat');
    expect(mockListProps?.listItems).toEqual([]);
  });

  test.each([
    ['chat', 'signed_out', 'account.login.signIn'],
    ['chat', 'ready', 'cloud.subscription'],
    ['default', 'signed_out', 'account.login.signIn'],
    ['default', 'ready', 'cloud.subscription'],
  ] as const)('shows a browse-only paid offer in %s when %s', (variant, phase, label) => {
    mockCloudState = {
      ...(phase === 'ready' ? cloudWithLockedAmd : { ...signedOutCloud, guestCatalog: 'ready' }),
      models: [paidModel],
    };
    const onSelect = jest.fn();
    const loginReturnTo = variant === 'default' ? '/settings/model' : undefined;
    const selectedModelId = createUniqueModelId(CLOUD_PROVIDER_ID, paidModel.id);
    act(() => {
      renderer.update(
        <ModelPickerDrawer
          loginReturnTo={loginReturnTo}
          modelType="text"
          onClose={jest.fn()}
          onSelect={onSelect}
          open
          selectedModelId={selectedModelId}
          variant={variant}
        />,
      );
    });

    const row = mockListProps?.listItems.find((item) => item.type === 'model');
    expect(row).toMatchObject({ name: paidModel.display_name, tag: { label } });
    expect(row?.selectionId).toBeUndefined();
    expect(row?.disabled).toBeFalsy();
    act(() => mockListProps?.onPressRow(row!.key));
    expect(mockCloudPress).toHaveBeenCalledWith(
      paidModel.id,
      loginReturnTo ?? '/',
      expect.any(Function),
      false,
    );
    expect(onSelect).not.toHaveBeenCalled();
  });

  test('subscription-only mode lists selectable paid models and hides free, locked, AMD and provider rows', () => {
    const provider = { ...localProvider, id: CLOUD_PROVIDER_ID, name: CLOUD_PROVIDER_NAME };
    const cloudItem = (modelId: string) => {
      const id = createUniqueModelId(CLOUD_PROVIDER_ID, modelId);
      const item = localModel(modelId);
      return {
        ...item,
        modelId: id,
        provider,
        model: { ...item.model, id, providerId: provider.id },
      };
    };
    const free = { ...paidModel, id: 'free', is_free: true, requires_plan: false };
    const paidItem = cloudItem(paidModel.id);
    const blockedItem = {
      ...cloudItem('blocked'),
      paintingIssue: 'unsupported-vertex-image',
    } as const;
    mockGroups = [
      {
        provider,
        key: provider.id,
        title: provider.name,
        items: [paidItem, cloudItem(free.id), cloudItem('locked'), blockedItem],
      },
      {
        provider: localProvider,
        key: localProvider.id,
        title: localProvider.name,
        items: [localModel('other')],
      },
    ];
    mockCloudState = {
      ...cloudWithLockedAmd,
      models: [
        ...cloudWithLockedAmd.models,
        paidModel,
        free,
        { ...paidModel, id: 'locked' },
        { ...paidModel, id: 'blocked' },
      ],
      account: {
        ...cloudWithLockedAmd.account!,
        entitlements: [
          {
            plan_id: 'plus',
            status: 'active',
            is_free: false,
            model_ids: [paidModel.id, free.id, 'blocked'],
          },
        ],
      },
      plans: {
        measured_at: '2026-01-01T00:00:00Z',
        available_plans: [{ id: 'plus', is_free: false, display_name: 'Plus' }],
        entitlements: [],
      },
    };
    const onSelect = jest.fn();
    act(() =>
      renderer.update(
        <ModelPickerDrawer
          cloudSubscriptionOnly
          modelType="text"
          onClose={jest.fn()}
          onSelect={onSelect}
          open
          selectedModelId={null}
          variant="chat"
        />,
      ),
    );
    expect(mockListProps?.listItems.filter((item) => item.type === 'model')).toEqual([
      expect.objectContaining({
        selectionId: paidItem.modelId,
        tag: expect.objectContaining({ label: 'Plus' }),
      }),
    ]);
    act(() => mockListProps?.onPressRow(paidItem.key));
    expect(onSelect).toHaveBeenCalledWith(paidItem);
    expect(mockCloudPress).not.toHaveBeenCalled();
  });

  test('excludes a paid chat-only offer from translation settings', () => {
    mockCloudState = { ...cloudWithLockedAmd, models: [paidModel] };
    act(() => {
      renderer.update(
        <ModelPickerDrawer
          cloudUse="general"
          modelType="text"
          onClose={jest.fn()}
          onSelect={jest.fn()}
          open
          selectedModelId={null}
        />,
      );
    });
    expect(mockListProps?.listItems).toEqual([]);
  });

  test('retains full height after blur and clearing, and preserves search on manual collapse', () => {
    const sheet = () => renderer.root.findByProps({ testID: 'model-picker-surface' });
    const search = () => renderer.root.findByProps({ testID: 'model-picker-search-input' });

    expect(sheet().props.accessibilityValue).toEqual({ text: 'medium' });
    expect(mockSheetProps?.sizes).toEqual(['medium', 'full']);
    expect(mockSheetProps?.bodyInset).toBe('none');
    expect(mockSheetProps?.presentation).toBe('default');
    expect(mockListProps?.bottomInset).toBe(34);

    act(() => search().props.onFocus());
    expect(sheet().props.accessibilityValue).toEqual({ text: 'full' });

    act(() => search().props.onChangeText('qwen'));
    act(() => search().props.onBlur());
    expect(sheet().props.accessibilityValue).toEqual({ text: 'full' });

    act(() => search().props.onClear());
    expect(sheet().props.accessibilityValue).toEqual({ text: 'full' });

    act(() => search().props.onChangeText('qwen'));
    act(() => mockOnSizeChange?.('medium'));
    expect(sheet().props.accessibilityValue).toEqual({ text: 'medium' });
    expect(search().props.value).toBe('qwen');
  });

  test('stays mounted through controlled close settlement, resets state, and unmounts', () => {
    const surfaceNodes = () =>
      renderer.root.findAll(
        (node) => typeof node.type === 'string' && node.props.testID === 'model-picker-surface',
      );
    const search = () => renderer.root.findByProps({ testID: 'model-picker-search-input' });

    act(() => {
      renderer.update(
        <ModelPickerDrawer
          modelType="text"
          onClose={jest.fn()}
          onSelect={jest.fn()}
          open
          selectedModelId={null}
          variant="chat"
        />,
      );
    });
    act(() => search().props.onFocus());
    act(() => search().props.onChangeText('qwen'));
    act(() => mockFilterItems.find((item) => item.id === 'vision')?.onPress());
    expect(mockSheetProps?.size).toBe('full');

    act(() => {
      renderer.update(
        <ModelPickerDrawer
          modelType="text"
          onClose={jest.fn()}
          onSelect={jest.fn()}
          open={false}
          selectedModelId={null}
          variant="chat"
        />,
      );
    });
    expect(surfaceNodes()).toHaveLength(1);
    expect(mockSheetProps?.open).toBe(false);

    act(() => mockSheetProps?.onClosed?.());
    expect(surfaceNodes()).toHaveLength(0);

    act(() => {
      renderer.update(
        <ModelPickerDrawer
          modelType="text"
          onClose={jest.fn()}
          onSelect={jest.fn()}
          open
          selectedModelId={null}
          variant="chat"
        />,
      );
    });
    expect(surfaceNodes()).toHaveLength(1);
    expect(mockSheetProps?.size).toBe('medium');
    expect(search().props.value).toBe('');
    expect(
      renderer.root.findByProps({ testID: 'model-picker-filter' }).props.accessibilityState,
    ).toEqual({ selected: false });
  });

  test('distinguishes filtered emptiness and clears both the query and capability condition', () => {
    mockGroups = [
      {
        items: [localModel('text-model', 'Text model')],
        key: 'provider',
        provider: localProvider,
        title: 'Provider',
      },
    ];
    act(() => {
      renderer.update(
        <ModelPickerDrawer
          modelType="text"
          onClose={jest.fn()}
          onSelect={jest.fn()}
          open
          selectedModelId={null}
          variant="chat"
        />,
      );
    });
    const search = () => renderer.root.findByProps({ testID: 'model-picker-search-input' });
    act(() => search().props.onChangeText('missing'));
    act(() => mockFilterItems.find((item) => item.id === 'vision')?.onPress());

    expect(mockListProps?.listItems).toHaveLength(0);
    expect(mockListProps?.emptyText).toBe('settings.provider.models.search.empty');
    expect(mockListProps?.emptyAction?.label).toBe('modelPicker.clearConditions');

    act(() => mockListProps?.emptyAction?.onPress());

    expect(search().props.value).toBe('');
    expect(mockListProps?.listItems.filter((item) => item.type === 'model')).toHaveLength(1);
    expect(
      renderer.root.findByProps({ testID: 'model-picker-filter' }).props.accessibilityState,
    ).toEqual({ selected: false });
  });

  test('keeps only caller-compatible models and uses the caller empty copy', () => {
    act(() => renderer.unmount());
    mockGroups = [
      {
        items: [localModel('compatible'), localModel('incompatible')],
        key: 'provider',
        provider: localProvider,
        title: 'Provider',
      },
    ];

    act(() => {
      renderer = create(
        <ModelPickerDrawer
          emptyText="No compatible models"
          isModelVisible={(item) => item.modelId === 'provider::compatible'}
          modelType="image"
          onClose={jest.fn()}
          onSelect={jest.fn()}
          open
          selectedModelId={null}
        />,
      );
    });

    expect(
      mockListProps?.listItems
        .filter((item) => item.type === 'model')
        .map((item) => item.selectionId),
    ).toEqual(['provider::compatible']);
    expect(mockListProps?.emptyText).toBe('No compatible models');
  });

  test('offers only the models of an enclosing scope', () => {
    act(() => renderer.unmount());
    mockGroups = [
      {
        items: [localModel('pooled'), localModel('other')],
        key: 'provider',
        provider: localProvider,
        title: 'Provider',
      },
    ];

    act(() => {
      renderer = create(
        <PolicyScope
          policy={agentPolicy({
            isManaged: true,
            allowedModelIds: ['provider::pooled', 'provider::elsewhere'],
          })}
        >
          <ModelPickerDrawer
            modelType="text"
            onClose={jest.fn()}
            onSelect={jest.fn()}
            open
            selectedModelId={null}
          />
        </PolicyScope>,
      );
    });

    expect(
      mockListProps?.listItems
        .filter((item) => item.type === 'model')
        .map((item) => item.selectionId),
    ).toEqual(['provider::pooled']);
  });

  test('hides an empty unavailable CherryAI group when other providers are usable unless searched or reauth is required', () => {
    mockGroups = [
      {
        items: [localModel('text-model', 'Text model')],
        key: 'provider',
        provider: localProvider,
        title: 'Provider',
      },
    ];
    mockCloudState = { ...signedOutCloud, guestCatalog: 'error' };
    const renderChat = () =>
      act(() => {
        renderer.update(
          <ModelPickerDrawer
            modelType="text"
            onClose={jest.fn()}
            onSelect={jest.fn()}
            open
            selectedModelId={null}
            variant="chat"
          />,
        );
      });

    renderChat();
    expect(
      mockListProps?.listItems.some(
        (item) => item.type === 'groupHeader' && item.provider.id === CLOUD_PROVIDER_ID,
      ),
    ).toBe(false);

    act(() => {
      renderer.root
        .findByProps({ testID: 'model-picker-search-input' })
        .props.onChangeText(CLOUD_PROVIDER_NAME);
    });
    expect(mockListProps?.listItems[0]).toMatchObject({
      provider: expect.objectContaining({ id: CLOUD_PROVIDER_ID }),
      title: CLOUD_PROVIDER_NAME,
      type: 'groupHeader',
    });

    act(() => {
      renderer.root.findByProps({ testID: 'model-picker-search-input' }).props.onChangeText('');
    });
    mockCloudState = { ...signedOutCloud, accountIssue: 'reauth_required', phase: 'error' };
    renderChat();
    expect(mockListProps?.listItems[0]).toMatchObject({
      provider: expect.objectContaining({ id: CLOUD_PROVIDER_ID }),
      title: CLOUD_PROVIDER_NAME,
      type: 'groupHeader',
    });
  });

  test('offers a multi-select toggle beside the search capsule without a default header title', () => {
    const multiSelect = {
      enabled: false,
      maxCount: 8,
      onEnabledChange: jest.fn(),
      selectedModelIds: [chosenModelId],
    };
    const render = (enabled: boolean) =>
      act(() => {
        renderer.update(
          <ModelPickerDrawer
            modelType="text"
            multiSelect={{ ...multiSelect, enabled }}
            onClose={jest.fn()}
            onSelect={jest.fn()}
            open
            selectedModelId={null}
          />,
        );
      });
    const sheet = () => renderer.root.findByProps({ testID: 'model-picker-surface' });
    const toggle = () => renderer.root.findByProps({ testID: 'model-picker-multi-select' });

    render(false);
    expect(sheet().props.accessibilityLabel).toBeUndefined();
    expect(mockListProps?.selectedModelIds).toBeUndefined();
    expect(toggle().props).toMatchObject({
      accessibilityLabel: 'modelPicker.multiSelect.label',
      accessibilityState: { selected: false },
      shape: 'pill',
      size: 'sm',
      touchTarget: 'control',
      variant: 'secondary',
    });
    act(() => toggle().props.onPress());
    expect(multiSelect.onEnabledChange).toHaveBeenLastCalledWith(true);

    render(true);
    expect(sheet().props.accessibilityLabel).toBeUndefined();
    expect(mockListProps).toMatchObject({ maxSelectedCount: 8, selectedModelIds: [chosenModelId] });
    expect(toggle().props).toMatchObject({
      accessibilityHint: 'modelPicker.multiSelect.exit',
      accessibilityLabel: 'modelPicker.multiSelect.title',
      accessibilityState: { selected: true },
      shape: 'pill',
      size: 'sm',
      touchTarget: 'control',
      variant: 'default',
    });
    act(() => toggle().props.onPress());
    expect(multiSelect.onEnabledChange).toHaveBeenLastCalledWith(false);
  });

  test.each([
    { loginReturnTo: '/chat?sessionId=s1', destination: '/chat?sessionId=s1', resume: true },
    { loginReturnTo: undefined, destination: '/', resume: false },
  ])(
    'routes a cloud offer to $destination with resume=$resume',
    ({ loginReturnTo, destination, resume }) => {
      mockCloudState = cloudWithLockedAmd;
      const onClose = jest.fn();
      act(() => {
        renderer.update(
          <ModelPickerDrawer
            loginReturnTo={loginReturnTo}
            modelType="text"
            onClose={onClose}
            onSelect={jest.fn()}
            open
            selectedModelId={null}
            variant="chat"
          />,
        );
      });

      const row = mockListProps?.listItems.find((item) => item.type === 'model');
      expect(row).toBeDefined();
      act(() => mockListProps!.onPressRow(row!.key));
      expect(mockCloudPress).toHaveBeenCalledWith(
        'amd/gpt-oss',
        destination,
        expect.any(Function),
        resume,
      );
      expect(onClose).not.toHaveBeenCalled();
      act(() => mockCloudPress.mock.lastCall![2]());
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(renderer.root.findAllByProps({ testID: 'model-picker-surface' })).toHaveLength(0);
    },
  );

  test('passes onSubscribe for a signed-out empty CherryAI picker on an eligible channel', () => {
    const onClose = jest.fn();
    mockCloudState = {
      ...signedOutCloud,
      distributionChannel: 'production-apk',
      billing: { phase: 'unsupported' },
    };
    const render = () =>
      act(() => {
        renderer.update(
          <ModelPickerDrawer
            modelType="text"
            onClose={onClose}
            onSelect={jest.fn()}
            open
            selectedModelId={null}
            variant="chat"
          />,
        );
      });
    const entryProps = () => {
      const header = mockListProps?.listItems.find(
        (item) => item.type === 'groupHeader' && item.provider.id === CLOUD_PROVIDER_ID,
      );
      if (header?.type !== 'groupHeader') return undefined;
      return (header.content as { props?: { onSubscribe?: () => void } } | undefined)?.props;
    };

    mockAccountState = { isRestoringSession: false, isSignedIn: true };
    render();
    expect(entryProps()?.onSubscribe).toBeUndefined();

    mockAccountState = { isRestoringSession: false, isSignedIn: false };
    render();
    expect(entryProps()?.onSubscribe).toBeDefined();
    act(() => entryProps()?.onSubscribe?.());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockOpenSubscriptionSheet).toHaveBeenCalledWith({ source: 'model_picker' });
  });
});

function localModel(key: string, name = key): ModelPickerModelItem {
  const id = createUniqueModelId(localProvider.id, key);
  return {
    key,
    modelId: id,
    model: {
      id,
      modelId: key,
      name,
      providerId: localProvider.id,
      capabilities: [],
      isEnabled: true,
      isHidden: false,
      supportsStreaming: true,
    },
    provider: localProvider,
  };
}
