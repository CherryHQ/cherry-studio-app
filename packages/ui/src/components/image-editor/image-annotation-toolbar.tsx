import ArrowUpIcon from '@cherrystudio/app-icons/icons/arrow-up';
import CheckIcon from '@cherrystudio/app-icons/icons/check';
import EyeOffIcon from '@cherrystudio/app-icons/icons/eye-off';
import PaintbrushIcon from '@cherrystudio/app-icons/icons/paintbrush';
import SquareIcon from '@cherrystudio/app-icons/icons/square';
import Trash2Icon from '@cherrystudio/app-icons/icons/trash-2';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { Pressable, Text, TextInput, View } from 'react-native';

import { haptics } from '../../haptics';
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
} from './annotations';
import type { ImageEditorLabels } from './image-editor.types';

const STROKE_DOT_CLASSES: Readonly<Record<AnnotationStrokeSize, string>> = {
  thin: 'size-1.5',
  medium: 'size-2.5',
  thick: 'size-3.5',
};

function colorLabel(color: AnnotationColorId, labels: ImageEditorLabels): string {
  switch (color) {
    case 'red':
      return labels.colorRed;
    case 'yellow':
      return labels.colorYellow;
    case 'white':
      return labels.colorWhite;
    case 'black':
      return labels.colorBlack;
  }
}

function strokeSizeLabel(size: AnnotationStrokeSize, labels: ImageEditorLabels): string {
  switch (size) {
    case 'thin':
      return labels.strokeThin;
    case 'medium':
      return labels.strokeMedium;
    case 'thick':
      return labels.strokeThick;
  }
}

/** Darkroom annotation toolbar: 5 tools, 4-color palette, 3 widths, mosaic modes, and clear action. */
export function ImageAnnotationToolbar({
  activeTool,
  activeColor,
  activeStrokeSize,
  mosaicStyle,
  mosaicShape,
  hasAnnotations,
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
  disabled: boolean;
  labels: ImageEditorLabels;
  onSelectTool: (tool: AnnotationTool) => void;
  onSelectColor: (color: AnnotationColorId) => void;
  onSelectStrokeSize: (size: AnnotationStrokeSize) => void;
  onSelectMosaicStyle: (style: MosaicStyle) => void;
  onSelectMosaicShape: (shape: MosaicShape) => void;
  onClearAnnotations: () => void;
}) {
  const toolItems: readonly { value: AnnotationTool; label: string }[] = [
    { value: 'freehand', label: labels.toolFreehand },
    { value: 'arrow', label: labels.toolArrow },
    { value: 'rect', label: labels.toolRect },
    { value: 'mosaic', label: labels.toolMosaic },
    { value: 'text', label: labels.toolText },
  ];

  const showPalette = activeTool !== 'mosaic' || mosaicStyle === 'solid';

  return (
    <View className="gap-1.5">
      <View className="flex-row items-center justify-between gap-1">
        <View className="flex-1 flex-row items-center gap-1">
          {toolItems.map(({ value, label }) => {
            const selected = activeTool === value;
            return (
              <Pressable
                key={value}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ selected, disabled }}
                disabled={disabled}
                onPress={() => {
                  haptics.selection();
                  onSelectTool(value);
                }}
                className={
                  selected
                    ? 'min-h-11 min-w-0 flex-1 items-center justify-center rounded-xl bg-secondary px-1 active:opacity-70 disabled:opacity-40'
                    : 'min-h-11 min-w-0 flex-1 items-center justify-center rounded-xl px-1 active:opacity-70 disabled:opacity-40'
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
          className="size-11 items-center justify-center rounded-xl active:opacity-70 disabled:opacity-40"
        >
          <Trash2Icon className="size-5 text-muted-foreground" />
        </Pressable>
      </View>

      {activeTool === 'mosaic' ? (
        <View className="flex-row items-center justify-between gap-2">
          <View className="flex-row items-center gap-1">
            {(
              [
                { value: 'pixelate', label: labels.mosaicPixelate },
                { value: 'solid', label: labels.mosaicSolid },
              ] as const
            ).map(({ value, label }) => {
              const selected = mosaicStyle === value;
              return (
                <Pressable
                  key={value}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  accessibilityState={{ selected, disabled }}
                  disabled={disabled}
                  onPress={() => {
                    haptics.selection();
                    onSelectMosaicStyle(value);
                  }}
                  className={
                    selected
                      ? 'min-h-11 items-center justify-center rounded-xl bg-secondary px-2.5 active:opacity-70 disabled:opacity-40'
                      : 'min-h-11 items-center justify-center rounded-xl px-2.5 active:opacity-70 disabled:opacity-40'
                  }
                >
                  <Text
                    className={
                      selected
                        ? 'text-xs font-medium text-foreground'
                        : 'text-xs text-muted-foreground'
                    }
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View className="flex-row items-center gap-1">
            {(
              [
                { value: 'brush', label: labels.mosaicBrush },
                { value: 'rect', label: labels.mosaicRect },
              ] as const
            ).map(({ value, label }) => {
              const selected = mosaicShape === value;
              return (
                <Pressable
                  key={value}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  accessibilityState={{ selected, disabled }}
                  disabled={disabled}
                  onPress={() => {
                    haptics.selection();
                    onSelectMosaicShape(value);
                  }}
                  className={
                    selected
                      ? 'min-h-11 items-center justify-center rounded-xl bg-secondary px-2.5 active:opacity-70 disabled:opacity-40'
                      : 'min-h-11 items-center justify-center rounded-xl px-2.5 active:opacity-70 disabled:opacity-40'
                  }
                >
                  <Text
                    className={
                      selected
                        ? 'text-xs font-medium text-foreground'
                        : 'text-xs text-muted-foreground'
                    }
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}

      <View className="flex-row items-center justify-between gap-2">
        {showPalette ? (
          <View className="flex-row items-center gap-1">
            {ANNOTATION_COLOR_IDS.map((colorId) => {
              const entry = ANNOTATION_COLOR_PALETTE[colorId];
              const selected = activeColor === colorId;
              return (
                <Pressable
                  key={colorId}
                  accessibilityRole="button"
                  accessibilityLabel={colorLabel(colorId, labels)}
                  accessibilityState={{ selected, disabled }}
                  disabled={disabled}
                  onPress={() => {
                    haptics.selection();
                    onSelectColor(colorId);
                  }}
                  className="size-11 items-center justify-center rounded-full active:opacity-70 disabled:opacity-40"
                >
                  <View
                    className={
                      selected
                        ? 'size-7 items-center justify-center rounded-full border-2 border-foreground p-0.5'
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
        ) : (
          <Text numberOfLines={1} className="min-w-0 flex-1 text-xs text-muted-foreground">
            {labels.mosaicPixelate}
          </Text>
        )}

        <View className="flex-row items-center gap-1">
          {ANNOTATION_STROKE_SIZES.map((size) => {
            const selected = activeStrokeSize === size;
            return (
              <Pressable
                key={size}
                accessibilityRole="button"
                accessibilityLabel={strokeSizeLabel(size, labels)}
                accessibilityState={{ selected, disabled }}
                disabled={disabled}
                onPress={() => {
                  haptics.selection();
                  onSelectStrokeSize(size);
                }}
                className={
                  selected
                    ? 'size-11 items-center justify-center rounded-xl bg-secondary active:opacity-70 disabled:opacity-40'
                    : 'size-11 items-center justify-center rounded-xl active:opacity-70 disabled:opacity-40'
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

      {activeTool === 'text' ? (
        <Text className="text-center text-xs text-muted-foreground">{labels.textHint}</Text>
      ) : null}
    </View>
  );
}

/** Inline darkroom text label input bar for placing or editing a short annotation label. */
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
    <View className="gap-2 rounded-2xl border border-border bg-popover p-2.5">
      <View className="flex-row items-center gap-2">
        <TextInput
          autoFocus
          accessibilityLabel={isEditingExisting ? labels.textEdit : labels.toolText}
          className="min-h-11 flex-1 rounded-xl bg-secondary px-3 text-sm text-foreground"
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
            className="size-11 items-center justify-center rounded-xl active:opacity-70"
          >
            <Trash2Icon className="size-5 text-destructive" />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={labels.cancel}
          onPress={onCancel}
          className="size-11 items-center justify-center rounded-xl active:opacity-70"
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
          className="size-11 items-center justify-center rounded-xl bg-primary active:opacity-70 disabled:opacity-40"
        >
          <CheckIcon className="size-5 text-primary-foreground" />
        </Pressable>
      </View>
    </View>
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
