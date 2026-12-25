import type { LucideIconComponent } from '@cherrystudio/app-icons';
import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import CropIcon from '@cherrystudio/app-icons/icons/crop';
import EyeIcon from '@cherrystudio/app-icons/icons/eye';
import FlipHorizontalIcon from '@cherrystudio/app-icons/icons/flip-horizontal';
import FlipVerticalIcon from '@cherrystudio/app-icons/icons/flip-vertical';
import PencilIcon from '@cherrystudio/app-icons/icons/pencil';
import RedoIcon from '@cherrystudio/app-icons/icons/redo-2';
import RotateCwIcon from '@cherrystudio/app-icons/icons/rotate-cw';
import SlidersHorizontalIcon from '@cherrystudio/app-icons/icons/sliders-horizontal';
import UndoIcon from '@cherrystudio/app-icons/icons/undo-2';
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { haptics } from '../../haptics';
import { KeyboardSpacer } from '../../layout/keyboard-spacer';
import { Image } from '../image';
import { ActionMenu } from '../menu';
import {
  createAnnotationId,
  MAX_ANNOTATIONS,
  scaleTextFontRatioForCrop,
  TEXT_FONT_RATIOS,
  type AnnotationColorId,
  type AnnotationStrokeSize,
  type AnnotationTool,
  type ImageAnnotationItem,
  type MosaicShape,
  type MosaicStyle,
  type NormalizedPoint,
  type TextAnnotation,
} from './annotations';
import { fitCrop, INITIAL_IMAGE_EDIT, mirrorImageEdit, rotateImageEdit } from './crop-geometry';
import { ImageAdjustmentSlider } from './image-adjustment-slider';
import { ImageAnnotateCanvas } from './image-annotate-canvas';
import { AnnotationTextComposer, ImageAnnotationToolbar } from './image-annotation-toolbar';
import { ImageCropCanvas } from './image-crop-canvas';
import type {
  ImageCrop,
  ImageEdit,
  ImageEditGeometry,
  ImageEditorLabels,
  ImageEditorTab,
} from './image-editor.types';

type AdjustSection = 'direction' | 'perspective';
type Aspect =
  | 'free'
  | 'original'
  | 'screen'
  | 'screenLandscape'
  | '1:1'
  | '3:4'
  | '4:3'
  | '9:16'
  | '16:9';
type Snapshot = { edit: ImageEdit; aspect: Aspect };
type HistoryState = { past: Snapshot[]; present: Snapshot; future: Snapshot[] };
type TextDraft = { id?: string; position: NormalizedPoint; text: string };

const INITIAL_SNAPSHOT: Snapshot = { edit: INITIAL_IMAGE_EDIT, aspect: 'free' };
const ASPECTS: readonly Aspect[] = [
  'free',
  'original',
  'screen',
  'screenLandscape',
  '1:1',
  '3:4',
  '4:3',
  '9:16',
  '16:9',
];
const QUICK_ASPECTS: readonly Aspect[] = ['free', 'original', '1:1', '3:4', '16:9'];
const MODE_TABS = [
  { value: 'crop', Icon: CropIcon, labelKey: 'aspect' },
  { value: 'adjust', Icon: SlidersHorizontalIcon, labelKey: 'adjust' },
  { value: 'annotate', Icon: PencilIcon, labelKey: 'annotate' },
] as const;
const ROTATED_ASPECTS: Record<Aspect, Aspect> = {
  free: 'free',
  original: 'original',
  screen: 'screenLandscape',
  screenLandscape: 'screen',
  '1:1': '1:1',
  '3:4': '4:3',
  '4:3': '3:4',
  '9:16': '16:9',
  '16:9': '9:16',
};

function pushHistory(current: HistoryState, next: Snapshot): HistoryState {
  if (JSON.stringify(next) === JSON.stringify(current.present)) return current;
  return { past: [...current.past.slice(-49), current.present], present: next, future: [] };
}

function withAnnotations(
  baseEdit: ImageEdit,
  annotations: readonly ImageAnnotationItem[],
): ImageEdit {
  if (annotations.length === 0) {
    if (!baseEdit.annotations) return baseEdit;
    const { annotations: _omitted, ...rest } = baseEdit;
    return rest;
  }
  return { ...baseEdit, annotations };
}

/** Local editing, annotation, and history; the caller supplies the geometry shared with its pixel writer. */
export function ImageEditor({
  uri,
  labels,
  getGeometry,
  mode = 'edit',
  initialTab = 'crop',
  isSaving = false,
  onCancel,
  onSubmit,
  onError,
}: {
  uri: string;
  labels: ImageEditorLabels;
  getGeometry: (edit: ImageEdit, source: { width: number; height: number }) => ImageEditGeometry;
  mode?: 'edit' | 'crop';
  initialTab?: ImageEditorTab;
  isSaving?: boolean;
  onCancel: () => void;
  onSubmit: (edit: ImageEdit) => void;
  onError: () => void;
}) {
  const [sourceSize, setSourceSize] = useState<{ width: number; height: number } | null>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [history, setHistory] = useState<HistoryState>({
    past: [],
    present: INITIAL_SNAPSHOT,
    future: [],
  });
  const [preview, setPreview] = useState<ImageEdit | null>(null);
  const [tab, setTab] = useState<ImageEditorTab>(mode === 'crop' ? 'crop' : initialTab);
  const [adjustSection, setAdjustSection] = useState<AdjustSection>('direction');
  const [annotationTool, setAnnotationTool] = useState<AnnotationTool>('freehand');
  const [annotationColor, setAnnotationColor] = useState<AnnotationColorId>('red');
  const [mosaicColor, setMosaicColor] = useState<AnnotationColorId>('black');
  const [annotationStrokeSize, setAnnotationStrokeSize] = useState<AnnotationStrokeSize>('medium');
  const [mosaicStyle, setMosaicStyle] = useState<MosaicStyle>('pixelate');
  const [mosaicShape, setMosaicShape] = useState<MosaicShape>('brush');
  const [textDraft, setTextDraft] = useState<TextDraft | null>(null);
  const [isComparing, setIsComparing] = useState(false);
  const [isDraggingCrop, setIsDraggingCrop] = useState(false);
  const [isDrawingAnnotation, setIsDrawingAnnotation] = useState(false);
  const [isPreviewReady, setIsPreviewReady] = useState(true);
  const annotationSeqRef = useRef(1);
  const screen = useWindowDimensions();
  const editorSource = useMemo(
    () => (sourceSize ? { uri, width: sourceSize.width, height: sourceSize.height } : null),
    [sourceSize, uri],
  );

  const { aspect } = history.present;
  const edit = preview ?? history.present.edit;
  const annotations = edit.annotations ?? [];
  const geometry = useMemo(
    () => (sourceSize ? getGeometry(edit, sourceSize) : null),
    [edit, getGeometry, sourceSize],
  );
  const ready =
    editorSource !== null && geometry !== null && viewport.width > 0 && viewport.height > 0;
  const disabled = isSaving || !ready;
  const isInteracting = isDraggingCrop || isDrawingAnnotation;
  const compareDisabled = disabled || preview !== null || isInteracting || !isPreviewReady;
  const actionDisabled = compareDisabled || isComparing;
  const doneDisabled = actionDisabled || textDraft !== null;
  // These transforms change the frame beneath annotations and cannot preserve axis-aligned boxes.
  const adjustmentsLocked = Boolean(history.present.edit.annotations?.length);
  const dirty = JSON.stringify(edit) !== JSON.stringify(INITIAL_IMAGE_EDIT);
  const activeColor = annotationTool === 'mosaic' ? mosaicColor : annotationColor;

  const nextAnnotationId = useCallback(() => {
    const id = createAnnotationId(annotationSeqRef.current);
    annotationSeqRef.current += 1;
    return id;
  }, []);

  const aspectRatio = (nextAspect: Aspect, nextEdit: ImageEdit): number | undefined => {
    if (nextAspect === 'free' || !sourceSize) return undefined;
    if (nextAspect === 'original')
      return nextEdit.rotation % 180 === 0
        ? sourceSize.width / sourceSize.height
        : sourceSize.height / sourceSize.width;
    if (nextAspect === 'screen')
      return Math.min(screen.width, screen.height) / Math.max(screen.width, screen.height);
    if (nextAspect === 'screenLandscape')
      return Math.max(screen.width, screen.height) / Math.min(screen.width, screen.height);
    const [width, height] = nextAspect.split(':').map(Number);
    return width / height;
  };
  const constrain = (nextEdit: ImageEdit, nextAspect: Aspect, useFullBounds = false): ImageEdit => {
    if (!sourceSize) return nextEdit;
    const nextGeometry = getGeometry(nextEdit, sourceSize);
    const ratio = aspectRatio(nextAspect, nextEdit);
    return {
      ...nextEdit,
      crop: fitCrop(
        useFullBounds ? nextGeometry.bounds : nextEdit.crop,
        nextGeometry.bounds,
        ratio ? (ratio * nextGeometry.height) / nextGeometry.width : undefined,
      ),
    };
  };
  const commit = useCallback(
    (nextEdit: ImageEdit, nextAspect = aspect) => {
      setPreview(null);
      setHistory((current) => pushHistory(current, { edit: nextEdit, aspect: nextAspect }));
    },
    [aspect],
  );
  const commitEdit = useCallback((transform: (currentEdit: ImageEdit) => ImageEdit) => {
    setPreview(null);
    setHistory((current) =>
      pushHistory(current, {
        edit: transform(current.present.edit),
        aspect: current.present.aspect,
      }),
    );
  }, []);
  const stepHistory = (direction: 'undo' | 'redo') => {
    setPreview(null);
    setTextDraft(null);
    setHistory((current) => {
      if (direction === 'undo') {
        return current.past.length
          ? {
              past: current.past.slice(0, -1),
              present: current.past.at(-1)!,
              future: [current.present, ...current.future],
            }
          : current;
      }
      return current.future.length
        ? {
            past: [...current.past, current.present],
            present: current.future[0],
            future: current.future.slice(1),
          }
        : current;
    });
  };
  const commitCrop = useCallback((crop: ImageCrop) => commit({ ...edit, crop }), [commit, edit]);

  const handleAddAnnotation = useCallback(
    (item: ImageAnnotationItem) => {
      commitEdit((currentEdit) => {
        const current = currentEdit.annotations ?? [];
        if (current.length >= MAX_ANNOTATIONS) return currentEdit;
        return withAnnotations(currentEdit, [...current, item]);
      });
    },
    [commitEdit],
  );

  const handleMoveTextAnnotation = useCallback(
    (id: string, position: NormalizedPoint) => {
      commitEdit((currentEdit) => {
        const current = currentEdit.annotations ?? [];
        const next = current.map((item) =>
          item.kind === 'text' && item.id === id ? { ...item, position } : item,
        );
        return withAnnotations(currentEdit, next);
      });
    },
    [commitEdit],
  );

  const handleClearAnnotations = useCallback(() => {
    setTextDraft(null);
    commitEdit((currentEdit) => withAnnotations(currentEdit, []));
  }, [commitEdit]);

  const handleSelectColor = useCallback(
    (color: AnnotationColorId) => {
      if (annotationTool === 'mosaic') {
        setMosaicColor(color);
      } else {
        setAnnotationColor(color);
      }
    },
    [annotationTool],
  );

  const handleTapTextCanvas = useCallback((position: NormalizedPoint) => {
    setTextDraft({ position, text: '' });
  }, []);

  const handleSelectTextAnnotation = useCallback((item: TextAnnotation) => {
    setAnnotationColor(item.color);
    setTextDraft({ id: item.id, position: item.position, text: item.text });
  }, []);

  const handleConfirmTextDraft = useCallback(() => {
    if (!textDraft || !geometry) {
      setTextDraft(null);
      return;
    }
    const trimmed = textDraft.text.trim();
    if (trimmed.length === 0) {
      setTextDraft(null);
      return;
    }
    commitEdit((currentEdit) => {
      const current = currentEdit.annotations ?? [];
      const fontSize = scaleTextFontRatioForCrop(
        TEXT_FONT_RATIOS[annotationStrokeSize],
        currentEdit.crop,
        geometry.width,
        geometry.height,
      );
      if (textDraft.id) {
        const next = current.map((item) =>
          item.kind === 'text' && item.id === textDraft.id
            ? { ...item, text: trimmed, color: annotationColor, fontSize }
            : item,
        );
        return withAnnotations(currentEdit, next);
      }
      if (current.length >= MAX_ANNOTATIONS) return currentEdit;
      const nextItem: TextAnnotation = {
        id: nextAnnotationId(),
        kind: 'text',
        color: annotationColor,
        fontSize,
        position: textDraft.position,
        text: trimmed,
      };
      return withAnnotations(currentEdit, [...current, nextItem]);
    });
    setTextDraft(null);
  }, [annotationColor, annotationStrokeSize, commitEdit, geometry, nextAnnotationId, textDraft]);

  const handleDeleteTextDraft = useCallback(() => {
    if (!textDraft?.id) {
      setTextDraft(null);
      return;
    }
    const targetId = textDraft.id;
    commitEdit((currentEdit) => {
      const current = currentEdit.annotations ?? [];
      const next = current.filter((item) => item.id !== targetId);
      return withAnnotations(currentEdit, next);
    });
    setTextDraft(null);
  }, [commitEdit, textDraft]);

  const physicalRatio = aspectRatio(aspect, edit);
  const normalizedRatio =
    geometry && physicalRatio ? (physicalRatio * geometry.height) / geometry.width : undefined;
  const quickAspects = QUICK_ASPECTS.includes(aspect)
    ? QUICK_ASPECTS
    : [...QUICK_ASPECTS.slice(0, -1), aspect];
  const aspectLabel = (value: Aspect) =>
    value === 'free' || value === 'original' || value === 'screen' || value === 'screenLandscape'
      ? labels[value]
      : value;

  return (
    <View className="flex-1 bg-background">
      <View className="min-h-14 flex-row items-center gap-3 px-5">
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: isSaving }}
          disabled={isSaving}
          onPress={onCancel}
          className="min-h-11 min-w-14 justify-center active:opacity-70 disabled:opacity-40"
        >
          <Text className="text-base text-foreground">{labels.cancel}</Text>
        </Pressable>
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          className="min-w-0 flex-1 text-center text-sm font-medium text-foreground"
        >
          {labels.title}
        </Text>
        <Pressable
          accessibilityLabel={isSaving ? labels.saving : labels.done}
          accessibilityRole="button"
          accessibilityState={{ disabled: doneDisabled, busy: isSaving }}
          disabled={doneDisabled}
          className="min-h-11 min-w-14 items-end justify-center active:opacity-70 disabled:opacity-40"
          onPress={() => (mode === 'crop' || dirty ? onSubmit(edit) : onCancel())}
        >
          <Text className="text-base font-semibold text-primary">
            {isSaving ? labels.saving : labels.done}
          </Text>
        </Pressable>
      </View>

      <View className="flex-1 px-4 py-1">
        <View
          className="flex-1 items-center justify-center"
          onLayout={({ nativeEvent: { layout } }) =>
            setViewport({ width: layout.width, height: layout.height })
          }
        >
          {ready ? (
            tab === 'annotate' && mode === 'edit' ? (
              <ImageAnnotateCanvas
                key={`annotate-${uri}`}
                disabled={isSaving || isComparing || preview !== null || !isPreviewReady}
                edit={edit}
                geometry={geometry}
                source={editorSource}
                width={viewport.width}
                height={viewport.height}
                activeTool={annotationTool}
                activeColor={activeColor}
                activeStrokeSize={annotationStrokeSize}
                mosaicStyle={mosaicStyle}
                mosaicShape={mosaicShape}
                selectedTextId={textDraft?.id ?? null}
                nextAnnotationId={nextAnnotationId}
                onAddAnnotation={handleAddAnnotation}
                onMoveTextAnnotation={handleMoveTextAnnotation}
                onTapTextCanvas={handleTapTextCanvas}
                onSelectTextAnnotation={handleSelectTextAnnotation}
                onDrawingStateChange={setIsDrawingAnnotation}
                onPreviewReadyChange={setIsPreviewReady}
                onError={onError}
              />
            ) : (
              <ImageCropCanvas
                key={uri}
                disabled={isSaving || isComparing || preview !== null || !isPreviewReady}
                isDragging={isDraggingCrop}
                edit={edit}
                geometry={geometry}
                ratio={normalizedRatio}
                labels={labels}
                source={editorSource}
                width={viewport.width}
                height={viewport.height}
                onChange={commitCrop}
                onDragStateChange={setIsDraggingCrop}
                onPreviewReadyChange={setIsPreviewReady}
                onError={onError}
              />
            )
          ) : (
            <>
              <Image
                accessible={false}
                className="absolute inset-0"
                contentFit="contain"
                source={{ uri }}
                onError={onError}
                onLoad={({ source }) => {
                  if (!source.isAnimated && source.width > 0 && source.height > 0)
                    setSourceSize({ width: source.width, height: source.height });
                  else onError();
                }}
              />
              <Text accessibilityLiveRegion="polite" className="text-base text-foreground">
                {labels.loading}
              </Text>
            </>
          )}
          {isComparing ? (
            <View pointerEvents="none" className="absolute inset-0 bg-background">
              <Image
                accessible={false}
                className="h-full w-full"
                contentFit="contain"
                source={{ uri }}
                onError={onError}
              />
            </View>
          ) : null}
        </View>
      </View>

      <View className="flex-row items-center justify-between px-4">
        <View className="flex-row">
          <UtilityAction
            label={labels.undo}
            disabled={actionDisabled || history.past.length === 0}
            onPress={() => stepHistory('undo')}
          >
            <UndoIcon className="size-5 text-foreground" />
          </UtilityAction>
          <UtilityAction
            label={labels.redo}
            disabled={actionDisabled || history.future.length === 0}
            onPress={() => stepHistory('redo')}
          >
            <RedoIcon className="size-5 text-foreground" />
          </UtilityAction>
        </View>
        <View className="flex-row items-center gap-2">
          <Pressable
            accessibilityLabel={labels.compare}
            accessibilityRole="button"
            accessibilityState={{ disabled: compareDisabled, selected: isComparing }}
            disabled={compareDisabled}
            onPressIn={() => setIsComparing(true)}
            onPressOut={() => setIsComparing(false)}
            className={
              isComparing
                ? 'size-11 items-center justify-center rounded-full bg-secondary active:opacity-70 disabled:opacity-40'
                : 'size-11 items-center justify-center rounded-full active:opacity-70 disabled:opacity-40'
            }
          >
            <EyeIcon className="size-5 text-muted-foreground" />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: actionDisabled || !dirty }}
            disabled={actionDisabled || !dirty}
            onPress={() => {
              setTextDraft(null);
              commit(INITIAL_IMAGE_EDIT, 'free');
            }}
            className="min-h-11 min-w-11 items-center justify-center px-1 active:opacity-70 disabled:opacity-40"
          >
            <Text className="text-xs text-muted-foreground">{labels.reset}</Text>
          </Pressable>
        </View>
      </View>

      <View className="gap-1 px-5 py-1">
        {tab === 'crop' ? (
          <View className="flex-row items-center justify-between gap-1">
            {quickAspects.map((value) => (
              <Pressable
                key={value}
                accessibilityRole="button"
                accessibilityState={{ selected: aspect === value, disabled: actionDisabled }}
                disabled={actionDisabled}
                className={
                  aspect === value
                    ? 'min-h-11 min-w-11 shrink items-center justify-center rounded-full bg-secondary px-3 active:opacity-70 disabled:opacity-40'
                    : 'min-h-11 min-w-11 shrink items-center justify-center rounded-full px-3 active:opacity-70 disabled:opacity-40'
                }
                onPress={() => commit(constrain(edit, value, value !== 'free'), value)}
              >
                <Text
                  className={
                    aspect === value
                      ? 'text-center text-xs font-medium text-foreground'
                      : 'text-center text-xs text-muted-foreground'
                  }
                >
                  {aspectLabel(value)}
                </Text>
              </Pressable>
            ))}
            <ActionMenu
              items={
                actionDisabled
                  ? []
                  : ASPECTS.map((value) => ({
                      id: value,
                      label: aspectLabel(value),
                      checked: aspect === value,
                      disabled: actionDisabled,
                      onPress: () => commit(constrain(edit, value, value !== 'free'), value),
                    }))
              }
            >
              <Pressable
                accessibilityLabel={labels.aspectRatio}
                accessibilityRole="button"
                accessibilityState={{ disabled: actionDisabled }}
                disabled={actionDisabled}
                className="size-11 items-center justify-center rounded-full active:opacity-70 disabled:opacity-40"
              >
                <ChevronDownIcon className="size-4 text-muted-foreground" />
              </Pressable>
            </ActionMenu>
          </View>
        ) : tab === 'adjust' ? (
          <>
            <View className="flex-row items-center gap-2 pb-1">
              {(
                [
                  { value: 'direction', label: labels.direction, Icon: RotateCwIcon },
                  { value: 'perspective', label: labels.perspective, Icon: SlidersHorizontalIcon },
                ] as const
              ).map(({ value, label, Icon }) => {
                const selected = adjustSection === value;
                return (
                  <Pressable
                    key={value}
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    accessibilityState={{ selected, disabled: actionDisabled }}
                    disabled={actionDisabled}
                    onPress={() => {
                      haptics.selection();
                      setAdjustSection(value);
                    }}
                    className={
                      selected
                        ? 'min-h-11 min-w-0 flex-1 flex-row items-center justify-center gap-1 rounded-full bg-secondary px-2 active:opacity-70 disabled:opacity-40'
                        : 'min-h-11 min-w-0 flex-1 flex-row items-center justify-center gap-1 rounded-full px-2 active:opacity-70 disabled:opacity-40'
                    }
                  >
                    <Icon
                      className={
                        selected ? 'size-4 text-foreground' : 'size-4 text-muted-foreground'
                      }
                    />
                    <Text
                      className={
                        selected
                          ? 'shrink text-center text-xs font-medium text-foreground'
                          : 'shrink text-center text-xs text-muted-foreground'
                      }
                    >
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {adjustSection === 'direction' ? (
              <View className="flex-row items-center gap-2">
                <DirectionAction
                  label={labels.rotate}
                  Icon={RotateCwIcon}
                  disabled={actionDisabled}
                  onPress={() => {
                    const nextAspect = ROTATED_ASPECTS[aspect];
                    commit(constrain(rotateImageEdit(edit), nextAspect), nextAspect);
                  }}
                />
                <DirectionAction
                  label={labels.flipHorizontal}
                  Icon={FlipHorizontalIcon}
                  disabled={actionDisabled}
                  selected={edit.flipHorizontal}
                  onPress={() => commit(constrain(mirrorImageEdit(edit, 'horizontal'), aspect))}
                />
                <DirectionAction
                  label={labels.flipVertical}
                  Icon={FlipVerticalIcon}
                  disabled={actionDisabled}
                  selected={edit.flipVertical}
                  onPress={() => commit(constrain(mirrorImageEdit(edit, 'vertical'), aspect))}
                />
              </View>
            ) : null}
            {adjustmentsLocked ? (
              <Text className="text-center text-xs text-muted-foreground">
                {labels.adjustmentsLocked}
              </Text>
            ) : null}
            {(adjustSection === 'direction'
              ? (['straighten'] as const)
              : (['horizontal', 'vertical'] as const)
            ).map((field) => (
              <ImageAdjustmentSlider
                key={field}
                label={labels[field]}
                unit={field === 'straighten' ? '°' : ''}
                zeroLabel={labels.zero}
                increaseLabel={labels.increase(labels[field])}
                decreaseLabel={labels.decrease(labels[field])}
                disabled={disabled || isComparing || isDraggingCrop || adjustmentsLocked}
                accessibilityHint={adjustmentsLocked ? labels.adjustmentsLocked : undefined}
                value={edit[field]}
                onPreview={(value) => {
                  if (adjustmentsLocked) return;
                  setPreview(constrain({ ...history.present.edit, [field]: value }, aspect));
                }}
                onCommit={(value) =>
                  commitEdit((current) =>
                    current.annotations?.length
                      ? current
                      : constrain({ ...current, [field]: value }, aspect),
                  )
                }
                onCancel={() => setPreview(null)}
              />
            ))}
          </>
        ) : (
          <View className="gap-2">
            {textDraft ? (
              <AnnotationTextComposer
                value={textDraft.text}
                isEditingExisting={Boolean(textDraft.id)}
                labels={labels}
                onChangeText={(text) =>
                  setTextDraft((current) => (current ? { ...current, text } : current))
                }
                onCancel={() => setTextDraft(null)}
                onConfirm={handleConfirmTextDraft}
                onDelete={textDraft.id ? handleDeleteTextDraft : undefined}
              />
            ) : null}
            <ImageAnnotationToolbar
              activeTool={annotationTool}
              activeColor={activeColor}
              activeStrokeSize={annotationStrokeSize}
              mosaicStyle={mosaicStyle}
              mosaicShape={mosaicShape}
              hasAnnotations={annotations.length > 0}
              isEditingText={Boolean(textDraft)}
              disabled={actionDisabled}
              labels={labels}
              onSelectTool={(nextTool) => {
                setAnnotationTool(nextTool);
                if (nextTool !== 'text') setTextDraft(null);
              }}
              onSelectColor={handleSelectColor}
              onSelectStrokeSize={setAnnotationStrokeSize}
              onSelectMosaicStyle={setMosaicStyle}
              onSelectMosaicShape={setMosaicShape}
              onClearAnnotations={handleClearAnnotations}
            />
          </View>
        )}
      </View>

      {mode === 'edit' ? (
        <View
          accessibilityRole="tablist"
          className="flex-row items-center justify-evenly gap-2 px-5 py-1"
        >
          {MODE_TABS.map(({ value, Icon, labelKey }) => (
            <Pressable
              key={value}
              accessibilityRole="tab"
              accessibilityLabel={labels[labelKey]}
              accessibilityState={{ selected: tab === value, disabled: actionDisabled }}
              disabled={actionDisabled}
              className={
                tab === value
                  ? 'min-h-11 min-w-0 flex-1 flex-row items-center justify-center gap-2 rounded-full bg-secondary px-2 active:opacity-70 disabled:opacity-40'
                  : 'min-h-11 min-w-0 flex-1 flex-row items-center justify-center gap-2 rounded-full px-2 active:opacity-70 disabled:opacity-40'
              }
              onPress={() => {
                haptics.selection();
                setTextDraft(null);
                setTab(value);
              }}
            >
              <Icon
                className={
                  tab === value ? 'size-5 text-foreground' : 'size-5 text-muted-foreground'
                }
              />
              <Text
                className={
                  tab === value
                    ? 'shrink text-center text-xs font-medium text-foreground'
                    : 'shrink text-center text-xs text-muted-foreground'
                }
              >
                {labels[labelKey]}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {textDraft ? <EditorKeyboardSpacer /> : null}
    </View>
  );
}

function EditorKeyboardSpacer() {
  const { bottom } = useSafeAreaInsets();
  return <KeyboardSpacer bottomInset={bottom} testID="image-editor-keyboard-spacer" />;
}

function DirectionAction({
  label,
  Icon,
  disabled,
  selected,
  onPress,
}: {
  label: string;
  Icon: LucideIconComponent;
  disabled: boolean;
  selected?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      className={
        selected
          ? 'min-h-11 min-w-0 flex-1 flex-row items-center justify-center gap-1 rounded-full bg-secondary px-2 active:opacity-70 disabled:opacity-40'
          : 'min-h-11 min-w-0 flex-1 flex-row items-center justify-center gap-1 rounded-full px-2 active:opacity-70 disabled:opacity-40'
      }
    >
      <Icon className="size-5 text-foreground" />
      <Text className="shrink text-center text-xs text-foreground">{label}</Text>
    </Pressable>
  );
}

function UtilityAction({
  label,
  disabled,
  onPress,
  children,
}: {
  label: string;
  disabled: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className="size-11 items-center justify-center rounded-full active:opacity-70 disabled:opacity-40"
    >
      {children}
    </Pressable>
  );
}

export type {
  AnnotationColorId,
  AnnotationStrokeSize,
  AnnotationTool,
  ArrowAnnotation,
  FreehandAnnotation,
  ImageAnnotationItem,
  MosaicAnnotation,
  MosaicBrushAnnotation,
  MosaicRectAnnotation,
  MosaicShape,
  MosaicStyle,
  NormalizedPoint,
  NormalizedRect,
  RectAnnotation,
  TextAnnotation,
} from './annotations';
export type {
  ImageCrop,
  ImageEdit,
  ImageEditGeometry,
  ImageEditorLabels,
  ImageEditorTab,
} from './image-editor.types';
