import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ImageCropPreview as ImageCropPreviewType } from '../image-crop-preview';

const mockUseImage = jest.fn((_uri: unknown, _onError?: unknown) => 'skia-image');

jest.mock('@shopify/react-native-skia', () => {
  const React = jest.requireActual('react');
  return {
    Canvas: ({ children, ...props }: { children?: unknown }) =>
      React.createElement('SkiaCanvas', props, children),
    Group: ({ children, ...props }: { children?: unknown }) =>
      React.createElement('SkiaGroup', props, children),
    Image: (props: object) => React.createElement('SkiaImageNode', props),
    useImage: (uri: unknown, onError?: unknown) => mockUseImage(uri, onError),
  };
});

jest.mock('../../../image', () => {
  const React = jest.requireActual('react');
  return {
    Image: (props: object) => React.createElement('ExpoImageNode', props),
  };
});

const { ImageCropPreview } = jest.requireActual<{ ImageCropPreview: typeof ImageCropPreviewType }>(
  '../image-crop-preview.tsx',
);

const source = { uri: 'file:///camera/raw.jpg', width: 4000, height: 3000 };
let renderer: ReactTestRenderer;

beforeEach(() => {
  jest.clearAllMocks();
});

afterEach(() => act(() => renderer?.unmount()));

test('uses expo-image without Skia useImage for identity transforms', () => {
  act(() => {
    renderer = create(
      <ImageCropPreview
        matrix={[1, 0, 0, 0, 1, 0, 0, 0, 1]}
        onError={jest.fn()}
        scale={0.1}
        source={source}
      />,
    );
  });
  expect(mockUseImage).not.toHaveBeenCalled();
  expect(renderer.root.findAllByType('ExpoImageNode' as never)).toHaveLength(1);
  expect(renderer.root.findAllByType('SkiaCanvas' as never)).toHaveLength(0);
});

test('uses Skia Canvas and useImage when a non-identity matrix is applied', () => {
  const onError = jest.fn();
  act(() => {
    renderer = create(
      <ImageCropPreview
        matrix={[0, -1, 3000, 1, 0, 0, 0, 0, 1]}
        onError={onError}
        scale={0.1}
        source={source}
      />,
    );
  });
  expect(mockUseImage).toHaveBeenCalledWith(source.uri, onError);
  expect(renderer.root.findAllByType('SkiaCanvas' as never)).toHaveLength(1);
  expect(renderer.root.findAllByType('ExpoImageNode' as never)).toHaveLength(0);
});
