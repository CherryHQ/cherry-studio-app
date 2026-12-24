import { MODEL_CAPABILITY } from '@cherrystudio/provider-registry';
import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { createUniqueModelId, type Model } from '@/shared/data/types/model';

import { ProviderModelRow } from '../ProviderModelRow';

jest.mock('@cherrystudio/app-icons/icons/check', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/eye', () => () => null);
jest.mock('@test/cherry-ui/selection-indicator', () =>
  jest.requireActual('@test/cherry-ui').forward('SelectionIndicator'),
);

jest.mock('@cherrystudio/ui/components', () => ({
  Badge: jest.requireActual('@cherrystudio/ui/components').Badge,

  Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
  CompactList: {
    Row: jest.requireActual('@test/cherry-ui/compact-row').CompactRow,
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

  it('omits the raw model id by default (hidden mode)', () => {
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

  it('shows distinct model ids with middle truncation and hides case-only matches', () => {
    act(() => {
      renderer = create(
        <ProviderModelRow
          model={model}
          modelIdDisplay="distinct"
          provider={undefined}
          variant="management"
        />,
      );
    });

    const idNode = renderer?.root
      .findAllByType(Text)
      .find((node) => node.props.children === model.modelId);
    expect(idNode).toBeDefined();
    expect(idNode?.props.ellipsizeMode).toBe('middle');
    expect(idNode?.props.className).toContain('font-mono');
    expect(
      renderer?.root.findByProps({
        accessibilityLabel:
          'Display name, agent/model(free), models.capability.free, models.capability.imageRecognition',
      }),
    ).toBeDefined();

    const matchingModel: Model = { ...model, modelId: 'gpt-4o', name: 'GPT-4o' };
    act(() => {
      renderer?.update(
        <ProviderModelRow
          model={matchingModel}
          modelIdDisplay="distinct"
          provider={undefined}
          variant="management"
        />,
      );
    });
    expect(
      renderer?.root.findAllByType(Text).filter((node) => node.props.children === 'gpt-4o'),
    ).toHaveLength(0);
  });

  it('shows model id even when matching name in always mode', () => {
    const matchingModel: Model = { ...model, modelId: 'gpt-4o', name: 'gpt-4o' };
    act(() => {
      renderer = create(
        <ProviderModelRow
          model={matchingModel}
          modelIdDisplay="always"
          provider={undefined}
          variant="management"
        />,
      );
    });

    const matches = renderer?.root
      .findAllByType(Text)
      .filter((node) => node.props.children === 'gpt-4o');
    expect(matches).toHaveLength(2);
    expect(matches?.[0]?.props.ellipsizeMode).toBe('middle');
    expect(matches?.[1]?.props.ellipsizeMode).toBe('middle');
  });

  it('applies strikethrough only to the label and not to the model identifier', () => {
    act(() => {
      renderer = create(
        <ProviderModelRow
          model={model}
          modelIdDisplay="distinct"
          provider={undefined}
          selection={{ isSelected: false, onToggle: jest.fn() }}
          tone="struck"
          variant="synchronization"
        />,
      );
    });

    const labelNode = renderer?.root
      .findAllByType(Text)
      .find((node) => node.props.children === model.name);
    const idNode = renderer?.root
      .findAllByType(Text)
      .find((node) => node.props.children === model.modelId);
    expect(labelNode?.props.ellipsizeMode).toBe('middle');
    expect(labelNode?.props.className).toContain('line-through');
    expect(idNode?.props.ellipsizeMode).toBe('middle');
    expect(idNode?.props.className).not.toContain('line-through');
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

  it('keeps availability and model id visible and accessible when browsing changes to selection', () => {
    const onPress = jest.fn();
    const onToggle = jest.fn();
    act(() => {
      renderer = create(
        <ProviderModelRow
          model={model}
          modelIdDisplay="distinct"
          provider={undefined}
          variant="management"
          statusLabel="Unavailable"
          onPress={onPress}
        />,
      );
    });
    const expectStatusAndId = (accessibilityRole: 'button' | 'checkbox') => {
      const texts = renderer?.root.findAllByType(Text) ?? [];
      expect(texts.some((node) => node.props.children === 'Unavailable')).toBe(true);
      expect(texts.some((node) => node.props.children === model.modelId)).toBe(true);
      const label = renderer?.root.findByProps({ accessibilityRole }).props.accessibilityLabel;
      expect(label).toContain('Unavailable');
      expect(label).toContain(model.modelId);
    };
    expectStatusAndId('button');
    act(() => {
      renderer?.update(
        <ProviderModelRow
          model={model}
          modelIdDisplay="distinct"
          provider={undefined}
          variant="management"
          statusLabel="Unavailable"
          onPress={onPress}
          selection={{ isSelected: false, onToggle }}
        />,
      );
    });
    expectStatusAndId('checkbox');
    act(() => renderer?.root.findByProps({ accessibilityRole: 'checkbox' }).props.onPress());
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
  });
});
