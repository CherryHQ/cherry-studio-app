import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SurfaceStatusBar } from '../surface-status-bar';

let mockTheme: 'light' | 'dark' = 'light';

jest.mock('expo-status-bar', () => {
  const { createElement } = jest.requireActual('react');
  return {
    StatusBar: (props: object) => createElement('StatusBar', props),
  };
});

jest.mock('uniwind', () => ({
  useUniwind: () => ({ theme: mockTheme }),
}));

describe('SurfaceStatusBar', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('sets dark icons on light surfaces and light icons on dark surfaces', () => {
    mockTheme = 'light';
    act(() => {
      renderer = create(<SurfaceStatusBar />);
    });
    expect(renderer!.root.findByType('StatusBar' as never).props.style).toBe('dark');

    mockTheme = 'dark';
    act(() => {
      renderer!.update(<SurfaceStatusBar />);
    });
    expect(renderer!.root.findByType('StatusBar' as never).props.style).toBe('light');
  });

  it('defaults hidden to false and forwards hidden={true} to StatusBar', () => {
    mockTheme = 'light';
    act(() => {
      renderer = create(<SurfaceStatusBar />);
    });
    expect(renderer!.root.findByType('StatusBar' as never).props.hidden).toBe(false);

    act(() => {
      renderer!.update(<SurfaceStatusBar hidden />);
    });
    expect(renderer!.root.findByType('StatusBar' as never).props.hidden).toBe(true);
  });
});
