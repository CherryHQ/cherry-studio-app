import { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

import { haptics } from '../../../haptics';
import {
  appendFreehandPoint,
  cropViewportToFramePoint,
  hitTestTextAnnotation,
  isMeaningfulAnnotation,
  MOSAIC_BLOCK_RATIOS,
  MOSAIC_BRUSH_RATIOS,
  normalizeRectFromPoints,
  scaleMosaicBlockRatioForCrop,
  scaleStrokeRatioForCrop,
  simplifyPolyline,
  STROKE_WIDTH_RATIOS,
  type AnnotationColorId,
  type AnnotationStrokeSize,
  type AnnotationTool,
  type ImageAnnotationItem,
  type MosaicShape,
  type MosaicStyle,
  type NormalizedPoint,
  type TextAnnotation,
} from '../annotations';
import { ImageAnnotationOverlay } from '../image-annotation-overlay';
import { ImageCropPreview } from '../image-crop-preview/image-crop-preview';
import type { ImageEdit, ImageEditGeometry } from '../image-editor.types';

type ActiveStrokeState =
  | {
      kind: 'draw';
      start: NormalizedPoint;
      item: ImageAnnotationItem;
      recognizerFailed: boolean;
    }
  | {
      kind: 'move-text';
      original: TextAnnotation;
      draft: TextAnnotation;
    };

/**
 * Interactive annotation stage fitted to the active crop region.
 * Single-finger pans draw vectors or redaction strokes; multi-touch cancels the active stroke
 * without mutating history. In text mode, taps place a new label or open an existing one.
 */
export function ImageAnnotateCanvas({
  edit,
  geometry,
  source,
  width,
  height,
  disabled,
  activeTool,
  activeColor,
  activeStrokeSize,
  mosaicStyle,
  mosaicShape,
  selectedTextId,
  nextAnnotationId,
  onAddAnnotation,
  onMoveTextAnnotation,
  onTapTextCanvas,
  onSelectTextAnnotation,
  onDrawingStateChange,
  onError,
  onPreviewReadyChange,
}: {
  edit: ImageEdit;
  geometry: ImageEditGeometry;
  source: { uri: string; width: number; height: number };
  width: number;
  height: number;
  disabled: boolean;
  activeTool: AnnotationTool;
  activeColor: AnnotationColorId;
  activeStrokeSize: AnnotationStrokeSize;
  mosaicStyle: MosaicStyle;
  mosaicShape: MosaicShape;
  selectedTextId: string | null;
  nextAnnotationId: () => string;
  onAddAnnotation: (item: ImageAnnotationItem) => void;
  onMoveTextAnnotation: (id: string, position: NormalizedPoint) => void;
  onTapTextCanvas: (position: NormalizedPoint) => void;
  onSelectTextAnnotation: (item: TextAnnotation) => void;
  onDrawingStateChange: (isDrawing: boolean) => void;
  onError: () => void;
  onPreviewReadyChange?: (isReady: boolean) => void;
}) {
  const annotations = useMemo(() => edit.annotations ?? [], [edit.annotations]);
  const cropPxWidth = Math.max(1, edit.crop.width * geometry.width);
  const cropPxHeight = Math.max(1, edit.crop.height * geometry.height);
  const scale = Math.min(width / cropPxWidth, height / cropPxHeight);
  const canvasWidth = cropPxWidth * scale;
  const canvasHeight = cropPxHeight * scale;
  const fullFrameWidth = geometry.width * scale;
  const fullFrameHeight = geometry.height * scale;
  const offsetX = -edit.crop.x * fullFrameWidth;
  const offsetY = -edit.crop.y * fullFrameHeight;

  const [draft, setDraft] = useState<ImageAnnotationItem | null>(null);
  const [movingTextId, setMovingTextId] = useState<string | null>(null);
  const activeRef = useRef<ActiveStrokeState | null>(null);

  useEffect(() => () => onDrawingStateChange(false), [onDrawingStateChange]);

  const displayedAnnotations = useMemo(() => {
    if (!movingTextId) return annotations;
    return annotations.filter((item) => item.id !== movingTextId);
  }, [annotations, movingTextId]);

  const isBrush = activeTool === 'freehand' || (activeTool === 'mosaic' && mosaicShape === 'brush');
  const acceptsTap = activeTool === 'text' || isBrush;

  const clearActive = () => {
    if (!activeRef.current) return;
    activeRef.current = null;
    setDraft(null);
    setMovingTextId(null);
    onDrawingStateChange(false);
  };

  const cancelMultiTouch = ({ numberOfTouches }: { numberOfTouches: number }) => {
    if (numberOfTouches > 1) clearActive();
  };

  const finalizeStroke = (_event: unknown, success: boolean) => {
    const active = activeRef.current;
    if (!active) return;
    // A stationary Android tap can win after Pan fails. Keep the initial dot until
    // one recognizer succeeds or both fail, regardless of their callback order.
    if (isBrush && active.kind === 'draw' && !success && !active.recognizerFailed) {
      active.recognizerFailed = true;
      return;
    }
    clearActive();
    if (!success || disabled) return;

    if (active.kind === 'move-text') {
      onMoveTextAnnotation(active.original.id, active.draft.position);
      haptics.selection();
      return;
    }

    const finalized =
      active.item.kind === 'freehand' ||
      (active.item.kind === 'mosaic' && active.item.shape === 'brush')
        ? { ...active.item, points: simplifyPolyline(active.item.points) }
        : active.item;
    if (isMeaningfulAnnotation(finalized)) {
      onAddAnnotation(finalized);
      haptics.selection();
    }
  };

  const toFramePoint = (x: number, y: number) =>
    cropViewportToFramePoint(x, y, canvasWidth, canvasHeight, edit.crop);

  const hitTestText = (point: NormalizedPoint) =>
    hitTestTextAnnotation(
      annotations,
      point,
      edit.crop,
      canvasWidth,
      canvasHeight,
      geometry.width,
      geometry.height,
    );

  /* eslint-disable react-hooks/refs -- Gesture Handler stores callbacks for touch events without invoking them during render. */
  const pan = Gesture.Pan()
    .enabled(!disabled)
    .runOnJS(true)
    .minDistance(activeTool === 'text' ? 6 : 0)
    .maxPointers(1)
    .onBegin((event) => {
      if (disabled) return;
      const start = toFramePoint(event.x, event.y);
      if (activeTool === 'text') {
        const hit = hitTestText(start);
        if (!hit) return;
        activeRef.current = { kind: 'move-text', original: hit, draft: hit };
        setMovingTextId(hit.id);
        setDraft(hit);
        onDrawingStateChange(true);
        return;
      }

      const id = nextAnnotationId();
      const strokeRatio = scaleStrokeRatioForCrop(
        STROKE_WIDTH_RATIOS[activeStrokeSize],
        edit.crop,
        geometry.width,
        geometry.height,
      );
      let initialItem: ImageAnnotationItem;
      if (activeTool === 'freehand') {
        initialItem = {
          id,
          kind: 'freehand',
          color: activeColor,
          strokeWidth: strokeRatio,
          points: [start],
        };
      } else if (activeTool === 'arrow') {
        initialItem = {
          id,
          kind: 'arrow',
          color: activeColor,
          strokeWidth: strokeRatio,
          start,
          end: start,
        };
      } else if (activeTool === 'rect') {
        initialItem = {
          id,
          kind: 'rect',
          color: activeColor,
          strokeWidth: strokeRatio,
          rect: { x: start.x, y: start.y, width: 0, height: 0 },
        };
      } else {
        const blockSize = scaleMosaicBlockRatioForCrop(
          MOSAIC_BLOCK_RATIOS[activeStrokeSize],
          edit.crop,
          geometry.width,
          geometry.height,
        );
        if (mosaicShape === 'brush') {
          const brushRatio = scaleStrokeRatioForCrop(
            MOSAIC_BRUSH_RATIOS[activeStrokeSize],
            edit.crop,
            geometry.width,
            geometry.height,
          );
          initialItem = {
            id,
            kind: 'mosaic',
            style: mosaicStyle,
            shape: 'brush',
            color: activeColor,
            strokeWidth: brushRatio,
            blockSize,
            points: [start],
          };
        } else {
          initialItem = {
            id,
            kind: 'mosaic',
            style: mosaicStyle,
            shape: 'rect',
            color: activeColor,
            blockSize,
            rect: { x: start.x, y: start.y, width: 0, height: 0 },
          };
        }
      }
      activeRef.current = { kind: 'draw', start, item: initialItem, recognizerFailed: false };
      setDraft(initialItem);
      onDrawingStateChange(true);
    })
    .onTouchesDown(cancelMultiTouch)
    .onUpdate((event) => {
      if (event.numberOfPointers > 1) {
        clearActive();
        return;
      }
      const active = activeRef.current;
      if (!active) return;
      const point = toFramePoint(event.x, event.y);

      if (active.kind === 'move-text') {
        const nextDraft: TextAnnotation = { ...active.draft, position: point };
        active.draft = nextDraft;
        setDraft(nextDraft);
        return;
      }

      const current = active.item;
      let nextItem: ImageAnnotationItem = current;
      if (current.kind === 'freehand' || (current.kind === 'mosaic' && current.shape === 'brush')) {
        const nextPoints = appendFreehandPoint(current.points, point);
        if (nextPoints === current.points) return;
        nextItem = { ...current, points: nextPoints };
      } else if (current.kind === 'arrow') {
        nextItem = { ...current, end: point };
      } else if (
        current.kind === 'rect' ||
        (current.kind === 'mosaic' && current.shape === 'rect')
      ) {
        nextItem = { ...current, rect: normalizeRectFromPoints(active.start, point) };
      }
      active.item = nextItem;
      setDraft(nextItem);
    })
    .onFinalize(finalizeStroke);

  const tap = Gesture.Tap()
    .enabled(!disabled && acceptsTap)
    .runOnJS(true)
    .onTouchesDown(cancelMultiTouch)
    .onFinalize((event, success) => {
      if (isBrush) finalizeStroke(event, success);
    })
    .onEnd((event, success) => {
      if (!success || disabled || activeTool !== 'text') return;
      const point = toFramePoint(event.x, event.y);
      const hit = hitTestText(point);
      if (hit) {
        onSelectTextAnnotation(hit);
      } else {
        onTapTextCanvas(point);
      }
    });
  /* eslint-enable react-hooks/refs */

  const gesture = acceptsTap ? Gesture.Exclusive(pan, tap) : pan;

  return (
    <GestureDetector gesture={gesture}>
      <View
        testID="image-annotate-canvas"
        style={{ width: canvasWidth, height: canvasHeight, overflow: 'hidden' }}
      >
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: offsetX,
            top: offsetY,
            width: fullFrameWidth,
            height: fullFrameHeight,
          }}
        >
          <ImageCropPreview
            matrix={geometry.matrix}
            onError={onError}
            onReadyChange={onPreviewReadyChange}
            scale={scale}
            source={source}
          />
        </View>
        <ImageAnnotationOverlay
          annotations={displayedAnnotations}
          draftAnnotation={draft}
          crop={edit.crop}
          frameWidth={geometry.width}
          frameHeight={geometry.height}
          canvasWidth={canvasWidth}
          canvasHeight={canvasHeight}
          matrix={geometry.matrix}
          source={source}
          interactiveText={activeTool === 'text' && !disabled}
          selectedTextId={selectedTextId}
          onSelectText={onSelectTextAnnotation}
        />
      </View>
    </GestureDetector>
  );
}
