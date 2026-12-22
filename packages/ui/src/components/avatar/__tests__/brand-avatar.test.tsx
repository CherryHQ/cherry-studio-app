import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { fitProviderIcon } from '../../../icons/provider-icon-fit';
import { resolveProviderIcon } from '../../../icons/registry';
import { BrandAvatar } from '../brand-avatar';
import { Avatar } from '../components/avatar';
jest.mock('../../image', () => ({ Image: () => null }));
jest.mock('uniwind', () => ({
  useUniwind: () => ({ theme: 'light' }),
  useResolveClassNames: () => ({ borderRadius: 6.4 }),
}));

describe('BrandAvatar', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    if (renderer) {
      act(() => renderer?.unmount());
      renderer = undefined;
      jest.clearAllMocks();
    }
  });

  it('falls back to the generated initial when given no content', () => {
    render(<BrandAvatar label="codex" />);

    expect(renderer!.root.findByType(Avatar).props).toEqual(
      expect.objectContaining({
        accessibilityLabel: 'codex',
        radius: 6.4,
        shape: 'rounded',
        size: 26,
      }),
    );
    expect(renderer!.root.findByType(Avatar.Fallback).props).toEqual(
      expect.objectContaining({
        children: 'c',
        style: { backgroundColor: '#46429b' },
        textProps: { className: 'text-constant-white', style: { fontSize: 14 } },
      }),
    );
  });

  it('leaves the frame unpainted when content is supplied', () => {
    render(
      <BrandAvatar label="codex">
        <Text>{'…'}</Text>
      </BrandAvatar>,
    );

    expect(renderer!.root.findByType(Avatar).props).toEqual(
      expect.objectContaining({ accessibilityLabel: 'codex', shape: 'rounded', size: 26 }),
    );
    expect(renderer!.root.findAllByType(Avatar.Fallback)).toHaveLength(0);
    expect(renderer?.root.findByType(Text).props.children).toBe('…');
  });

  it('lets the shared frame clip a logo that already has a brand background', () => {
    const source = resolveProviderIcon('anthropic')!;
    render(
      <BrandAvatar label="Anthropic" size={32}>
        <BrandAvatar.Icon source={fitProviderIcon(source)} />
      </BrandAvatar>,
    );

    expect(renderer!.root.findByType(Avatar).props).toEqual(
      expect.objectContaining({ radius: 6.4, size: 32 }),
    );
    expect(renderer!.root.findByType(Avatar.Image).props).toEqual(
      expect.objectContaining({
        contentFit: 'contain',
        scale: 1,
        source: source.light,
      }),
    );
  });

  it('uses the untrimmed default scale for logos without their own tile', () => {
    render(
      <BrandAvatar label="OpenAI">
        <BrandAvatar.Icon source={{ dark: 2, light: 1 }} />
      </BrandAvatar>,
    );

    expect(renderer!.root.findByType(Avatar.Image).props).toEqual(
      expect.objectContaining({
        scale: 1,
      }),
    );
  });

  it('crops a user photo to fill the whole frame', () => {
    render(
      <BrandAvatar label="Custom" size={32}>
        <BrandAvatar.Photo uri="file:///avatar.png" />
      </BrandAvatar>,
    );

    expect(renderer!.root.findByType(Avatar.Image).props).toEqual(
      expect.objectContaining({
        contentFit: 'cover',
        source: { uri: 'file:///avatar.png' },
      }),
    );
  });

  it('respects the circular frame when resolving an inset', () => {
    const source = fitProviderIcon(resolveProviderIcon('openai')!);
    render(
      <BrandAvatar label="OpenAI" shape="circle">
        <BrandAvatar.Icon source={source} />
      </BrandAvatar>,
    );
    expect(renderer!.root.findByType(Avatar.Image).props.scale).toBe(source.fit?.circle);
  });

  function render(element: React.ReactElement) {
    act(() => {
      renderer = create(element);
    });
  }
});
