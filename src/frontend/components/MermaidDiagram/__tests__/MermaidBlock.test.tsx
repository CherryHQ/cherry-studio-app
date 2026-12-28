import { useLayoutEffect } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MermaidBlock } from '../components/MermaidBlock';
import { mermaidRenderer } from '../utils/mermaidRenderer';
import { readMermaidViewerHandoff } from '../utils/mermaidViewerHandoff';

const mockPush = jest.fn();

jest.mock('expo-router', () => ({ router: { push: (href: unknown) => mockPush(href) } }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'handoff-token' }));
jest.mock('uniwind', () => ({
  useUniwind: () => ({ theme: 'light' }),
  withUniwind: (component: unknown) => component,
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@cherrystudio/app-icons/icons/copy', () => () => null);
jest.mock('@test/cherry-ui/spinner', () =>
  jest.requireActual('@test/cherry-ui').forward('Spinner'),
);

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    WebSurface: jest.requireActual('@cherrystudio/ui/components').WebSurface,

    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

    Button: (props: object) => createElement('Button', props),
    Spinner: (props: object) => createElement('Spinner', props),
    useToast: () => ({ toast: { show: jest.fn() } }),
  };
});

const fallback = <Text testID="code-block">source</Text>;

function settle(source: string, result: 'rendered' | 'failed') {
  const page = { send: jest.fn(), reset: jest.fn() };
  mermaidRenderer.attach(page);
  mermaidRenderer.receive(page, { type: 'ready' });
  void mermaidRenderer.render(source, false);
  const [{ id }] = page.send.mock.calls.at(-1)!;
  mermaidRenderer.receive(
    page,
    result === 'rendered'
      ? { type: 'rendered', id, svg: '<svg/>', width: 100, height: 50 }
      : { type: 'failed', id },
  );
  mermaidRenderer.detach(page);
}

function mount(source: string): ReactTestRenderer {
  let renderer: ReactTestRenderer | undefined;
  act(() => {
    renderer = create(<MermaidBlock fallback={fallback} source={source} />);
  });
  return renderer!;
}

describe('MermaidBlock', () => {
  // The shared renderer keeps its page for a minute after the last diagram.
  beforeAll(() => jest.useFakeTimers());
  afterAll(() => jest.useRealTimers());

  test.each(['rendered', 'failed'] as const)(
    'shows the %s result when a shared diagram settles before subscription',
    (outcome) => {
      const source = 'graph LR; Late --> ' + outcome;
      function CompleteDuringLayout() {
        useLayoutEffect(() => settle(source, outcome), []);
        return null;
      }

      let view!: ReactTestRenderer;
      act(() => {
        view = create(
          <>
            <MermaidBlock fallback={fallback} source={source} />
            <CompleteDuringLayout />
          </>,
        );
      });
      expect(view.root.findAllByType('Spinner')).toHaveLength(0);
      if (outcome === 'rendered') expect(view.root.findByType('WebView')).toBeTruthy();
      else expect(view.root.findByProps({ testID: 'code-block' })).toBeTruthy();
      act(() => view.unmount());
    },
  );

  test('mounts a known failure as its code block without a loading frame', () => {
    settle('flowchart LR\nA -->', 'failed');
    const renderer = mount('flowchart LR\nA -->');

    expect(renderer.root.findByProps({ testID: 'code-block' })).toBeTruthy();
    expect(renderer.root.findAllByType('Spinner')).toHaveLength(0);
    act(() => renderer.unmount());
  });

  test.each(['rendered', 'unavailable'])(
    'keeps an open %s diagram stable when its cache entry is evicted',
    (outcome) => {
      const source = 'graph TD; Keep --> ' + outcome;
      const view = mount(source);
      act(() => {
        if (outcome === 'rendered') settle(source, 'rendered');
        else mermaidRenderer.unavailable();
      });
      act(() => {
        for (let i = 0; i < 48; i++) settle(outcome + i, 'rendered');
      });
      expect(mermaidRenderer.peek(source, false)).toBeUndefined();
      expect(view.root.findAllByType('Spinner')).toHaveLength(0);
      if (outcome === 'rendered') {
        const original = view.root.findByType('WebView');
        const next = mount(source);
        act(() => mermaidRenderer.unavailable());
        expect(next.root.findByProps({ testID: 'code-block' })).toBeTruthy();
        expect(view.root.findByType('WebView')).toBe(original);
        act(() => next.unmount());
      } else {
        expect(view.root.findByProps({ testID: 'code-block' })).toBeTruthy();
      }
      act(() => view.unmount());
    },
  );

  test('falls back once on startup failure and shares the next display attempt', async () => {
    const source = 'graph LR; Waiting --> Displayed';
    const first = mount(source);
    await act(async () => mermaidRenderer.unavailable());
    expect(first.root.findByProps({ testID: 'code-block' })).toBeTruthy();
    act(() => first.update(<MermaidBlock fallback={fallback} source={source} />));
    act(() => {
      jest.advanceTimersByTime(60_000);
    });
    expect(mermaidRenderer.isActive()).toBe(false);

    const next = mount(source);
    const concurrent = mount(source);
    expect(first.root.findByProps({ testID: 'code-block' })).toBeTruthy();
    const loading = [next, concurrent].map((view) => view.root.findAllByType('Spinner').length);
    const page = { send: jest.fn(), reset: jest.fn() };
    act(() => {
      mermaidRenderer.attach(page);
      mermaidRenderer.receive(page, { type: 'ready' });
    });
    expect(page.send).toHaveBeenCalledTimes(1);
    const [{ id }] = page.send.mock.calls[0];
    act(() => {
      mermaidRenderer.receive(page, {
        type: 'rendered',
        id,
        svg: '<svg/>',
        width: 100,
        height: 50,
      });
    });
    for (const view of [first, next, concurrent]) {
      expect(view.root.findByType('WebView').props.source.html).toContain('<svg/>');
      act(() => view.unmount());
    }
    mermaidRenderer.detach(page);
    expect(loading).toEqual([1, 1]);
  });

  test('mounts a known diagram directly in its fixed frame', () => {
    settle('flowchart LR\nA --> B', 'rendered');
    const renderer = mount('flowchart LR\nA --> B');

    expect(renderer.root.findAllByType('Spinner')).toHaveLength(0);
    expect(renderer.root.findByType('WebView').props.source.html).toContain('<svg/>');
    act(() => renderer.unmount());
  });

  test('switches from the loading frame to the result when rendering settles', () => {
    const renderer = mount('flowchart LR\nC --> D');
    expect(renderer.root.findAllByType('Spinner')).toHaveLength(1);

    act(() => settle('flowchart LR\nC --> D', 'failed'));

    expect(renderer.root.findByProps({ testID: 'code-block' })).toBeTruthy();
    act(() => renderer.unmount());
  });

  test('rebuilds one lost display, then falls back locally without poisoning the SVG cache', () => {
    const source = 'flowchart LR\nLost --> Page';
    const other = 'flowchart LR\nNew --> Page';
    settle(source, 'rendered');
    settle(other, 'rendered');
    const renderer = mount(source);
    const first = renderer.root.findByType('WebView');
    const terminate = first.props.onContentProcessDidTerminate;
    act(() => {
      terminate();
      terminate();
    });
    const second = renderer.root.findByType('WebView');
    expect(second).not.toBe(first);
    expect(second.props.javaScriptEnabled).toBe(false);
    act(() => terminate());
    expect(renderer.root.findByType('WebView')).toBe(second);
    const gone = second.props.onRenderProcessGone;
    act(() => gone());
    expect(renderer.root.findByProps({ testID: 'code-block' })).toBeTruthy();
    expect(mermaidRenderer.peek(source, false)?.status).toBe('rendered');

    act(() => renderer.update(<MermaidBlock fallback={fallback} source={other} />));
    const fresh = renderer.root.findByType('WebView');
    act(() => gone());
    expect(renderer.root.findByType('WebView')).toBe(fresh);
    act(() => fresh.props.onRenderProcessGone());
    expect(renderer.root.findByType('WebView')).not.toBe(fresh);
    act(() => renderer.unmount());
  });

  test('opens the viewer through a handoff instead of putting source in the route', () => {
    settle('flowchart LR\nE --> F', 'rendered');
    const renderer = mount('flowchart LR\nE --> F');

    act(() => renderer.root.findByProps({ accessibilityRole: 'button' }).props.onPress());

    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/mermaid-diagram',
      params: { handoff: 'handoff-token' },
    });
    expect(readMermaidViewerHandoff('handoff-token')).toBe('flowchart LR\nE --> F');
    expect(readMermaidViewerHandoff('other')).toBeUndefined();
    act(() => renderer.unmount());
  });
});
