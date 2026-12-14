import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ArtifactImagePages } from '../ArtifactImagePages';

jest.mock('@legendapp/list/react-native', () => ({ LegendList: 'LegendList' }));
jest.mock('uniwind', () => ({ withUniwind: (component: unknown) => component }));
jest.mock('react-native-webview', () => ({ WebView: 'WebView' }));
jest.mock('../../../../../../../packages/ui/src/components/image-viewport/zoomable-image', () => ({
  get ZoomableImage() {
    return jest.requireMock('@cherrystudio/ui/components').ZoomableImage;
  },
}));

jest.mock('@cherrystudio/ui/components', () => ({
  WebSurface: jest.requireActual('@cherrystudio/ui/components').WebSurface,
  ImagePages: jest.requireActual('@cherrystudio/ui/components').ImagePages,

  Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
  ZoomableImage: 'ZoomableImage',
}));

const images = [
  { uri: 'file:///first.png', width: 1200, height: 1800, label: 'Page 1' },
  { uri: 'file:///second.png', width: 1800, height: 1200, label: 'Page 2' },
];

it('locks page scrolling while the image is zoomed and releases it on reset', () => {
  let renderer: ReactTestRenderer;
  let page: ReactTestRenderer;
  const onZoomChange = jest.fn();
  act(() => {
    renderer = create(
      <ArtifactImagePages
        images={images}
        width={300}
        onError={jest.fn()}
        onZoomChange={onZoomChange}
      />,
    );
  });
  const list = renderer!.root.findByType('LegendList' as never);
  expect(list.props).toMatchObject({
    scrollEnabled: true,
    contentContainerClassName: 'items-center gap-4 py-4',
    recycleItems: false,
  });
  expect(list.props.keyExtractor(images[1])).toBe(images[1].uri);
  act(() => {
    page = create(list.props.renderItem({ item: images[1], index: 1 }));
  });
  const image = page!.root.findByType('ZoomableImage' as never);
  expect(image.props.uri).toBe(images[1].uri);
  act(() => image.props.onZoomChange(true));
  expect(list.props.scrollEnabled).toBe(false);
  act(() => image.props.onZoomChange(false));
  expect(list.props.scrollEnabled).toBe(true);
  expect(onZoomChange.mock.calls).toEqual([[true], [false]]);
  act(() => {
    page.unmount();
    renderer.unmount();
  });
});

it('keeps a single oversized image in a bounded browser viewport', () => {
  let renderer: ReactTestRenderer;
  const image = { ...images[0], height: 6000 };
  act(() => {
    renderer = create(<ArtifactImagePages images={[image]} width={300} onError={jest.fn()} />);
  });
  expect(renderer!.root.findByType('WebView' as never).props.source).toEqual({ uri: image.uri });
  act(() => renderer.unmount());
});
