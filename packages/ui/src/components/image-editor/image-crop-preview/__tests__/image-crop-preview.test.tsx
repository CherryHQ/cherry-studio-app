import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ImageCropPreview as ImageCropPreviewType } from '../image-crop-preview';

const mockUseImage = jest.fn((_uri: string, _onError?: unknown): string | null => 'skia-image');
const mockLoadImage = jest.fn();
const mockReleaseImage = jest.fn();

jest.mock('@shopify/react-native-skia', () => {
  const React = jest.requireActual('react');
  return {
    Canvas: ({ children, ...props }: { children?: unknown }) =>
      React.createElement('SkiaCanvas', props, children),
    Group: ({ children, ...props }: { children?: unknown }) =>
      React.createElement('SkiaGroup', props, children),
    Image: (props: object) => React.createElement('SkiaImageNode', props),
    useImage: (uri: string, onError?: unknown) => {
      React.useEffect(() => {
        mockLoadImage(uri);
        return () => mockReleaseImage(uri);
      }, [uri]);
      return mockUseImage(uri, onError);
    },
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
const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const angle = Math.PI / 180;
const rotated = [
  Math.cos(angle),
  -Math.sin(angle),
  0,
  Math.sin(angle),
  Math.cos(angle),
  0,
  0,
  0,
  1,
];
let renderer: ReactTestRenderer;

function updatePreview(
  matrix: number[],
  nextSource = source,
  onReadyChange?: (ready: boolean) => void,
) {
  act(() => {
    renderer.update(
      <ImageCropPreview
        matrix={matrix}
        onError={jest.fn()}
        onReadyChange={onReadyChange}
        scale={0.1}
        source={nextSource}
      />,
    );
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUseImage.mockReturnValue('skia-image');
});

afterEach(() => act(() => renderer?.unmount()));

test('uses expo-image without Skia useImage for identity transforms', () => {
  act(() => {
    renderer = create(
      <ImageCropPreview matrix={identity} onError={jest.fn()} scale={0.1} source={source} />,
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

test('hides the unrotated fallback before Skia loads a transform and keeps Skia ready across 0°/1° toggles', () => {
  const onReadyChange = jest.fn();
  act(() => {
    renderer = create(
      <ImageCropPreview
        matrix={identity}
        onError={jest.fn()}
        onReadyChange={onReadyChange}
        scale={0.1}
        source={source}
      />,
    );
  });
  expect(onReadyChange).toHaveBeenLastCalledWith(true);

  mockUseImage.mockReturnValue(null);
  updatePreview(rotated, source, onReadyChange);
  expect(mockLoadImage).toHaveBeenCalledTimes(1);
  expect(mockLoadImage).toHaveBeenCalledWith(source.uri);
  expect(renderer.root.findAllByType('ExpoImageNode' as never)).toHaveLength(0);
  expect(onReadyChange).toHaveBeenLastCalledWith(false);

  mockUseImage.mockReturnValue('skia-image');
  updatePreview(rotated, source, onReadyChange);
  const canvas = renderer.root.findByType('SkiaCanvas' as never);
  expect(renderer.root.findByType('SkiaImageNode' as never).props.image).toBe('skia-image');
  expect(renderer.root.findAllByType('ExpoImageNode' as never)).toHaveLength(0);
  expect(onReadyChange).toHaveBeenLastCalledWith(true);

  updatePreview(identity, source, onReadyChange);
  expect(renderer.root.findByType('SkiaCanvas' as never)).toBe(canvas);
  expect(renderer.root.findAllByType('SkiaGroup' as never)[1].props.matrix).toEqual(identity);
  expect(renderer.root.findAllByType('ExpoImageNode' as never)).toHaveLength(0);
  expect(mockLoadImage).toHaveBeenCalledTimes(1);
  expect(mockReleaseImage).not.toHaveBeenCalled();
});

test('releases Skia on a URI change and loads it only once the new URI is transformed', () => {
  act(() => {
    renderer = create(
      <ImageCropPreview matrix={rotated} onError={jest.fn()} scale={0.1} source={source} />,
    );
  });
  const nextSource = { ...source, uri: 'file:///camera/next.jpg' };
  mockUseImage.mockClear();
  updatePreview(identity, nextSource);
  expect(mockReleaseImage).toHaveBeenCalledTimes(1);
  expect(mockReleaseImage).toHaveBeenCalledWith(source.uri);
  expect(mockUseImage).not.toHaveBeenCalled();
  expect(renderer.root.findAllByType('SkiaCanvas' as never)).toHaveLength(0);
  expect(renderer.root.findByType('ExpoImageNode' as never).props.source).toEqual({
    uri: nextSource.uri,
  });

  mockUseImage.mockReturnValue(null);
  updatePreview(rotated, nextSource);
  expect(mockLoadImage.mock.calls).toEqual([[source.uri], [nextSource.uri]]);
  expect(renderer.root.findAllByType('ExpoImageNode' as never)).toHaveLength(0);

  const loadingCanvas = renderer.root.findByType('SkiaCanvas' as never);
  updatePreview(rotated, source);
  expect(renderer.root.findByType('SkiaCanvas' as never)).not.toBe(loadingCanvas);
  expect(mockReleaseImage.mock.calls).toEqual([[source.uri], [nextSource.uri]]);
  expect(mockLoadImage.mock.calls).toEqual([[source.uri], [nextSource.uri], [source.uri]]);
});
