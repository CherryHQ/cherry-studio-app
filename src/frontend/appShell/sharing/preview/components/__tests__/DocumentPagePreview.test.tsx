import type { Ref } from 'react';
import type { WebViewProps } from 'react-native-webview';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DocumentPagePreview } from '../DocumentPagePreview';

let mockPage: WebViewProps;
jest.mock('react-native-webview', () => ({
  WebView: function MockWebView(props: WebViewProps & { ref: Ref<unknown> }) {
    const { useImperativeHandle } = jest.requireActual<typeof import('react')>('react');
    useImperativeHandle(props.ref, () => ({ injectJavaScript: jest.fn() }), []);
    mockPage = props;
    return null;
  },
}));

test.each(['onContentProcessDidTerminate', 'onRenderProcessGone'] as const)(
  '%s reports a lost preview, ignoring the removed page when the user changes pages',
  (event) => {
    const onError = jest.fn();
    const onPages = jest.fn();
    const page = (top: number) => (
      <DocumentPagePreview
        key={top}
        html="<main>preview</main>"
        page={{ top, height: 480 }}
        width={360}
        height={640}
        bottomInset={0}
        layout="pages"
        isImage
        onPages={onPages}
        onError={onError}
      />
    );
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(page(0));
    });
    const removed = mockPage;
    act(() => renderer.update(page(480)));
    act(() => {
      removed[event]!({} as never);
      removed.onMessage!({ nativeEvent: { data: '{"error":true}' } } as never);
    });
    expect(onError).not.toHaveBeenCalled();
    act(() => mockPage[event]!({} as never));
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onPages).not.toHaveBeenCalled();
    act(() => renderer.unmount());
  },
);
