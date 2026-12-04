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
import {
  createUniqueModelId,
  MODALITY,
  MODEL_CAPABILITY,
  type Model,
} from '@/shared/data/types/model';
import {
  DEFAULT_API_FEATURES,
  DEFAULT_PROVIDER_SETTINGS,
  type Provider,
} from '@/shared/data/types/provider';

import type { ModelPickerGroup, ModelPickerModelItem } from '../../utils/modelPickerData';
import type { ModelPickerListItem } from '../../utils/modelPickerListItems';
import { clearRecentModelIds } from '../../utils/recentModels';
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
    SearchField: (props: Record<string, unknown>) => (
      <MockTextInput onBlur={jest.fn()} {...props} testID={`${props.testID}-input`} />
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

jest.mock('@/frontend/appShell/cloud', () => ({
  toCloudModelPreview: jest.requireActual('@/frontend/appShell/cloud/cloudModelPreview')
    .toCloudModelPreview,
  useCloudModelBrowser: (_enabled: boolean, use: 'agent' | 'general') => ({
    state: mockCloudState,
    accountState: { isRestoringSession: false },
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
    clearRecentModelIds();
    mockCloudState = signedOutCloud;
    mockCloudPress.mockClear();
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
    clearRecentModelIds();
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
        trailing: { label: 'cloud.amd.tag' },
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
    expect(row).toMatchObject({ name: paidModel.display_name, trailing: { label } });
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

  test('offers a multi-select mode entered and left from the header', () => {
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
    expect(sheet().props.accessibilityLabel).toBe('modelPicker.title');
    expect(mockListProps?.selectedModelIds).toBeUndefined();
    act(() => toggle().props.onPress());
    expect(multiSelect.onEnabledChange).toHaveBeenLastCalledWith(true);

    render(true);
    expect(sheet().props.accessibilityLabel).toBe('modelPicker.multiSelect.title');
    expect(mockListProps).toMatchObject({ maxSelectedCount: 8, selectedModelIds: [chosenModelId] });
    act(() => toggle().props.onPress());
    expect(multiSelect.onEnabledChange).toHaveBeenLastCalledWith(false);
  });

  test('forwards loginReturnTo or falls back to root when activating a cloud offer', () => {
    mockCloudState = cloudWithLockedAmd;
    const onClose = jest.fn();
    const renderChatOffer = (loginReturnTo?: string) =>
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

    const pressOffer = () => {
      const row = mockListProps?.listItems.find((item) => item.type === 'model');
      expect(row).toBeDefined();
      act(() => mockListProps?.onPressRow(row!.key));
    };

    renderChatOffer('/chat?sessionId=s1');
    pressOffer();
    expect(mockCloudPress).toHaveBeenLastCalledWith(
      'amd/gpt-oss',
      '/chat?sessionId=s1',
      expect.any(Function),
      true,
    );
    act(() => {
      (mockCloudPress.mock.calls.at(-1)?.[2] as (() => void) | undefined)?.();
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    renderChatOffer(undefined);
    pressOffer();
    expect(mockCloudPress).toHaveBeenLastCalledWith(
      'amd/gpt-oss',
      '/',
      expect.any(Function),
      false,
    );
  });

  test('excludes pure image-only models in chat and default pickers while keeping them in painting and usage pickers', () => {
    mockGroups = [
      {
        items: [
          localModel('deepseek-v4-flash', 'DeepSeek V4 Flash'),
          localModel('gpt-image-2', 'GPT-Image-2', {
            capabilities: [MODEL_CAPABILITY.IMAGE_RECOGNITION, MODEL_CAPABILITY.IMAGE_GENERATION],
            inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
            outputModalities: [MODALITY.IMAGE],
          }),
          localModel('gemini-flash-image', 'Gemini Flash Image', {
            capabilities: [MODEL_CAPABILITY.IMAGE_RECOGNITION, MODEL_CAPABILITY.IMAGE_GENERATION],
            inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
            outputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
          }),
        ],
        key: 'provider',
        provider: localProvider,
        title: 'Provider',
      },
    ];

    const visibleModelNames = () =>
      mockListProps?.listItems.filter((item) => item.type === 'model').map((item) => item.name);

    act(() => {
      renderer.update(
        <ModelPickerDrawer
          modelType="all"
          onClose={jest.fn()}
          onSelect={jest.fn()}
          open
          selectedModelId={null}
          variant="chat"
        />,
      );
    });
    expect(visibleModelNames()).toEqual(['DeepSeek V4 Flash', 'Gemini Flash Image']);

    act(() => {
      renderer.update(
        <ModelPickerDrawer
          modelType="all"
          onClose={jest.fn()}
          onSelect={jest.fn()}
          open
          selectedModelId={null}
          variant="default"
        />,
      );
    });
    expect(visibleModelNames()).toEqual(['DeepSeek V4 Flash', 'Gemini Flash Image']);

    act(() => {
      renderer.update(
        <ModelPickerDrawer
          modelType="image"
          onClose={jest.fn()}
          onSelect={jest.fn()}
          open
          selectedModelId={null}
          variant="default"
        />,
      );
    });
    expect(visibleModelNames()).toContain('GPT-Image-2');

    act(() => {
      renderer.update(
        <ModelPickerDrawer
          modelType="all"
          onClose={jest.fn()}
          onSelect={jest.fn()}
          open
          selectedModelId={null}
          variant="usage"
        />,
      );
    });
    expect(visibleModelNames()).toEqual(['DeepSeek V4 Flash', 'GPT-Image-2', 'Gemini Flash Image']);
  });

  test('filters models by expanded capability filters (reasoning, functionCalling, webSearch)', () => {
    mockGroups = [
      {
        items: [
          localModel('r1', 'DeepSeek R1', { capabilities: [MODEL_CAPABILITY.REASONING] }),
          localModel('sonnet', 'Claude Sonnet', { capabilities: [MODEL_CAPABILITY.FUNCTION_CALL] }),
          localModel('sonar', 'Perplexity Sonar', { capabilities: [MODEL_CAPABILITY.WEB_SEARCH] }),
        ],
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

    expect(mockFilterItems.map((item) => item.id)).toEqual([
      'all',
      'free',
      'vision',
      'reasoning',
      'functionCalling',
      'webSearch',
    ]);

    const visibleModelNames = () =>
      mockListProps?.listItems.filter((item) => item.type === 'model').map((item) => item.name);

    act(() => mockFilterItems.find((item) => item.id === 'reasoning')?.onPress());
    expect(visibleModelNames()).toEqual(['DeepSeek R1']);

    act(() => mockFilterItems.find((item) => item.id === 'functionCalling')?.onPress());
    expect(visibleModelNames()).toEqual(['Claude Sonnet']);

    act(() => mockFilterItems.find((item) => item.id === 'webSearch')?.onPress());
    expect(visibleModelNames()).toEqual(['Perplexity Sonar']);
  });

  test('shows a Recent section at the top after selecting a model and hides it while filtering', () => {
    const onSelect = jest.fn();
    mockGroups = [
      {
        items: [localModel('deepseek', 'DeepSeek V4'), localModel('claude', 'Claude Sonnet')],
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
          onSelect={onSelect}
          open
          selectedModelId="provider::deepseek"
          variant="chat"
        />,
      );
    });

    // No Recent section before any selection has been recorded.
    expect(
      mockListProps?.listItems.some(
        (item) => item.type === 'groupHeader' && item.title === 'modelPicker.recent',
      ),
    ).toBe(false);

    // Select Claude while DeepSeek was active: both are placed into Recent for 1-tap switching.
    act(() => mockListProps?.onPressRow('claude'));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ modelId: 'provider::claude' }));

    expect(mockListProps?.listItems.slice(0, 3)).toMatchObject([
      { type: 'groupHeader', title: 'modelPicker.recent', excludeFromFastScroll: true },
      { type: 'model', key: 'provider::claude:recent', name: 'Claude Sonnet' },
      { type: 'model', key: 'provider::deepseek:recent', name: 'DeepSeek V4' },
    ]);

    // Filtering hides the Recent section so search/filter results stay clean.
    act(() => {
      renderer.root
        .findByProps({ testID: 'model-picker-search-input' })
        .props.onChangeText('claude');
    });
    expect(
      mockListProps?.listItems.some(
        (item) => item.type === 'groupHeader' && item.title === 'modelPicker.recent',
      ),
    ).toBe(false);
  });
});

function localModel(key: string, name = key, overrides: Partial<Model> = {}): ModelPickerModelItem {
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
      ...overrides,
    },
    provider: localProvider,
  };
}
