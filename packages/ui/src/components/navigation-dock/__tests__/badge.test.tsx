import { Image } from '@ui/components/image';
import type { IconSource } from '@ui/icons/types';
import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DockBadge } from '../badge';

let mockTheme: 'light' | 'dark' = 'light';

jest.mock('uniwind', () => ({
  useUniwind: () => ({ theme: mockTheme }),
}));

jest.mock('@ui/components/image', () => ({
  Image: 'MockImage',
}));

describe('DockBadge', () => {
  let renderer: ReactTestRenderer | undefined;
  const source: IconSource = { dark: 202, light: 101 };

  beforeEach(() => {
    mockTheme = 'light';
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('selects light and dark artwork sources by theme inside a continuous rounded frame', () => {
    act(() => {
      renderer = create(<DockBadge source={source} />);
    });

    const container = renderer!.root.findByType(View);
    expect(container.props.collapsable).toBe(false);
    expect(String(container.props.className)).toContain('rounded-xl');
    expect(String(container.props.className)).toContain('border-continuous');
    expect(renderer!.root.findByType(Image).props).toMatchObject({
      accessibilityIgnoresInvertColors: true,
      cachePolicy: 'memory-disk',
      contentFit: 'cover',
      source: 101,
    });

    mockTheme = 'dark';
    act(() => {
      renderer!.update(<DockBadge source={source} />);
    });

    expect(renderer!.root.findByType(Image).props.source).toBe(202);
  });
});
