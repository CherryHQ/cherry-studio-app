import { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

import { haptics } from '../../haptics';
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
} from './annotations';
import { ImageAnnotationOverlay } from './image-annotation-overlay';
import { ImageCropPreview } from './image-crop-preview/image-crop-preview';
import type { ImageEdit, ImageEditGeometry } from './image-editor.types';

type ActiveStrokeState =
  | {
      kind: 'draw';
      start: NormalizedPoint;
      item: ImageAnnotationItem;
      cancelled: boolean;
    }
  | {
      kind: 'move-text';
      original: TextAnnotation;
      draft: TextAnnotation;
      cancelled: boolean;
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

  const cancelActive = () => {
    const active = activeRef.current;
    if (!active) return;
    active.cancelled = true;
    activeRef.current = null;
    setDraft(null);
    setMovingTextId(null);
    onDrawingStateChange(false);
  };

  /* eslint-disable react-hooks/refs -- Gesture Handler stores callbacks for touch events without invoking them during render. */
  const pan = Gesture.Pan()
    .enabled(!disabled)
    .runOnJS(true)
    .minDistance(activeTool === 'text' ? 6 : 0)
    .maxPointers(1)
    .onBegin((event) => {
      if (disabled) return;
      const start = cropViewportToFramePoint(
        event.x,
        event.y,
        canvasWidth,
        canvasHeight,
        edit.crop,
      );
      if (activeTool === 'text') {
        const hit = hitTestTextAnnotation(
          annotations,
          start,
          edit.crop,
          canvasWidth,
          canvasHeight,
          geometry.width,
          geometry.height,
        );
        if (!hit) return;
        activeRef.current = { kind: 'move-text', original: hit, draft: hit, cancelled: false };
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
      activeRef.current = { kind: 'draw', start, item: initialItem, cancelled: false };
      setDraft(initialItem);
      onDrawingStateChange(true);
    })
    .onTouchesDown((event) => {
      if (event.numberOfTouches > 1) {
        cancelActive();
      }
    })
    .onUpdate((event) => {
      if (event.numberOfPointers > 1) {
        cancelActive();
        return;
      }
      const active = activeRef.current;
      if (!active || active.cancelled) return;
      const point = cropViewportToFramePoint(
        event.x,
        event.y,
        canvasWidth,
        canvasHeight,
        edit.crop,
      );

      if (active.kind === 'move-text') {
        const nextDraft: TextAnnotation = { ...active.draft, position: point };
        active.draft = nextDraft;
        setDraft(nextDraft);
        return;
      }

      const current = active.item;
      let nextItem: ImageAnnotationItem = current;
      if (current.kind === 'freehand') {
        const nextPoints = appendFreehandPoint(current.points, point);
        if (nextPoints === current.points) return;
        nextItem = { ...current, points: nextPoints };
      } else if (current.kind === 'arrow') {
        nextItem = { ...current, end: point };
      } else if (current.kind === 'rect') {
        nextItem = { ...current, rect: normalizeRectFromPoints(active.start, point) };
      } else if (current.kind === 'mosaic') {
        if (current.shape === 'brush') {
          const nextPoints = appendFreehandPoint(current.points, point);
          if (nextPoints === current.points) return;
          nextItem = { ...current, points: nextPoints };
        } else {
          nextItem = { ...current, rect: normalizeRectFromPoints(active.start, point) };
        }
      }
      active.item = nextItem;
      setDraft(nextItem);
    })
    .onEnd((_event, success) => {
      const active = activeRef.current;
      if (!active || active.cancelled || !success) return;

      if (active.kind === 'move-text') {
        onMoveTextAnnotation(active.original.id, active.draft.position);
        haptics.selection();
        return;
      }

      let finalized = active.item;
      if (finalized.kind === 'freehand') {
        finalized = { ...finalized, points: simplifyPolyline(finalized.points) };
      } else if (finalized.kind === 'mosaic' && finalized.shape === 'brush') {
        finalized = { ...finalized, points: simplifyPolyline(finalized.points) };
      }
      if (isMeaningfulAnnotation(finalized)) {
        onAddAnnotation(finalized);
        haptics.selection();
      }
    })
    .onFinalize(() => {
      if (!activeRef.current) return;
      activeRef.current = null;
      setDraft(null);
      setMovingTextId(null);
      onDrawingStateChange(false);
    });

  const tap = Gesture.Tap()
    .enabled(!disabled && activeTool === 'text')
    .runOnJS(true)
    .onEnd((event, success) => {
      if (!success || disabled) return;
      const point = cropViewportToFramePoint(
        event.x,
        event.y,
        canvasWidth,
        canvasHeight,
        edit.crop,
      );
      const hit = hitTestTextAnnotation(
        annotations,
        point,
        edit.crop,
        canvasWidth,
        canvasHeight,
        geometry.width,
        geometry.height,
      );
      if (hit) {
        onSelectTextAnnotation(hit);
      } else {
        onTapTextCanvas(point);
      }
    });
  /* eslint-enable react-hooks/refs */

  const gesture = activeTool === 'text' ? Gesture.Exclusive(pan, tap) : pan;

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
