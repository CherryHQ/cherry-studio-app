import ArrowUpIcon from '@cherrystudio/app-icons/icons/arrow-up';
import CheckIcon from '@cherrystudio/app-icons/icons/check';
import EyeOffIcon from '@cherrystudio/app-icons/icons/eye-off';
import PaintbrushIcon from '@cherrystudio/app-icons/icons/paintbrush';
import SquareIcon from '@cherrystudio/app-icons/icons/square';
import Trash2Icon from '@cherrystudio/app-icons/icons/trash-2';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { Pressable, Text, TextInput, View } from 'react-native';

import { haptics } from '../../../haptics';
import {
  ANNOTATION_COLOR_IDS,
  ANNOTATION_COLOR_PALETTE,
  ANNOTATION_STROKE_SIZES,
  MAX_TEXT_ANNOTATION_LENGTH,
  type AnnotationColorId,
  type AnnotationStrokeSize,
  type AnnotationTool,
  type MosaicShape,
  type MosaicStyle,
} from '../annotations';
import type { ImageEditorLabels } from '../image-editor.types';

const TOOL_ITEMS: readonly {
  value: AnnotationTool;
  labelKey: 'toolFreehand' | 'toolArrow' | 'toolRect' | 'toolMosaic' | 'toolText';
}[] = [
  { value: 'freehand', labelKey: 'toolFreehand' },
  { value: 'arrow', labelKey: 'toolArrow' },
  { value: 'rect', labelKey: 'toolRect' },
  { value: 'mosaic', labelKey: 'toolMosaic' },
  { value: 'text', labelKey: 'toolText' },
];

const COLOR_LABEL_KEYS: Readonly<
  Record<AnnotationColorId, 'colorRed' | 'colorYellow' | 'colorWhite' | 'colorBlack'>
> = {
  red: 'colorRed',
  yellow: 'colorYellow',
  white: 'colorWhite',
  black: 'colorBlack',
};

const STROKE_LABEL_KEYS: Readonly<
  Record<AnnotationStrokeSize, 'strokeThin' | 'strokeMedium' | 'strokeThick'>
> = {
  thin: 'strokeThin',
  medium: 'strokeMedium',
  thick: 'strokeThick',
};

const STROKE_DOT_CLASSES: Readonly<Record<AnnotationStrokeSize, string>> = {
  thin: 'size-1',
  medium: 'size-2',
  thick: 'size-3',
};

/** Darkroom annotation toolbar: 5 tools, conditional mosaic modes, 4-color palette, and 3 widths. */
export function ImageAnnotationToolbar({
  activeTool,
  activeColor,
  activeStrokeSize,
  mosaicStyle,
  mosaicShape,
  hasAnnotations,
  isEditingText = false,
  disabled,
  labels,
  onSelectTool,
  onSelectColor,
  onSelectStrokeSize,
  onSelectMosaicStyle,
  onSelectMosaicShape,
  onClearAnnotations,
}: {
  activeTool: AnnotationTool;
  activeColor: AnnotationColorId;
  activeStrokeSize: AnnotationStrokeSize;
  mosaicStyle: MosaicStyle;
  mosaicShape: MosaicShape;
  hasAnnotations: boolean;
  isEditingText?: boolean;
  disabled: boolean;
  labels: ImageEditorLabels;
  onSelectTool: (tool: AnnotationTool) => void;
  onSelectColor: (color: AnnotationColorId) => void;
  onSelectStrokeSize: (size: AnnotationStrokeSize) => void;
  onSelectMosaicStyle: (style: MosaicStyle) => void;
  onSelectMosaicShape: (shape: MosaicShape) => void;
  onClearAnnotations: () => void;
}) {
  const showPalette = activeTool !== 'mosaic' || mosaicStyle === 'solid';

  return (
    <View className="gap-2">
      <View className="flex-row items-center gap-1">
        <View className="flex-1 flex-row items-center gap-1">
          {TOOL_ITEMS.map(({ value, labelKey }) => {
            const selected = activeTool === value;
            return (
              <Pressable
                key={value}
                accessibilityRole="button"
                accessibilityLabel={labels[labelKey]}
                accessibilityState={{ selected, disabled }}
                disabled={disabled}
                onPress={() => {
                  haptics.selection();
                  onSelectTool(value);
                }}
                className={
                  selected
                    ? 'min-h-11 min-w-0 flex-1 items-center justify-center rounded-full bg-secondary px-1 active:opacity-70 disabled:opacity-40'
                    : 'min-h-11 min-w-0 flex-1 items-center justify-center rounded-full px-1 active:opacity-70 disabled:opacity-40'
                }
              >
                <ToolGlyph tool={value} selected={selected} />
              </Pressable>
            );
          })}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={labels.clearAnnotations}
          accessibilityState={{ disabled: disabled || !hasAnnotations }}
          disabled={disabled || !hasAnnotations}
          onPress={() => {
            haptics.light();
            onClearAnnotations();
          }}
          className="size-11 items-center justify-center rounded-full active:opacity-70 disabled:opacity-40"
        >
          <Trash2Icon className="size-5 text-muted-foreground" />
        </Pressable>
      </View>

      {activeTool === 'mosaic' ? (
        <View className="flex-row items-center justify-between gap-2">
          <View className="flex-row items-center gap-1">
            <SegmentPill
              label={labels.mosaicPixelate}
              selected={mosaicStyle === 'pixelate'}
              disabled={disabled}
              onPress={() => onSelectMosaicStyle('pixelate')}
            />
            <SegmentPill
              label={labels.mosaicSolid}
              selected={mosaicStyle === 'solid'}
              disabled={disabled}
              onPress={() => onSelectMosaicStyle('solid')}
            />
          </View>
          <View className="flex-row items-center gap-1">
            <SegmentPill
              label={labels.mosaicBrush}
              selected={mosaicShape === 'brush'}
              disabled={disabled}
              onPress={() => onSelectMosaicShape('brush')}
            />
            <SegmentPill
              label={labels.mosaicRect}
              selected={mosaicShape === 'rect'}
              disabled={disabled}
              onPress={() => onSelectMosaicShape('rect')}
            />
          </View>
        </View>
      ) : null}

      <View
        className={
          showPalette
            ? 'flex-row items-center justify-between gap-2'
            : 'flex-row items-center justify-end gap-2'
        }
      >
        {showPalette ? (
          <View className="flex-row items-center gap-1">
            {ANNOTATION_COLOR_IDS.map((colorId) => {
              const entry = ANNOTATION_COLOR_PALETTE[colorId];
              const selected = activeColor === colorId;
              return (
                <Pressable
                  key={colorId}
                  accessibilityRole="button"
                  accessibilityLabel={labels[COLOR_LABEL_KEYS[colorId]]}
                  accessibilityState={{ selected, disabled }}
                  disabled={disabled}
                  onPress={() => {
                    haptics.selection();
                    onSelectColor(colorId);
                  }}
                  className="size-11 items-center justify-center rounded-full active:opacity-70 disabled:opacity-40"
                >
                  <View
                    collapsable={false}
                    className={
                      selected
                        ? 'size-8 items-center justify-center rounded-full border-2 border-foreground p-1'
                        : 'size-6 items-center justify-center rounded-full'
                    }
                  >
                    <View
                      className="h-full w-full items-center justify-center rounded-full border border-border-strong"
                      style={{ backgroundColor: entry.ink }}
                    >
                      {selected ? <CheckIcon size={12} color={entry.swatchCheckInk} /> : null}
                    </View>
                  </View>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        <View className="flex-row items-center gap-1">
          {ANNOTATION_STROKE_SIZES.map((size) => {
            const selected = activeStrokeSize === size;
            return (
              <Pressable
                key={size}
                accessibilityRole="button"
                accessibilityLabel={labels[STROKE_LABEL_KEYS[size]]}
                accessibilityState={{ selected, disabled }}
                disabled={disabled}
                onPress={() => {
                  haptics.selection();
                  onSelectStrokeSize(size);
                }}
                className={
                  selected
                    ? 'size-11 items-center justify-center rounded-full bg-secondary active:opacity-70 disabled:opacity-40'
                    : 'size-11 items-center justify-center rounded-full active:opacity-70 disabled:opacity-40'
                }
              >
                <View
                  className={`rounded-full ${STROKE_DOT_CLASSES[size]} ${
                    selected ? 'bg-foreground' : 'bg-muted-foreground'
                  }`}
                />
              </Pressable>
            );
          })}
        </View>
      </View>

      {activeTool === 'text' && !isEditingText ? (
        <Text className="text-center text-xs text-muted-foreground">{labels.textHint}</Text>
      ) : null}
    </View>
  );
}

/** Inline darkroom capsule input bar for placing or editing a short annotation label. */
export function AnnotationTextComposer({
  value,
  isEditingExisting,
  labels,
  onChangeText,
  onCancel,
  onConfirm,
  onDelete,
}: {
  value: string;
  isEditingExisting: boolean;
  labels: ImageEditorLabels;
  onChangeText: (text: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
  onDelete?: () => void;
}) {
  const canConfirm = value.trim().length > 0;
  return (
    <View className="flex-row items-center gap-1 rounded-2xl bg-secondary p-2">
      <TextInput
        autoFocus
        accessibilityLabel={isEditingExisting ? labels.textEdit : labels.toolText}
        className="min-h-11 flex-1 px-2 text-sm text-foreground"
        maxLength={MAX_TEXT_ANNOTATION_LENGTH}
        placeholder={labels.textPlaceholder}
        placeholderTextColorClassName="accent-muted-foreground"
        returnKeyType="done"
        value={value}
        onChangeText={onChangeText}
        onSubmitEditing={() => {
          if (canConfirm) onConfirm();
        }}
      />
      {isEditingExisting && onDelete ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={labels.textDelete}
          onPress={() => {
            haptics.light();
            onDelete();
          }}
          className="size-11 items-center justify-center rounded-full active:opacity-70"
        >
          <Trash2Icon className="size-5 text-destructive" />
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={labels.cancel}
        onPress={onCancel}
        className="size-11 items-center justify-center rounded-full active:opacity-70"
      >
        <XIcon className="size-5 text-muted-foreground" />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={labels.confirm}
        accessibilityState={{ disabled: !canConfirm }}
        disabled={!canConfirm}
        onPress={() => {
          haptics.selection();
          onConfirm();
        }}
        className="size-11 items-center justify-center rounded-full bg-foreground active:opacity-70 disabled:opacity-40"
      >
        <CheckIcon className="size-5 text-background" />
      </Pressable>
    </View>
  );
}

function SegmentPill({
  label,
  selected,
  disabled,
  onPress,
}: {
  label: string;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      className={
        selected
          ? 'min-h-11 items-center justify-center rounded-full bg-secondary px-3 active:opacity-70 disabled:opacity-40'
          : 'min-h-11 items-center justify-center rounded-full px-3 active:opacity-70 disabled:opacity-40'
      }
    >
      <Text
        className={
          selected ? 'text-xs font-medium text-foreground' : 'text-xs text-muted-foreground'
        }
      >
        {label}
      </Text>
    </Pressable>
  );
}

function ToolGlyph({ tool, selected }: { tool: AnnotationTool; selected: boolean }) {
  const iconClass = selected ? 'size-5 text-foreground' : 'size-5 text-muted-foreground';
  switch (tool) {
    case 'freehand':
      return <PaintbrushIcon className={iconClass} />;
    case 'arrow':
      return (
        <View className="rotate-45">
          <ArrowUpIcon className={iconClass} />
        </View>
      );
    case 'rect':
      return <SquareIcon className={iconClass} />;
    case 'mosaic':
      return <EyeOffIcon className={iconClass} />;
    case 'text':
      return (
        <Text
          className={
            selected
              ? 'text-sm font-semibold text-foreground'
              : 'text-sm font-semibold text-muted-foreground'
          }
        >
          Aa
        </Text>
      );
  }
}
