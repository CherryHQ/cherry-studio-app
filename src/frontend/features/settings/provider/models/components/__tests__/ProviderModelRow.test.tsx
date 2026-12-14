import { MODEL_CAPABILITY } from '@cherrystudio/provider-registry';
import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { createUniqueModelId, type Model } from '@/shared/data/types/model';

import { ProviderModelRow } from '../ProviderModelRow';

jest.mock('@cherrystudio/app-icons/icons/check', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/eye', () => () => null);
jest.mock('../../../../../../../../packages/ui/src/components/selection-indicator', () => ({
  get SelectionIndicator() {
    return jest.requireMock('@cherrystudio/ui/components').SelectionIndicator;
  },
}));

jest.mock('@cherrystudio/ui/components', () => ({
  Badge: jest.requireActual('@cherrystudio/ui/components').Badge,

  Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
  CompactList: {
    Row: jest.requireActual(
      '../../../../../../../../packages/ui/src/components/catalog/compact-row',
    ).CompactRow,
  },
  SelectionIndicator: () => null,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@/frontend/components/Avatar', () => ({ ModelAvatar: () => null }));

const model: Model = {
  capabilities: [MODEL_CAPABILITY.IMAGE_RECOGNITION],
  id: createUniqueModelId('agent', 'agent/model(free)'),
  isDeprecated: false,
  isEnabled: true,
  isHidden: false,
  modelId: 'agent/model(free)',
  name: 'Display name',
  providerId: 'agent',
  supportsStreaming: true,
};

describe('ProviderModelRow variants', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('replaces the raw model id with decision-useful badges in management', () => {
    act(() => {
      renderer = create(
        <ProviderModelRow model={model} provider={undefined} variant="management" />,
      );
    });

    expect(renderer?.root.findAllByProps({ children: model.modelId })).toHaveLength(0);
    expect(
      renderer?.root.findByProps({ testID: 'provider-model-badge-free' }).findByType(Text).props
        .children,
    ).toBe('models.badge.free');
    expect(
      renderer?.root
        .findAllByProps({ testID: 'provider-model-badge-vision' })
        .filter((node) => node.type === View),
    ).toHaveLength(1);
    expect(
      renderer?.root.findByProps({
        accessibilityLabel:
          'Display name, models.capability.free, models.capability.imageRecognition',
      }),
    ).toBeDefined();
  });

  it.each([
    ['vendor/model(free)', 1, 'Display name, models.capability.free'],
    ['vendor/model', 0, 'Display name'],
  ])(
    'distinguishes CherryIN %s in synchronization even when display names match',
    (modelId, freeBadgeCount, accessibilityLabel) => {
      const pulledModel: Model = {
        ...model,
        id: createUniqueModelId('cherryin', modelId),
        modelId,
        providerId: 'cherryin',
      };
      act(() => {
        renderer = create(
          <ProviderModelRow
            model={pulledModel}
            provider={undefined}
            selection={{ isSelected: false, onToggle: jest.fn() }}
            variant="synchronization"
          />,
        );
      });

      expect(
        renderer?.root
          .findAllByProps({ testID: 'provider-model-badge-free' })
          .filter((node) => node.type === View),
      ).toHaveLength(freeBadgeCount);
      expect(renderer?.root.findAllByProps({ testID: 'provider-model-badge-vision' })).toHaveLength(
        0,
      );
      expect(
        renderer?.root.findByProps({ accessibilityRole: 'checkbox' }).props.accessibilityLabel,
      ).toBe(accessibilityLabel);
    },
  );

  it('keeps availability visible and accessible when browsing changes to selection', () => {
    const onPress = jest.fn();
    const onToggle = jest.fn();
    act(() => {
      renderer = create(
        <ProviderModelRow
          model={model}
          provider={undefined}
          variant="management"
          statusLabel="Unavailable"
          onPress={onPress}
        />,
      );
    });
    const expectStatus = (accessibilityRole: 'button' | 'checkbox') => {
      expect(
        renderer?.root.findAllByType(Text).some((node) => node.props.children === 'Unavailable'),
      ).toBe(true);
      expect(renderer?.root.findByProps({ accessibilityRole }).props.accessibilityLabel).toContain(
        'Unavailable',
      );
    };
    expectStatus('button');
    act(() => {
      renderer?.update(
        <ProviderModelRow
          model={model}
          provider={undefined}
          variant="management"
          statusLabel="Unavailable"
          onPress={onPress}
          selection={{ isSelected: false, onToggle }}
        />,
      );
    });
    expectStatus('checkbox');
    act(() => renderer?.root.findByProps({ accessibilityRole: 'checkbox' }).props.onPress());
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
  });
});
