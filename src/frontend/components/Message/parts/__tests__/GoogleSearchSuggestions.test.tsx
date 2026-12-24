import type { ComponentProps, ReactNode } from 'react';
import { WebView } from 'react-native-webview';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { openExternalUrl } from '@/frontend/utils/openExternalUrl';

import { GoogleSearchSuggestions } from '../GoogleSearchSuggestions';

let mockTheme: 'light' | 'dark';

jest.mock('uniwind', () => ({
  withUniwind: (component: unknown) => component,
  useUniwind: () => ({ theme: mockTheme }),
}));
jest.mock('react-native-webview', () => ({ WebView: () => null }));
jest.mock('@/frontend/utils/openExternalUrl', () => ({ openExternalUrl: jest.fn() }));
jest.mock('@cherrystudio/ui/components', () => ({
  WebSurface: jest.requireActual('@cherrystudio/ui/components').WebSurface,

  BackgroundPressExclusion: ({ children }: { children: ReactNode }) => children,
}));

type WebViewProps = ComponentProps<typeof WebView>;
type OpenWindowEvent = Parameters<NonNullable<WebViewProps['onOpenWindow']>>[0];

const html = '<div class="carousel">Search suggestions</div>';
let renderer: ReactTestRenderer;

function render(theme: 'light' | 'dark'): WebViewProps {
  mockTheme = theme;
  act(() => {
    renderer = create(<GoogleSearchSuggestions html={html} />);
  });
  return renderer.root.findByType(WebView).props;
}

afterEach(() => {
  act(() => renderer.unmount());
  jest.clearAllMocks();
});

test('fits the search bar in a compact, isolated web view', () => {
  const props = render('light');
  expect(props).toMatchObject({
    containerStyle: { flex: 0, height: 58, backgroundColor: 'transparent' },
    style: { height: 58, backgroundColor: 'transparent' },
    javaScriptEnabled: false,
    javaScriptCanOpenWindowsAutomatically: false,
    allowFileAccess: false,
    allowFileAccessFromFileURLs: false,
    allowUniversalAccessFromFileURLs: false,
    sharedCookiesEnabled: false,
    thirdPartyCookiesEnabled: false,
    incognito: true,
    originWhitelist: ['*'],
    textZoom: 100,
    scrollEnabled: false,
    bounces: false,
    overScrollMode: 'never',
    showsVerticalScrollIndicator: false,
    showsHorizontalScrollIndicator: false,
  });
  const document = props.source && 'html' in props.source ? props.source.html : '';
  expect(document).toContain(
    `http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: https://www.gstatic.com; base-uri 'none'; form-action 'none'"`,
  );
  expect(document).toContain(`<body>${html}</body>`);
});

test.each(['onContentProcessDidTerminate', 'onRenderProcessGone'] as const)(
  '%s removes just this suggestion and ignores stale events after replacement',
  (event) => {
    const failed = render('light')[event]!;
    act(() => failed({} as never));
    expect(renderer.root.findAllByType(WebView)).toHaveLength(0);
    act(() => renderer.update(<GoogleSearchSuggestions html="<div>new</div>" />));
    const next = renderer.root.findByType(WebView);
    act(() => failed({} as never));
    expect(renderer.root.findByType(WebView)).toBe(next);
    act(() => renderer.update(<GoogleSearchSuggestions html={html} />));
    expect(renderer.root.findByType(WebView)).toBeTruthy();
    expect(openExternalUrl).not.toHaveBeenCalled();
  },
);

test.each(['light', 'dark'] as const)('uses the app’s %s color scheme', (theme) => {
  expect(render(theme).source).toMatchObject({
    html: expect.stringContaining(`<meta name="color-scheme" content="${theme}">`),
  });
});

test('opens HTTP(S) links externally and only allows about:blank to load in the view', () => {
  const { onOpenWindow, onShouldStartLoadWithRequest } = render('light');
  const shouldLoad = (url: string) =>
    onShouldStartLoadWithRequest!({
      url,
      canGoBack: false,
      canGoForward: false,
      isTopFrame: true,
      loading: false,
      lockIdentifier: 0,
      navigationType: 'click',
      title: '',
    });
  const openWindow = (targetUrl: string) =>
    onOpenWindow!({ nativeEvent: { targetUrl } } as OpenWindowEvent);
  expect(shouldLoad('about:blank')).toBe(true);
  for (const url of [
    'about:srcdoc',
    'file:///local',
    'javascript:void(0)',
    'mailto:search@example.com',
  ]) {
    expect(shouldLoad(url)).toBe(false);
    openWindow(url);
  }
  expect(openExternalUrl).not.toHaveBeenCalled();

  expect(shouldLoad('https://www.google.com/search?q=cherry')).toBe(false);
  openWindow('http://www.google.com/search?q=cherry');
  expect(jest.mocked(openExternalUrl).mock.calls).toEqual([
    ['https://www.google.com/search?q=cherry'],
    ['http://www.google.com/search?q=cherry'],
  ]);
});
