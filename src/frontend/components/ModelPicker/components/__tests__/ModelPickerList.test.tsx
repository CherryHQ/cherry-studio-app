import { MODEL_CAPABILITY } from '@cherrystudio/provider-registry';
import { IndexedPicker, Picker } from '@cherrystudio/ui/components';
import type { TFunction } from 'i18next';
import { type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { CLOUD_PROVIDER_ID, CLOUD_PROVIDER_NAME } from '@/shared/contracts/cloud';
import { createUniqueModelId } from '@/shared/data/types/model';
import {
  DEFAULT_API_FEATURES,
  DEFAULT_PROVIDER_SETTINGS,
  type Provider,
} from '@/shared/data/types/provider';

import { buildLocalModelPickerList } from '../../utils/buildLocalModelPickerList';
import type { ModelPickerListItem } from '../../utils/modelPickerListItems';
import { ModelPickerList } from '../ModelPickerList';

jest.mock('@test/cherry-ui/index-rail', () =>
  jest.requireActual('@test/cherry-ui').forward('IndexRail'),
);
jest.mock('@test/cherry-ui/selection-indicator', () =>
  jest.requireActual('@test/cherry-ui').forward('SelectionIndicator'),
);

jest.mock('@cherrystudio/ui/components', () => {
  const { Pressable: MockPressable, Text: MockText } = jest.requireActual('react-native');
  return {
    IndexedPicker: jest.requireActual('@cherrystudio/ui/components').IndexedPicker,

    Picker: jest.requireActual('@cherrystudio/ui/components').Picker,

    Badge: jest.requireActual('@cherrystudio/ui/components').Badge,

    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    Button: ({ children, onPress }: { children: ReactNode; onPress: () => void }) => (
      <MockPressable onPress={onPress} testID="empty-action">
        <MockText>{children}</MockText>
      </MockPressable>
    ),
    SelectionIndicator: () => null,
    IndexRail: Object.assign(() => null, { width: 48 }),
    ContentState: {
      Empty: ({ description, title }: { description?: string; title?: string }) => (
        <MockText>{title ?? description}</MockText>
      ),
    },
  };
});

jest.mock('@cherrystudio/ui/utils', () => ({ cn: (...names: unknown[]) => names.join(' ') }));
jest.mock('@test/cherry-ui/blur-backdrop', () => ({
  BlurTargetView: jest.requireActual('react-native').View,
}));
jest.mock('@/frontend/components/Avatar', () => ({ ModelAvatar: () => null }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
let mockLegendListProps: { contentContainerStyle?: { paddingBottom?: number } } | undefined;

jest.mock('@legendapp/list/react-native', () => ({
  LegendList: ({
    contentContainerStyle,
    data,
    extraData,
    renderItem,
  }: {
    contentContainerStyle?: { paddingBottom?: number };
    data: readonly { key: string }[];
    extraData: unknown;
    renderItem: (input: { item: { key: string }; extraData: unknown }) => ReactNode;
  }) => {
    mockLegendListProps = { contentContainerStyle };
    const { View: MockView } = jest.requireActual('react-native');
    return data.map((item) => (
      <MockView key={item.key}>{renderItem({ item, extraData })}</MockView>
    ));
  },
}));

describe('ModelPickerList', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    mockLegendListProps = undefined;
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('adds bottomInset to the scroll content container padding', () => {
    const provider = { id: 'provider', name: 'Provider' };
    const modelId = createUniqueModelId(provider.id, 'model');
    const listItems: ModelPickerListItem[] = [
      {
        isFirstGroup: true,
        key: provider.id,
        provider,
        title: provider.name,
        type: 'groupHeader',
      },
      { key: modelId, name: 'Model', selectionId: modelId, type: 'model' },
    ];

    act(() => {
      renderer = create(
        <ModelPickerList
          bottomInset={34}
          listItems={listItems}
          onPressRow={jest.fn()}
          selectedModelId={null}
        />,
      );
    });
    expect(mockLegendListProps?.contentContainerStyle?.paddingBottom).toBe(58);
  });

  test('marks the selected model and returns the pressed identity for identically named rows', () => {
    const onPressRow = jest.fn();
    act(() => {
      renderer = create(
        <ModelPickerList
          listItems={[
            { type: 'model', key: 'a/chat', name: 'Chat', selectionId: 'a::chat' },
            { type: 'model', key: 'b/chat', name: 'Chat', selectionId: 'b::chat' },
          ]}
          onPressRow={onPressRow}
          selectedModelId="b::chat"
        />,
      );
    });
    const rows = renderer!.root
      .findAllByProps({ accessibilityLabel: 'Chat' })
      .filter(
        (node) =>
          node.props.accessibilityRole === 'button' && typeof node.props.onPress === 'function',
      );
    expect(rows.some((row) => row.props.accessibilityState.selected)).toBe(true);
    act(() => rows.find((row) => !row.props.accessibilityState.selected)!.props.onPress());
    expect(onPressRow).toHaveBeenCalledWith('a/chat');
  });

  test('offers provider setup only after loading finishes', () => {
    const onPress = jest.fn();
    const element = (isLoading: boolean) => (
      <ModelPickerList
        emptyAction={{ label: 'Add provider', onPress }}
        emptyText="No models"
        isLoading={isLoading}
        listItems={[]}
        loadingText="Loading"
        onPressRow={jest.fn()}
        selectedModelId={null}
      />
    );

    act(() => {
      renderer = create(element(true));
    });
    expect(renderer?.root.findAllByProps({ testID: 'empty-action' })).toHaveLength(0);

    act(() => renderer?.update(element(false)));
    act(() => renderer?.root.findByProps({ testID: 'empty-action' }).props.onPress());

    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test('shows an unlocked plan tag below the model name alongside badges while keeping the selection indicator', () => {
    const provider: Provider = {
      id: CLOUD_PROVIDER_ID,
      name: CLOUD_PROVIDER_NAME,
      apiFeatures: DEFAULT_API_FEATURES,
      apiKeys: [],
      authType: 'api-key',
      isEnabled: true,
      settings: DEFAULT_PROVIDER_SETTINGS,
    };
    const paidUniqueId = createUniqueModelId(provider.id, 'paid');
    const picker = buildLocalModelPickerList(
      [
        {
          key: provider.id,
          title: provider.name,
          provider,
          items: ['paid', 'free', 'uncovered'].map((modelId) => {
            const id = createUniqueModelId(provider.id, modelId);
            return {
              key: id,
              modelId: id,
              isCloudFree: modelId === 'free',
              provider,
              model: {
                id,
                modelId,
                name: modelId,
                providerId: provider.id,
                capabilities: modelId === 'paid' ? [MODEL_CAPABILITY.IMAGE_RECOGNITION] : [],
                isEnabled: true,
                isHidden: false,
                supportsStreaming: true,
              },
            };
          }),
        },
      ],
      {
        onSelect: jest.fn(),
        showBadges: true,
        cloudPlanNames: new Map([
          ['paid', 'Plus'],
          ['free', 'Plus'],
        ]),
        t: ((key: string) => key) as TFunction,
      },
    );
    act(() => {
      renderer = create(<ModelPickerList {...picker} selectedModelId={paidUniqueId} />);
    });
    const rowText = (accessibilityLabel: string) =>
      renderer!.root
        .findByProps({ accessibilityRole: 'button', accessibilityLabel })
        .findAllByType(Text)
        .map((text) => text.props.children);
    expect(rowText('paid, Plus, models.capability.imageRecognition')).toEqual(['paid', 'Plus']);
    expect(rowText('free, models.capability.free')).toEqual(['free', 'models.badge.free']);
    expect(rowText('uncovered')).toEqual(['uncovered']);

    const paidResult = renderer!.root
      .findAllByType(Picker.Result)
      .find((node) => node.props.label === 'paid');
    expect(paidResult?.props.trailing).toBeUndefined();
    const paidBadgeRow = paidResult!.find(
      (node) =>
        node.type === View &&
        typeof node.props.className === 'string' &&
        node.props.className.includes('flex-wrap'),
    );
    const badgeTestIds = paidBadgeRow
      .findAll((node) => typeof node.props.testID === 'string' && node.type === View)
      .map((node) => node.props.testID);
    expect(badgeTestIds).toEqual(['cloud-model-plan-tag', 'model-picker-badge-vision']);
    const selectionIndicator = paidResult!.findByType(IndexedPicker.Indicator);
    expect(selectionIndicator.props.selected).toBe(true);
  });

  test.each([
    ['signed_out non-AMD', { reason: 'signed_out', isAmd: false }, 'account.login.signIn'],
    ['signed_out AMD', { reason: 'signed_out', isAmd: true }, 'cloud.amd.tag'],
    [
      'activation_required without status',
      { reason: 'activation_required', isAmd: true },
      'cloud.amd.tag',
    ],
    [
      'activation_required with register action',
      {
        reason: 'activation_required',
        isAmd: true,
        amdStatus: {
          status: 'unregistered' as const,
          action: 'register' as const,
          activated: false,
          registration_enabled: true,
          environment: 'production' as const,
        },
      },
      'cloud.amd.action.register',
    ],
    [
      'subscription_required',
      { reason: 'subscription_required', isAmd: false },
      'cloud.subscription',
    ],
  ] as const)(
    'a free model with %s shows the free badge and handles access on tap',
    (_label, config, lockLabel) => {
      const provider = { id: CLOUD_PROVIDER_ID, name: CLOUD_PROVIDER_NAME };
      const { amdStatus, isAmd, reason } = config as {
        reason: 'signed_out' | 'activation_required' | 'subscription_required';
        isAmd: boolean;
        amdStatus?: {
          status: 'unregistered';
          action: 'register';
          activated: boolean;
          registration_enabled: boolean;
          environment: 'production';
        };
      };
      const modelId = isAmd ? 'amd/gpt-oss' : 'gpt-oss';
      const id = createUniqueModelId(provider.id, modelId);
      const onCloudOffer = jest.fn();
      const onSelect = jest.fn();

      const picker = buildLocalModelPickerList(
        [
          {
            key: provider.id,
            provider,
            title: provider.name,
            items: [
              {
                isCloudFree: true,
                key: id,
                model: {
                  capabilities: [],
                  id,
                  modelId,
                  name: 'GPT-OSS',
                  providerId: provider.id,
                },
                provider,
                offer: {
                  isAmd,
                  amdStatus,
                  reason,
                  canViewUsage: false,
                  model: {
                    id: modelId,
                    display_name: 'GPT-OSS',
                    endpoint_type: 'openai-chat-completions',
                    requires_login: true,
                    requires_plan: !isAmd,
                    standalone: false,
                    is_free: true,
                    is_default: false,
                    provider: isAmd ? 'amd' : null,
                    activation_endpoint: isAmd ? '/api/v1/amd/desktop/entry' : null,
                    activation_required: isAmd,
                    context_window: 4096,
                    max_output_tokens: 512,
                    capabilities: [],
                    available_features: ['agent'],
                  },
                },
              },
            ],
          },
        ],
        { onCloudOffer, onSelect, showBadges: true, t: ((key: string) => key) as TFunction },
      );

      act(() => {
        renderer = create(
          <ModelPickerList
            {...picker}
            maxSelectedCount={1}
            selectedModelId={id}
            selectedModelIds={[id]}
          />,
        );
      });

      const row = renderer?.root.findByProps({ accessibilityRole: 'button' });
      expect(row?.findAllByType(Text).map((text) => text.props.children)).toEqual([
        'GPT-OSS',
        'models.badge.free',
        lockLabel,
      ]);
      expect(row?.props.accessibilityLabel).toBe(`GPT-OSS, models.capability.free, ${lockLabel}`);
      expect(row?.props.accessibilityState).toEqual({ selected: false, disabled: false });
      expect(row?.props.disabled).toBe(false);
      const lockedResult = renderer?.root.findByType(Picker.Result);
      expect(lockedResult?.props.trailing).toBeUndefined();
      const lockedBadgeRow = lockedResult!.find(
        (node) =>
          node.type === View &&
          typeof node.props.className === 'string' &&
          node.props.className.includes('flex-wrap'),
      );
      expect(
        lockedBadgeRow
          .findAll((node) => typeof node.props.testID === 'string' && node.type === View)
          .map((node) => node.props.testID),
      ).toEqual(['model-picker-badge-free', 'cloud-model-lock-tag']);
      act(() => row?.props.onPress());
      expect(onCloudOffer).toHaveBeenCalledWith(modelId);
      expect(onSelect).not.toHaveBeenCalled();
    },
  );
});
