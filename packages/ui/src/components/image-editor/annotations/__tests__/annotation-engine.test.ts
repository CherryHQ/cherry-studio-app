import {
  ANNOTATION_COLOR_IDS,
  ANNOTATION_COLOR_PALETTE,
  appendFreehandPoint,
  buildSmoothPolylineSvgPath,
  canRedoAnnotation,
  canUndoAnnotation,
  clearAnnotations,
  computeArrowGeometry,
  computeMosaicGridSize,
  computeOutputPixelRect,
  computeTextBadgeGeometry,
  createAnnotationHistory,
  createAnnotationId,
  cropViewportToFramePoint,
  estimateAnnotationTextWidth,
  framePointToCanvasPoint,
  framePointToOutputPixel,
  frameRectToCanvasRect,
  frameRectToOutputPixelRect,
  hasAnnotations,
  hitTestTextAnnotation,
  isMeaningfulAnnotation,
  MAX_ANNOTATION_HISTORY,
  MAX_ANNOTATIONS,
  MAX_FREEHAND_POINTS,
  mirrorAnnotations,
  normalizeRectFromPoints,
  pushAnnotation,
  redoAnnotation,
  removeAnnotation,
  resolveCanvasTextBadge,
  resolveLengthInCanvas,
  resolveLengthInOutput,
  resolveMosaicBlockPx,
  resolveRectCornerRadius,
  rotateAnnotationsCw,
  scaleStrokeRatioForCrop,
  simplifyPolyline,
  STROKE_WIDTH_RATIOS,
  transformAnnotations,
  undoAnnotation,
  updateAnnotation,
  type ImageAnnotationItem,
} from '../index';

const FULL_CROP = { x: 0, y: 0, width: 1, height: 1 };
const SUB_CROP = { x: 0.2, y: 0.1, width: 0.5, height: 0.6 };

const sampleAnnotations: readonly ImageAnnotationItem[] = [
  {
    id: 'ann-1',
    kind: 'freehand',
    color: 'red',
    strokeWidth: 0.012,
    points: [
      { x: 0.2, y: 0.3 },
      { x: 0.4, y: 0.5 },
    ],
  },
  {
    id: 'ann-2',
    kind: 'arrow',
    color: 'yellow',
    strokeWidth: 0.012,
    start: { x: 0.1, y: 0.2 },
    end: { x: 0.8, y: 0.7 },
  },
  {
    id: 'ann-3',
    kind: 'rect',
    color: 'white',
    strokeWidth: 0.012,
    rect: { x: 0.25, y: 0.35, width: 0.3, height: 0.2 },
  },
  {
    id: 'ann-4',
    kind: 'mosaic',
    style: 'pixelate',
    shape: 'rect',
    color: 'black',
    blockSize: 0.032,
    rect: { x: 0.15, y: 0.6, width: 0.4, height: 0.15 },
  },
  {
    id: 'ann-5',
    kind: 'mosaic',
    style: 'solid',
    shape: 'brush',
    color: 'black',
    strokeWidth: 0.075,
    blockSize: 0.032,
    points: [
      { x: 0.3, y: 0.4 },
      { x: 0.6, y: 0.4 },
    ],
  },
  {
    id: 'ann-6',
    kind: 'text',
    color: 'red',
    fontSize: 0.048,
    position: { x: 0.5, y: 0.25 },
    text: 'Check error',
  },
];

describe('annotation coordinate mapping', () => {
  test('roundtrips viewport touches through transformed-frame space for full and sub crops', () => {
    const canvasW = 300;
    const canvasH = 400;
    for (const crop of [FULL_CROP, SUB_CROP]) {
      const framePoint = cropViewportToFramePoint(150, 100, canvasW, canvasH, crop);
      const back = framePointToCanvasPoint(framePoint, crop, canvasW, canvasH);
      expect(back.x).toBeCloseTo(150, 6);
      expect(back.y).toBeCloseTo(100, 6);
    }
  });

  test('clamps out-of-bounds and non-finite viewport coordinates into crop bounds', () => {
    expect(cropViewportToFramePoint(-50, 999, 200, 200, SUB_CROP)).toEqual({
      x: 0.2,
      y: 0.7,
    });
    expect(cropViewportToFramePoint(Number.NaN, Infinity, 200, 200, SUB_CROP)).toEqual({
      x: 0.2,
      y: 0.1,
    });
  });

  test('keeps preview and full-resolution Skia export stroke proportions 1:1', () => {
    const frameW = 2000;
    const frameH = 1000;
    const crop = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
    const ratio = scaleStrokeRatioForCrop(STROKE_WIDTH_RATIOS.medium, crop, frameW, frameH);
    const canvasW = 400;
    const canvasH = 200;

    const previewPx = resolveLengthInCanvas(ratio, frameW, frameH, crop, canvasW, canvasH, 1);
    const outputRect = computeOutputPixelRect(crop, frameW, frameH);
    const exportPx = resolveLengthInOutput(ratio, frameW, frameH, 1);

    expect(outputRect).toEqual({ originX: 500, originY: 250, width: 1000, height: 500 });
    expect(previewPx / Math.min(canvasW, canvasH)).toBeCloseTo(
      exportPx / Math.min(outputRect.width, outputRect.height),
      6,
    );
  });

  test('maps transformed-frame points and rects accurately into cropped output pixels', () => {
    const outputRect = computeOutputPixelRect(SUB_CROP, 1000, 1000);
    expect(outputRect).toEqual({ originX: 200, originY: 100, width: 500, height: 600 });

    const point = framePointToOutputPixel({ x: 0.45, y: 0.4 }, 1000, 1000, outputRect);
    expect(point).toEqual({ x: 250, y: 300 });

    const rect = frameRectToOutputPixelRect(
      { x: 0.3, y: 0.2, width: 0.2, height: 0.3 },
      1000,
      1000,
      outputRect,
    );
    expect(rect).toEqual({ x: 100, y: 100, width: 200, height: 300 });

    const canvasRect = frameRectToCanvasRect(
      { x: 0.3, y: 0.2, width: 0.2, height: 0.3 },
      SUB_CROP,
      250,
      300,
    );
    expect(canvasRect.x).toBeCloseTo(50, 6);
    expect(canvasRect.y).toBeCloseTo(50, 6);
    expect(canvasRect.width).toBeCloseTo(100, 6);
    expect(canvasRect.height).toBeCloseTo(150, 6);
  });

  test('four clockwise quarter turns restore all annotation kinds identically', () => {
    const once = rotateAnnotationsCw(sampleAnnotations);
    const restored = rotateAnnotationsCw(rotateAnnotationsCw(rotateAnnotationsCw(once)));
    expect(restored).toHaveLength(sampleAnnotations.length);
    expect(restored[0]).toMatchObject({ kind: 'freehand' });
    const restoredFreehand = restored[0];
    const originalFreehand = sampleAnnotations[0];
    if (restoredFreehand.kind === 'freehand' && originalFreehand.kind === 'freehand') {
      expect(restoredFreehand.points[0].x).toBeCloseTo(originalFreehand.points[0].x, 6);
      expect(restoredFreehand.points[0].y).toBeCloseTo(originalFreehand.points[0].y, 6);
    }
    const restoredRect = restored[2];
    const originalRect = sampleAnnotations[2];
    if (restoredRect.kind === 'rect' && originalRect.kind === 'rect') {
      expect(restoredRect.rect.x).toBeCloseTo(originalRect.rect.x, 6);
      expect(restoredRect.rect.y).toBeCloseTo(originalRect.rect.y, 6);
      expect(restoredRect.rect.width).toBeCloseTo(originalRect.rect.width, 6);
      expect(restoredRect.rect.height).toBeCloseTo(originalRect.rect.height, 6);
    }
    const restoredText = restored[5];
    const originalText = sampleAnnotations[5];
    if (restoredText.kind === 'text' && originalText.kind === 'text') {
      expect(restoredText.position.x).toBeCloseTo(originalText.position.x, 6);
      expect(restoredText.position.y).toBeCloseTo(originalText.position.y, 6);
      expect(restoredText.text).toBe(originalText.text);
    }
  });

  test('double horizontal and vertical mirroring restores all annotations', () => {
    for (const axis of ['horizontal', 'vertical'] as const) {
      const restored = mirrorAnnotations(mirrorAnnotations(sampleAnnotations, axis), axis);
      const restoredArrow = restored[1];
      const originalArrow = sampleAnnotations[1];
      if (restoredArrow.kind === 'arrow' && originalArrow.kind === 'arrow') {
        expect(restoredArrow.start.x).toBeCloseTo(originalArrow.start.x, 6);
        expect(restoredArrow.start.y).toBeCloseTo(originalArrow.start.y, 6);
        expect(restoredArrow.end.x).toBeCloseTo(originalArrow.end.x, 6);
        expect(restoredArrow.end.y).toBeCloseTo(originalArrow.end.y, 6);
      }
    }
  });
});

describe('annotation geometry helpers', () => {
  test('deduplicates dense freehand samples and bounds length to MAX_FREEHAND_POINTS', () => {
    let points = appendFreehandPoint([], { x: 0.1, y: 0.1 });
    points = appendFreehandPoint(points, { x: 0.1005, y: 0.1005 });
    expect(points).toHaveLength(1);

    for (let index = 1; index <= MAX_FREEHAND_POINTS + 40; index += 1) {
      points = appendFreehandPoint(points, { x: (index % 100) / 100, y: index / 1000 }, 0);
    }
    expect(points).toHaveLength(MAX_FREEHAND_POINTS);
  });

  test('simplifies collinear freehand points while keeping endpoints', () => {
    const line = Array.from({ length: 30 }, (_, index) => ({
      x: index / 29,
      y: index / 29,
    }));
    const simplified = simplifyPolyline(line, 0.002);
    expect(simplified).toEqual([line[0], line[line.length - 1]]);
  });

  test('builds valid smooth SVG paths for 1, 2, and multi-point strokes', () => {
    expect(buildSmoothPolylineSvgPath([])).toBe('');
    expect(buildSmoothPolylineSvgPath([{ x: 10, y: 20 }])).toContain('M 10 20');
    expect(
      buildSmoothPolylineSvgPath([
        { x: 0, y: 0 },
        { x: 10, y: 10 },
        { x: 20, y: 0 },
      ]),
    ).toContain('Q 10 10');
  });

  test('computes proportional arrow geometry and rejects degenerate <1px drags', () => {
    expect(computeArrowGeometry({ x: 10, y: 10 }, { x: 10.2, y: 10.2 }, 4)).toBeNull();
    const arrow = computeArrowGeometry({ x: 0, y: 0 }, { x: 100, y: 0 }, 4);
    expect(arrow).not.toBeNull();
    expect(arrow!.shaftEnd.x).toBeLessThan(100);
    expect(arrow!.wingLeft.y).toBeLessThan(0);
    expect(arrow!.wingRight.y).toBeGreaterThan(0);
    expect(arrow!.headSvgPath).toContain('Z');
  });

  test('computes destructive mosaic grid dimensions and shared block/corner/badge helpers', () => {
    expect(resolveMosaicBlockPx(0.032, 1000, 800)).toBe(26);
    expect(resolveMosaicBlockPx(0.001, 100, 100)).toBe(6);
    expect(resolveRectCornerRadius(10, 100, 80)).toBe(12);
    expect(resolveRectCornerRadius(10, 20, 16)).toBe(4);
    expect(computeMosaicGridSize(1000, 800, 25)).toEqual({ width: 40, height: 32 });
    expect(computeMosaicGridSize(100, 100, 2)).toEqual({ width: 17, height: 17 });
    expect(computeMosaicGridSize(20, 20, 200)).toEqual({ width: 1, height: 1 });
    const textItem = sampleAnnotations[5];
    if (textItem.kind === 'text') {
      const resolved = resolveCanvasTextBadge(textItem, FULL_CROP, 400, 400, 400, 400);
      expect(resolved.fontSize).toBeCloseTo(19.2, 6);
      expect(resolved.badge.pillWidth).toBeGreaterThan(0);
    }
  });

  test('clamps text badge geometry inside canvas edges and weights CJK wider than Latin', () => {
    const latinWidth = estimateAnnotationTextWidth('ABCD', 20, 300);
    const cjkWidth = estimateAnnotationTextWidth('报错位置', 20, 300);
    expect(cjkWidth).toBeGreaterThan(latinWidth);
    expect(estimateAnnotationTextWidth('报错位置'.repeat(20), 20, 180)).toBe(180);

    const badge = computeTextBadgeGeometry({ x: 0, y: 0 }, 80, 20, 16, 300, 300);
    expect(badge.pillX).toBeGreaterThan(0);
    expect(badge.pillY).toBeGreaterThan(0);
    const farEdge = computeTextBadgeGeometry({ x: 300, y: 300 }, 80, 20, 16, 300, 300);
    expect(farEdge.pillX + farEdge.pillWidth).toBeLessThan(300);
    expect(farEdge.pillY + farEdge.pillHeight).toBeLessThan(300);
  });

  test('filters zero-area drags and empty text while allowing single-tap freehand/mosaic dots', () => {
    expect(
      isMeaningfulAnnotation({
        id: 'a',
        kind: 'rect',
        color: 'red',
        strokeWidth: 0.01,
        rect: normalizeRectFromPoints({ x: 0.5, y: 0.5 }, { x: 0.501, y: 0.501 }),
      }),
    ).toBe(false);
    expect(
      isMeaningfulAnnotation({
        id: 'b',
        kind: 'text',
        color: 'red',
        fontSize: 0.04,
        position: { x: 0.5, y: 0.5 },
        text: '   ',
      }),
    ).toBe(false);
    expect(
      isMeaningfulAnnotation({
        id: 'c',
        kind: 'freehand',
        color: 'red',
        strokeWidth: 0.01,
        points: [{ x: 0.5, y: 0.5 }],
      }),
    ).toBe(true);
  });

  test('hit-tests topmost text annotation at tap point', () => {
    const hit = hitTestTextAnnotation(
      sampleAnnotations,
      { x: 0.5, y: 0.25 },
      FULL_CROP,
      400,
      400,
      400,
      400,
    );
    expect(hit?.id).toBe('ann-6');
    const miss = hitTestTextAnnotation(
      sampleAnnotations,
      { x: 0.95, y: 0.95 },
      FULL_CROP,
      400,
      400,
      400,
      400,
    );
    expect(miss).toBeNull();
  });

  test('exposes restrained 4-color high-contrast annotation palette', () => {
    expect(ANNOTATION_COLOR_IDS).toEqual(['red', 'yellow', 'white', 'black']);
    for (const id of ANNOTATION_COLOR_IDS) {
      expect(ANNOTATION_COLOR_PALETTE[id].ink).toMatch(/^#[0-9A-F]{6}$/);
      expect(ANNOTATION_COLOR_PALETTE[id].textColor).not.toBe(
        ANNOTATION_COLOR_PALETTE[id].textBackground,
      );
    }
  });
});

describe('annotation command stack', () => {
  test('supports push, update, remove, clear, undo, redo, and transform cleanly', () => {
    let history = createAnnotationHistory();
    expect(hasAnnotations(history)).toBe(false);
    expect(canUndoAnnotation(history)).toBe(false);
    expect(canRedoAnnotation(history)).toBe(false);

    // Clearing empty history is a reference-preserving no-op.
    expect(clearAnnotations(history)).toBe(history);

    history = pushAnnotation(history, sampleAnnotations[0]);
    history = pushAnnotation(history, sampleAnnotations[5]);
    expect(history.present).toHaveLength(2);
    expect(canUndoAnnotation(history)).toBe(true);

    history = updateAnnotation(history, 'ann-6', (item) =>
      item.kind === 'text' ? { ...item, text: 'Updated' } : item,
    );
    expect(history.present[1]).toMatchObject({ kind: 'text', text: 'Updated' });

    // No-op update preserves identity.
    expect(updateAnnotation(history, 'missing', (item) => item)).toBe(history);

    history = clearAnnotations(history);
    expect(hasAnnotations(history)).toBe(false);

    // Undo restores all cleared annotations in one step.
    history = undoAnnotation(history);
    expect(history.present).toHaveLength(2);
    expect(canRedoAnnotation(history)).toBe(true);

    // Redo clears again.
    history = redoAnnotation(history);
    expect(history.present).toHaveLength(0);

    // Undo back and remove one item, then transform.
    history = undoAnnotation(history);
    history = removeAnnotation(history, 'ann-1');
    expect(history.present).toHaveLength(1);
    history = transformAnnotations(history, rotateAnnotationsCw);
    expect(history.present[0]).toMatchObject({
      kind: 'text',
      position: { x: 0.75, y: 0.5 },
    });
  });

  test('enforces MAX_ANNOTATIONS and MAX_ANNOTATION_HISTORY bounds', () => {
    let history = createAnnotationHistory();
    for (let index = 1; index <= MAX_ANNOTATIONS + 5; index += 1) {
      history = pushAnnotation(history, {
        id: createAnnotationId(index),
        kind: 'freehand',
        color: 'red',
        strokeWidth: 0.012,
        points: [{ x: 0.5, y: 0.5 }],
      });
    }
    expect(history.present).toHaveLength(MAX_ANNOTATIONS);
    expect(history.past.length).toBeLessThanOrEqual(MAX_ANNOTATION_HISTORY);
  });
});
