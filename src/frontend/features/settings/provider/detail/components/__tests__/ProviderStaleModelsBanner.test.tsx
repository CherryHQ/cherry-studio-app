import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { createUniqueModelId, type Model, type UniqueModelId } from '@/shared/data/types/model';

import { ProviderStaleModelsBanner } from '../ProviderStaleModelsBanner';

let mockProtectedIds: ReadonlySet<UniqueModelId> = new Set();

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return {
    Button: ({ children, ...props }: { children?: ReactNode }) =>
      createElement('Button', props, children),
    CompactList: {
      Warning: ({
        action,
        ...props
      }: {
        action?: ReactNode;
        description?: string;
        message: string;
        testID?: string;
      }) => createElement('CompactListWarning', props, action),
    },
  };
});

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: { count?: number }) =>
      params?.count !== undefined ? `${key}:${params.count}` : key,
  }),
}));

jest.mock('../../../models/hooks/useProtectedProviderModelIds', () => ({
  useProtectedProviderModelIds: () => mockProtectedIds,
}));

function makeModel(modelId: string): Model {
  return {
    capabilities: [],
    id: createUniqueModelId('openai', modelId),
    isDeprecated: false,
    isEnabled: true,
    isHidden: false,
    modelId,
    name: modelId,
    providerId: 'openai',
    supportsStreaming: true,
  };
}

describe('ProviderStaleModelsBanner', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockProtectedIds = new Set();
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('returns null when there are no stale models', () => {
    act(() => {
      renderer = create(
        <ProviderStaleModelsBanner
          isCleaning={false}
          onCleanup={jest.fn(async () => true)}
          staleModels={[]}
        />,
      );
    });

    expect(renderer?.toJSON()).toBeNull();
  });

  it('cleans up removable stale models directly on press without listing rows', () => {
    const protectedModel = makeModel('gpt-default');
    const removableA = makeModel('gpt-old-a');
    const removableB = makeModel('gpt-old-b');
    const onCleanup = jest.fn(async () => true);
    mockProtectedIds = new Set([protectedModel.id]);

    act(() => {
      renderer = create(
        <ProviderStaleModelsBanner
          isCleaning={false}
          onCleanup={onCleanup}
          staleModels={[protectedModel, removableA, removableB]}
        />,
      );
    });

    const warning = renderer!.root.findByType('CompactListWarning' as never);
    expect(warning.props.testID).toBe('provider-stale-models-banner');
    expect(warning.props.message).toBe('settings.provider.detail.staleModelsFound:3');
    expect(warning.props.description).toBeUndefined();

    const button = renderer!.root.findByType('Button' as never);
    expect(button.props.testID).toBe('provider-stale-models-cleanup');
    expect(button.props.accessibilityLabel).toBe('settings.provider.detail.cleanupStaleButton:2');
    expect(button.props.children).toBe('settings.provider.detail.cleanupAction');
    expect(button.props.disabled).toBe(false);
    expect(button.props.loading).toBe(false);

    act(() => button.props.onPress());
    expect(onCleanup).toHaveBeenCalledTimes(1);
    expect(onCleanup).toHaveBeenCalledWith([removableA.id, removableB.id]);
  });

  it('omits the cleanup button and explains protection when all stale models are protected', () => {
    const protectedModel = makeModel('gpt-default');
    mockProtectedIds = new Set([protectedModel.id]);

    act(() => {
      renderer = create(
        <ProviderStaleModelsBanner
          isCleaning={false}
          onCleanup={jest.fn(async () => true)}
          staleModels={[protectedModel]}
        />,
      );
    });

    const warning = renderer!.root.findByType('CompactListWarning' as never);
    expect(warning.props.message).toBe('settings.provider.detail.staleModelsFound:1');
    expect(warning.props.description).toBe('settings.provider.detail.allStaleProtected');
    expect(renderer!.root.findAllByType('Button' as never)).toHaveLength(0);
  });

  it('marks the cleanup button disabled and loading while cleaning', () => {
    const removable = makeModel('gpt-old');

    act(() => {
      renderer = create(
        <ProviderStaleModelsBanner
          isCleaning
          onCleanup={jest.fn(async () => true)}
          staleModels={[removable]}
        />,
      );
    });

    const button = renderer!.root.findByType('Button' as never);
    expect(button.props.disabled).toBe(true);
    expect(button.props.loading).toBe(true);
  });
});
