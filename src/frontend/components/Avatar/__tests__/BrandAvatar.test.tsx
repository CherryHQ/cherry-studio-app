import { resolveProviderIcon } from '@cherrystudio/ui/icons';
import { PROVIDER_ICONS } from '@cherrystudio/ui/icons/providers';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ModelAvatar, ProviderAvatar, ProviderBrandAvatar } from '..';

const mockBrand = jest.fn(({ children }: { children?: React.ReactNode }) => children ?? null);
const mockIcon = jest.fn((_props: unknown) => null);
const mockPhoto = jest.fn((_props: unknown) => null);

jest.mock('@cherrystudio/ui/components', () => ({
  BrandAvatar: Object.assign((props: object) => mockBrand(props), {
    Icon: (props: object) => mockIcon(props),
    Photo: (props: object) => mockPhoto(props),
  }),
}));
jest.mock('@/frontend/hooks/useAvatar', () => ({
  useAvatar: () => 'profile-avatar-source',
}));

const mockUseProviderAvatar = jest.fn((_providerId?: string): string | undefined => undefined);

jest.mock('@/frontend/hooks/useProviderAvatar', () => ({
  useProviderAvatar: (providerId?: string) => mockUseProviderAvatar(providerId),
}));

jest.mock('@cherrystudio/ui/icons', () => {
  const actual = jest.requireActual('@cherrystudio/ui/icons');
  return { ...actual, resolveProviderIcon: jest.fn(actual.resolveProviderIcon) };
});

const mockResolveProviderIcon = jest.mocked(resolveProviderIcon);

describe('BrandAvatar', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseProviderAvatar.mockReset();
    mockResolveProviderIcon.mockImplementation(
      jest.requireActual('@cherrystudio/ui/icons').resolveProviderIcon,
    );
  });

  afterEach(() => {
    if (renderer) {
      act(() => renderer?.unmount());
      renderer = undefined;
    }
  });

  it('resolves a preset provider logo through the shared provider adapter', () => {
    mockResolveProviderIcon.mockReturnValue({
      dark: 'openai-dark',
      light: 'openai-light',
    } as never);

    render(
      <ProviderBrandAvatar
        presetProviderId="openai"
        providerId="custom-openai"
        providerName="Custom OpenAI"
        size={32}
        testID="provider-avatar"
      />,
    );

    expect(mockResolveProviderIcon).toHaveBeenCalledWith('openai');
    expect(mockBrand).toHaveBeenCalledWith(
      expect.objectContaining({
        label: 'Custom OpenAI',
        size: 32,
        testID: 'provider-avatar',
      }),
    );
    expect(mockIcon).toHaveBeenCalledWith(
      expect.objectContaining({
        recyclingKey: 'custom-openai',
        source: expect.objectContaining({
          light: 'openai-light',
          fit: expect.objectContaining({ rounded: 0.8125 }),
        }),
      }),
    );
  });

  it('keeps the generated-initial fallback when a provider has no built-in logo', () => {
    mockResolveProviderIcon.mockReturnValue(undefined);

    render(<ProviderBrandAvatar providerId="custom-provider" providerName="Custom Provider" />);

    expect(mockResolveProviderIcon).toHaveBeenCalledWith('custom-provider');
    expect(mockBrand).toHaveBeenCalledWith(expect.objectContaining({ label: 'Custom Provider' }));
    expect(mockIcon).not.toHaveBeenCalled();
  });

  it('shows the uploaded provider avatar for a model without its own icon', () => {
    mockUseProviderAvatar.mockReturnValue('file:///relay.png');

    render(
      <ModelAvatar
        model={{
          id: 'relay::my-model',
          modelId: 'my-model',
          name: 'My Model',
          providerId: 'relay',
        }}
      />,
    );

    expect(mockUseProviderAvatar).toHaveBeenCalledWith('relay');
    expect(mockPhoto).toHaveBeenCalledWith(expect.objectContaining({ uri: 'file:///relay.png' }));
  });

  it('disables the provider avatar lookup for a model with its own icon', () => {
    mockUseProviderAvatar.mockImplementation((id) => (id ? 'file:///relay.png' : undefined));

    render(
      <ModelAvatar
        model={{
          id: 'relay::deepseek-chat',
          modelId: 'deepseek-chat',
          name: 'DeepSeek',
          providerId: 'relay',
        }}
      />,
    );

    expect(mockUseProviderAvatar).toHaveBeenCalledWith(undefined);
    expect(mockPhoto).not.toHaveBeenCalled();
    expect(mockIcon).toHaveBeenCalled();
  });

  it('disables the provider avatar lookup in builtin-only mode and uses the preset icon', () => {
    mockResolveProviderIcon.mockReturnValue({ dark: 2, light: 1 });
    mockUseProviderAvatar.mockImplementation((id) => (id ? 'file:///relay.png' : undefined));
    const model = { modelId: 'my-model', name: 'My Model', providerId: 'relay' };
    const provider = { id: 'custom-relay', presetProviderId: 'openai' };

    render(<ModelAvatar model={model} provider={provider} />);
    expect(mockUseProviderAvatar).toHaveBeenLastCalledWith('custom-relay');
    expect(mockPhoto).toHaveBeenLastCalledWith(
      expect.objectContaining({ uri: 'file:///relay.png' }),
    );

    act(() => renderer!.update(<ModelAvatar builtinOnly model={model} provider={provider} />));
    expect(mockUseProviderAvatar).toHaveBeenLastCalledWith(undefined);
    expect(mockResolveProviderIcon).toHaveBeenLastCalledWith('openai');
    expect(mockIcon).toHaveBeenLastCalledWith(
      expect.objectContaining({ source: expect.objectContaining({ light: 1 }) }),
    );
  });

  it('prefers explicit logoKey verbatim over presetProviderId and providerId, while keeping uploaded avatar first', () => {
    render(
      <ProviderBrandAvatar
        logoKey="icon:doubao"
        presetProviderId="openai"
        providerId="custom-openai"
        providerName="Custom OpenAI"
      />,
    );
    expect(mockIcon).toHaveBeenCalledWith(
      expect.objectContaining({
        source: expect.objectContaining({ light: PROVIDER_ICONS.doubao.light }),
      }),
    );

    mockUseProviderAvatar.mockReturnValue('file:///uploaded.png');
    render(
      <ProviderAvatar
        logoKey="icon:doubao"
        presetProviderId="openai"
        providerId="custom-openai"
        providerName="Custom OpenAI"
      />,
    );
    expect(mockPhoto).toHaveBeenLastCalledWith(
      expect.objectContaining({ uri: 'file:///uploaded.png' }),
    );
  });

  it('uses a caller-supplied avatarUri in ProviderAvatar without querying local provider storage', () => {
    mockUseProviderAvatar.mockReturnValue('file:///local.png');

    render(
      <ProviderAvatar
        avatarUri="file:///remote-agent.webp"
        builtinOnly
        providerId="local-agent:claude"
        providerName="Claude Code"
      />,
    );

    expect(mockUseProviderAvatar).toHaveBeenCalledWith(undefined);
    expect(mockPhoto).toHaveBeenCalledWith(
      expect.objectContaining({ uri: 'file:///remote-agent.webp' }),
    );
  });

  it('uses iconModelId when provided and falls back to fallbackAvatarUri only when built-in icons miss', () => {
    render(
      <ModelAvatar
        builtinOnly
        fallbackAvatarUri="file:///remote-agent.webp"
        iconModelId="claude"
        model={{ modelId: 'sonnet', name: 'Sonnet', providerId: 'local-agent:claude' }}
      />,
    );

    expect(mockIcon).toHaveBeenCalled();
    expect(mockPhoto).not.toHaveBeenCalled();

    jest.clearAllMocks();
    render(
      <ModelAvatar
        builtinOnly
        fallbackAvatarUri="file:///remote-agent.webp"
        model={{ modelId: 'default', name: 'Default', providerId: 'local-agent:claude' }}
      />,
    );

    expect(mockIcon).not.toHaveBeenCalled();
    expect(mockPhoto).toHaveBeenCalledWith(
      expect.objectContaining({ uri: 'file:///remote-agent.webp' }),
    );

    jest.clearAllMocks();
    mockResolveProviderIcon.mockReturnValue({ dark: 2, light: 1 });
    render(
      <ModelAvatar
        builtinOnly
        fallbackAvatarUri="file:///remote-agent.webp"
        model={{ modelId: 'custom-unknown', name: 'Custom', providerId: 'openai' }}
      />,
    );

    expect(mockPhoto).not.toHaveBeenCalled();
    expect(mockIcon).toHaveBeenCalledWith(
      expect.objectContaining({ source: expect.objectContaining({ light: 1 }) }),
    );
  });

  function render(element: React.ReactElement) {
    act(() => {
      renderer = create(element);
    });
  }
});
