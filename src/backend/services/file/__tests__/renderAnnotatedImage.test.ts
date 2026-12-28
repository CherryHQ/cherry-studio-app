import { MOSAIC_FALLBACK_FILL } from '@cherrystudio/ui/image-annotations';
import { FilterMode, ImageFormat, PaintStyle, Skia } from '@shopify/react-native-skia';

import { renderEditedImage } from '../imageEditing/renderEditedImage';

const mockWrite = jest.fn();
const mockDelete = jest.fn();
const mockStroke = jest.fn();

const createMockPaint = () => ({
  dispose: jest.fn(),
  setAntiAlias: jest.fn(),
  setColor: jest.fn(),
  setAlphaf: jest.fn(),
  setStyle: jest.fn(),
  setStrokeCap: jest.fn(),
  setStrokeJoin: jest.fn(),
  setStrokeWidth: jest.fn(),
});

const createMockPath = () => ({ dispose: jest.fn(), isEmpty: () => false });

const createMockParagraph = () => ({
  dispose: jest.fn(),
  layout: jest.fn(),
  paint: jest.fn(),
  getLongestLine: jest.fn(() => 90),
  getHeight: jest.fn(() => 24),
});

const createdPaints: ReturnType<typeof createMockPaint>[] = [];
const createdPaths: ReturnType<typeof createMockPath>[] = [];
const createdParagraphs: ReturnType<typeof createMockParagraph>[] = [];
const createdSurfaces: {
  width: number;
  height: number;
  dispose: jest.Mock;
  flush: jest.Mock;
  getCanvas: () => typeof mockCanvas;
  makeImageSnapshot: () => {
    width: () => number;
    height: () => number;
    dispose: jest.Mock;
    encodeToBytes: jest.Mock;
  };
  snapshots: { dispose: jest.Mock; encodeToBytes: jest.Mock }[];
}[] = [];

const mockCanvas = {
  save: jest.fn(),
  restore: jest.fn(),
  translate: jest.fn(),
  concat: jest.fn(),
  clipRect: jest.fn(),
  clipPath: jest.fn(),
  drawImageRectOptions: jest.fn(),
  drawPath: jest.fn(),
  drawLine: jest.fn(),
  drawRect: jest.fn(),
  drawRRect: jest.fn(),
  drawCircle: jest.fn(),
};

const sourceData = { dispose: jest.fn() };
const sourceImage = { width: () => 800, height: () => 600, dispose: jest.fn() };

jest.mock('@shopify/react-native-skia', () => ({
  ClipOp: { Intersect: 1 },
  FilterMode: { Nearest: 0, Linear: 1 },
  FontWeight: { SemiBold: 600 },
  ImageFormat: { JPEG: 3, PNG: 4, WEBP: 6 },
  MipmapMode: { None: 0 },
  PaintStyle: { Fill: 0, Stroke: 1 },
  StrokeCap: { Round: 1 },
  StrokeJoin: { Round: 1 },
  TextAlign: { Center: 2 },
  Skia: {
    Color: (value: string) => value,
    Data: { fromURI: jest.fn() },
    Image: { MakeImageFromEncoded: jest.fn() },
    Surface: {
      Make: jest.fn((width: number, height: number) => {
        const snapshots: { dispose: jest.Mock; encodeToBytes: jest.Mock }[] = [];
        const surface = {
          width,
          height,
          dispose: jest.fn(),
          flush: jest.fn(),
          getCanvas: () => mockCanvas,
          makeImageSnapshot: () => {
            const snap = {
              width: () => width,
              height: () => height,
              dispose: jest.fn(),
              encodeToBytes: jest.fn(() => new Uint8Array([1, 2, 3])),
            };
            snapshots.push(snap);
            return snap;
          },
          snapshots,
        };
        createdSurfaces.push(surface);
        return surface;
      }),
    },
    Paint: jest.fn(() => {
      const paint = createMockPaint();
      createdPaints.push(paint);
      return paint;
    }),
    Path: {
      MakeFromSVGString: jest.fn(() => {
        const path = createMockPath();
        createdPaths.push(path);
        return path;
      }),
      Circle: jest.fn(() => {
        const path = createMockPath();
        createdPaths.push(path);
        return path;
      }),
      Stroke: (...args: unknown[]) => mockStroke(...args),
    },
    ParagraphBuilder: {
      Make: jest.fn(() => {
        const paragraph = createMockParagraph();
        createdParagraphs.push(paragraph);
        return {
          addText: () => ({ build: () => paragraph }),
          dispose: jest.fn(),
        };
      }),
    },
    XYWHRect: (x: number, y: number, width: number, height: number) => ({ x, y, width, height }),
    RRectXY: (rect: object, rx: number, ry: number) => ({ rect, rx, ry }),
  },
}));

jest.mock('expo-crypto', () => ({ randomUUID: () => 'annotated' }));
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'file:///cache' },
  Directory: class {
    create() {}
  },
  File: class {
    uri = 'file:///cache/annotated.png';
    exists = true;
    writeSync = mockWrite;
    delete = mockDelete;
  },
}));

beforeEach(() => {
  jest.clearAllMocks();
  createdPaints.length = 0;
  createdPaths.length = 0;
  createdParagraphs.length = 0;
  createdSurfaces.length = 0;
  jest.mocked(Skia.Data.fromURI).mockResolvedValue(sourceData as never);
  jest.mocked(Skia.Image.MakeImageFromEncoded).mockReturnValue(sourceImage as never);
  mockStroke.mockImplementation(() => {
    const stroked = createMockPath();
    createdPaths.push(stroked);
    return stroked;
  });
});

test('bakes freehand, arrow, rect, pixelated & solid mosaic, and text annotations and disposes all resources', async () => {
  const result = await renderEditedImage('file:///source.png', 'image/png', {
    crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
    rotation: 0,
    annotations: [
      {
        id: 'ann-1',
        kind: 'freehand',
        color: 'red',
        strokeWidth: 0.012,
        points: [
          { x: 0.2, y: 0.2 },
          { x: 0.5, y: 0.4 },
        ],
      },
      {
        id: 'ann-2',
        kind: 'arrow',
        color: 'yellow',
        strokeWidth: 0.012,
        start: { x: 0.2, y: 0.3 },
        end: { x: 0.6, y: 0.6 },
      },
      {
        id: 'ann-3',
        kind: 'rect',
        color: 'white',
        strokeWidth: 0.012,
        rect: { x: 0.2, y: 0.2, width: 0.3, height: 0.2 },
      },
      {
        id: 'ann-4',
        kind: 'mosaic',
        style: 'pixelate',
        shape: 'rect',
        color: 'black',
        blockSize: 0.04,
        rect: { x: 0.2, y: 0.5, width: 0.3, height: 0.15 },
      },
      {
        id: 'ann-5',
        kind: 'mosaic',
        style: 'pixelate',
        shape: 'brush',
        color: 'black',
        strokeWidth: 0.08,
        blockSize: 0.04,
        points: [
          { x: 0.3, y: 0.7 },
          { x: 0.6, y: 0.7 },
        ],
      },
      {
        id: 'ann-7',
        kind: 'text',
        color: 'red',
        fontSize: 0.05,
        position: { x: 0.5, y: 0.45 },
        text: 'API Key',
      },
      {
        id: 'ann-6',
        kind: 'mosaic',
        style: 'solid',
        shape: 'rect',
        color: 'black',
        blockSize: 0.04,
        rect: { x: 0.4, y: 0.4, width: 0.2, height: 0.1 },
      },
    ],
  });

  // Main surface (640x480) + 1 shared downsampled mosaic surface for blockSize 0.04 * 600 = 24px -> 27x20.
  expect(createdSurfaces).toHaveLength(2);
  expect(createdSurfaces[0]).toMatchObject({ width: 640, height: 480 });
  expect(createdSurfaces[1]).toMatchObject({ width: 27, height: 20 });

  // Pixelated mosaic draws use FilterMode.Nearest to produce crisp redaction blocks.
  const nearestDraws = mockCanvas.drawImageRectOptions.mock.calls.filter(
    (call) => call[3] === FilterMode.Nearest,
  );
  expect(nearestDraws).toHaveLength(2);
  expect(mockCanvas.clipRect).toHaveBeenCalledTimes(1);
  expect(mockCanvas.clipPath).toHaveBeenCalledTimes(1);
  expect(mockCanvas.drawLine).toHaveBeenCalledTimes(1);
  expect(mockCanvas.drawRect).toHaveBeenCalledTimes(2);
  expect(mockCanvas.drawRect.mock.calls[0][0]).toEqual(mockCanvas.clipRect.mock.calls[0][0]);
  expect(mockCanvas.drawRect.mock.invocationCallOrder[0]).toBeLessThan(
    mockCanvas.clipRect.mock.invocationCallOrder[0],
  );
  expect(mockCanvas.drawPath).toHaveBeenLastCalledWith(
    mockStroke.mock.calls[0][0],
    createdPaints[0],
  );
  expect(mockCanvas.drawPath.mock.invocationCallOrder.at(-1)).toBeLessThan(
    mockCanvas.clipPath.mock.invocationCallOrder[0],
  );
  expect(createdSurfaces[0].snapshots[0].dispose.mock.invocationCallOrder[0]).toBeLessThan(
    mockCanvas.drawPath.mock.invocationCallOrder[0],
  );
  expect(mockCanvas.drawRRect).toHaveBeenCalledTimes(3); // 1 rect + text pill fill + text pill border
  expect(createdParagraphs[0].paint).toHaveBeenCalledTimes(1);
  expect(createdParagraphs[0].paint.mock.invocationCallOrder[0]).toBeGreaterThan(
    mockCanvas.drawRect.mock.invocationCallOrder[1],
  );
  expect(createdSurfaces[0].snapshots.at(-1)!.encodeToBytes).toHaveBeenCalledWith(
    ImageFormat.PNG,
    100,
  );

  // Every allocated native Skia handle must be disposed.
  expect(sourceData.dispose).toHaveBeenCalledTimes(1);
  expect(sourceImage.dispose).toHaveBeenCalledTimes(1);
  for (const surface of createdSurfaces) {
    expect(surface.dispose).toHaveBeenCalledTimes(1);
    for (const snap of surface.snapshots) {
      expect(snap.dispose).toHaveBeenCalledTimes(1);
    }
  }
  for (const paint of createdPaints) expect(paint.dispose).toHaveBeenCalledTimes(1);
  for (const path of createdPaths) expect(path.dispose).toHaveBeenCalledTimes(1);
  for (const paragraph of createdParagraphs) expect(paragraph.dispose).toHaveBeenCalledTimes(1);

  result.release();
  expect(mockDelete).toHaveBeenCalledTimes(1);
});

const mosaicBrush = {
  id: 'ann-mosaic-fallback',
  kind: 'mosaic',
  style: 'pixelate',
  shape: 'brush',
  color: 'black',
  strokeWidth: 0.08,
  blockSize: 0.04,
  points: [
    { x: 0.3, y: 0.4 },
    { x: 0.6, y: 0.4 },
  ],
} as const;

function exportBrush(style: 'solid' | 'pixelate') {
  return renderEditedImage('file:///source.png', 'image/png', {
    crop: { x: 0, y: 0, width: 1, height: 1 },
    rotation: 0,
    annotations: [{ ...mosaicBrush, style }],
  });
}

test.each(['contour', 'bitmap'])(
  'covers the full simplified stroke when the mosaic %s is unavailable',
  async (failure) => {
    if (failure === 'contour') {
      mockStroke.mockReturnValueOnce(null);
    } else {
      const make = jest.mocked(Skia.Surface.Make);
      make.mockImplementationOnce(make.getMockImplementation()!).mockReturnValueOnce(null);
    }
    const result = await exportBrush('pixelate');
    expect(Skia.Path.MakeFromSVGString).toHaveBeenCalledWith('M 240 240 L 480 240');
    expect(mockCanvas.drawCircle).not.toHaveBeenCalled();
    expect(mockCanvas.drawPath).toHaveBeenCalledWith(createdPaths[0], createdPaints[0]);
    expect(createdPaints[0].setColor).toHaveBeenCalledWith(MOSAIC_FALLBACK_FILL);
    expect(createdPaints[0].setStyle).toHaveBeenCalledWith(PaintStyle.Stroke);
    expect(createdPaints[0].setStrokeWidth).toHaveBeenCalledWith(48);
    expect(createdPaints[0].setAlphaf).toHaveBeenCalledWith(1);
    expect(createdPaints[0].setAntiAlias).toHaveBeenNthCalledWith(1, false);
    expect(mockCanvas.clipPath).not.toHaveBeenCalled();
    expect(mockWrite).toHaveBeenCalledTimes(1);
    result.release();
  },
);

test.each(['solid', 'pixelate'] as const)(
  'aborts before writing if the opaque %s brush path cannot be built',
  async (style) => {
    jest.mocked(Skia.Path.MakeFromSVGString).mockReturnValueOnce(null);
    await expect(exportBrush(style)).rejects.toThrow('Cannot create annotation brush path');
    expect(mockWrite).not.toHaveBeenCalled();
    expect(createdSurfaces[0].dispose).toHaveBeenCalledTimes(1);
  },
);
