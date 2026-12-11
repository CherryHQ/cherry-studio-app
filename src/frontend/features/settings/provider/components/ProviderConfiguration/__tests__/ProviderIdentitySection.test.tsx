import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ProviderConfigurationValue } from '@/frontend/types/providerConfiguration';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';

import { ProviderIdentitySection } from '../components/ProviderIdentitySection';

let mockCanEditProvider = true;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@cherrystudio/app-icons/icons/camera', () => {
  const { createElement } = jest.requireActual('react');
  return function CameraIcon(props: object) {
    return createElement('CameraIcon', props);
  };
});

jest.mock('@/frontend/components/Avatar', () => {
  const { createElement } = jest.requireActual('react');
  return {
    AvatarImagePicker: ({ children, ...props }: { children?: ReactNode }) =>
      createElement('AvatarImagePicker', props, children),
    BrandAvatar: ({ children, ...props }: { children?: ReactNode }) =>
      createElement('BrandAvatar', props, children),
    BrandAvatarPhoto: (props: object) => createElement('BrandAvatarPhoto', props),
    ProviderBrandAvatar: (props: object) => createElement('ProviderBrandAvatar', props),
  };
});

jest.mock('@/frontend/components/Policy', () => ({
  withPolicy:
    <TProps extends object>(
      Component: React.ComponentType<TProps>,
      selector: (policy: { canEdit: (field: string) => boolean }) => Partial<TProps>,
    ) =>
    (props: TProps) => (
      <Component {...selector({ canEdit: () => mockCanEditProvider })} {...props} />
    ),
}));

jest.mock('../../ProviderValueSheet', () => {
  const { createElement } = jest.requireActual('react');
  return {
    ProviderValueSheet: (props: object) => createElement('ProviderValueSheet', props),
  };
});

jest.mock('../components/ProviderBuiltInIconSheet', () => {
  const { createElement } = jest.requireActual('react');
  return {
    ProviderBuiltInIconSheet: (props: object) => createElement('ProviderBuiltInIconSheet', props),
  };
});

function createConfigurationValue(
  overrides: Partial<ProviderConfigurationValue> = {},
): ProviderConfigurationValue {
  return {
    actions: {
      addApiKey: jest.fn().mockResolvedValue(true),
      removeApiKey: jest.fn().mockResolvedValue(true),
      rename: jest.fn().mockResolvedValue(true),
      reorderApiKeys: jest.fn().mockResolvedValue(true),
      setAvatar: jest.fn().mockResolvedValue(true),
      setBaseUrl: jest.fn().mockResolvedValue(true),
      setDefaultEndpoint: jest.fn().mockResolvedValue(true),
      setEndpointUrl: jest.fn().mockResolvedValue(true),
      setLogoKey: jest.fn().mockResolvedValue(true),
      updateApiKey: jest.fn().mockResolvedValue(true),
    },
    address: { kind: 'none' },
    apiKeys: [],
    avatarUri: null,
    isBusy: false,
    logoKey: null,
    name: 'OpenAI',
    presetProviderId: 'openai',
    providerId: 'openai',
    ...overrides,
  };
}

describe('ProviderIdentitySection', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockCanEditProvider = true;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('renders built-in presets read-only without camera badge or rename pressable', () => {
    const value = createConfigurationValue({
      name: 'OpenAI',
      presetProviderId: 'openai',
      providerId: 'openai',
    });

    act(() => {
      renderer = create(<ProviderIdentitySection value={value} />);
    });

    expect(renderer!.root.findAllByProps({ testID: 'provider-rename' })).toHaveLength(0);
    expect(renderer!.root.findAllByType('AvatarImagePicker' as never)).toHaveLength(0);
    expect(renderer!.root.findAllByType('CameraIcon' as never)).toHaveLength(0);
    expect(renderer!.root.findAllByType('ProviderValueSheet' as never)).toHaveLength(0);
    expect(renderer!.root.findAllByType('ProviderBrandAvatar' as never)).toHaveLength(1);
  });

  it('renders CherryAI Cloud provider read-only even without presetProviderId', () => {
    const value = createConfigurationValue({
      name: 'CherryAI',
      presetProviderId: undefined,
      providerId: CLOUD_PROVIDER_ID,
    });

    act(() => {
      renderer = create(<ProviderIdentitySection value={value} />);
    });

    expect(renderer!.root.findAllByProps({ testID: 'provider-rename' })).toHaveLength(0);
    expect(renderer!.root.findAllByType('AvatarImagePicker' as never)).toHaveLength(0);
    expect(renderer!.root.findAllByType('CameraIcon' as never)).toHaveLength(0);
  });

  it('keeps custom providers editable with avatar picker and rename sheet', () => {
    const value = createConfigurationValue({
      name: 'My Relay',
      presetProviderId: undefined,
      providerId: 'custom-relay-1',
    });

    act(() => {
      renderer = create(<ProviderIdentitySection value={value} />);
    });

    const renameButton = renderer!.root.findByProps({ testID: 'provider-rename' });
    expect(renderer!.root.findAllByType('AvatarImagePicker' as never)).toHaveLength(1);
    expect(renderer!.root.findAllByType('CameraIcon' as never)).toHaveLength(1);

    act(() => {
      renameButton.props.onPress();
    });

    const sheet = renderer!.root.findByType('ProviderValueSheet' as never);
    expect(sheet.props.open).toBe(true);
    expect(sheet.props.value).toBe('My Relay');
  });

  it('renders custom providers read-only when policy disables editing', () => {
    mockCanEditProvider = false;
    const value = createConfigurationValue({
      name: 'Managed Custom',
      presetProviderId: undefined,
      providerId: 'custom-managed-1',
    });

    act(() => {
      renderer = create(<ProviderIdentitySection value={value} />);
    });

    expect(renderer!.root.findAllByProps({ testID: 'provider-rename' })).toHaveLength(0);
    expect(renderer!.root.findAllByType('AvatarImagePicker' as never)).toHaveLength(0);
    expect(renderer!.root.findAllByType('CameraIcon' as never)).toHaveLength(0);
  });
});
