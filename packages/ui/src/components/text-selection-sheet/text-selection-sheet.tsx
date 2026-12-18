import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import MessageSquareTextIcon from '@cherrystudio/app-icons/icons/message-square-text';
import { useCallback, useState } from 'react';
import { Platform, ScrollView, Text, TextInput, type TextInputProps, View } from 'react-native';
import { useCSSVariable } from 'uniwind';

import { resolveTypographyScale, type TypographySizeStep } from '../../utils/typography-scale';
import { BottomSheet } from '../bottom-sheet';
import { Button } from '../button';
import { Glyph } from '../typography/glyph';

export type TextSelectionSheetLabels = {
  close: string;
  copy: string;
  copySelection?: string;
  hint: string;
  quote?: string;
  quoteSelection?: string;
  selectedHint?: (count: number) => string;
  title: string;
};

export type TextSelectionSheetProps = {
  fontSizeStep?: TypographySizeStep;
  labels: TextSelectionSheetLabels;
  onClose: () => void;
  onClosed?: () => void;
  onCopy: (text: string) => void;
  onQuote?: (text: string) => void;
  open: boolean;
  testID?: string;
  text: string;
};

type SelectionRange = { end: number; start: number };
type SelectionChangeEvent = Parameters<NonNullable<TextInputProps['onSelectionChange']>>[0];
const EMPTY_SELECTION: SelectionRange = { end: 0, start: 0 };

/**
 * Isolated free-selection surface decoupled from the transcript scroll and drawer pan.
 * Renders the full message text continuously so native selection spans paragraphs cleanly.
 */
export function TextSelectionSheet({
  fontSizeStep = 0,
  labels,
  onClose,
  onClosed,
  onCopy,
  onQuote,
  open,
  testID = 'text-selection-sheet',
  text,
}: TextSelectionSheetProps) {
  const [selectionState, setSelectionState] = useState<{
    open: boolean;
    range: SelectionRange;
    text: string;
  }>({ open, range: EMPTY_SELECTION, text });

  if (selectionState.open !== open || selectionState.text !== text) {
    setSelectionState({ open, range: EMPTY_SELECTION, text });
  }

  const range = selectionState.range;
  const rawSelection = range.end > range.start ? text.slice(range.start, range.end) : '';
  const hasSelection = rawSelection.length > 0;
  const targetText = hasSelection ? rawSelection : text;
  const scale = resolveTypographyScale(fontSizeStep).base;
  const textStyle = { fontSize: scale.fontSize, lineHeight: scale.lineHeight + 4 };
  const [selectionTint, selectionHighlight, selectionFallback] = useCSSVariable([
    '--color-muted-foreground',
    '--color-selection-highlight',
    '--color-secondary',
  ]);
  const rawSelectionColor =
    Platform.OS === 'android'
      ? selectionHighlight
      : Platform.OS === 'ios'
        ? selectionTint
        : selectionFallback;
  const selectionColor = typeof rawSelectionColor === 'string' ? rawSelectionColor : undefined;

  const handleSelectionChange = useCallback(
    (event: SelectionChangeEvent) => {
      const { start, end } = event.nativeEvent.selection;
      const clampedStart = Math.max(0, Math.min(text.length, start));
      const clampedEnd = Math.max(clampedStart, Math.min(text.length, end));
      setSelectionState((current) =>
        current.range.start === clampedStart && current.range.end === clampedEnd
          ? current
          : { ...current, range: { end: clampedEnd, start: clampedStart } },
      );
    },
    [text.length],
  );

  const handleCopy = () => {
    if (!targetText.trim()) return;
    onCopy(targetText);
  };

  const handleQuote = () => {
    if (!onQuote || !targetText.trim()) return;
    onQuote(targetText);
  };

  const copyLabel = hasSelection && labels.copySelection ? labels.copySelection : labels.copy;
  const quoteLabel =
    hasSelection && labels.quoteSelection ? labels.quoteSelection : (labels.quote ?? '');
  const hintLabel =
    hasSelection && labels.selectedHint ? labels.selectedHint(rawSelection.length) : labels.hint;

  return (
    <BottomSheet
      closeAction={{ accessibilityLabel: labels.close }}
      footer={
        <View className="flex-row items-center gap-2.5">
          {onQuote ? (
            <View className="flex-1">
              <Button
                disabled={!targetText.trim()}
                haptic="light"
                icon={<Glyph icon={MessageSquareTextIcon} size="inherit" />}
                onPress={handleQuote}
                size="default"
                testID={`${testID}-quote`}
                variant="secondary"
              >
                <Button.Label numberOfLines={1}>{quoteLabel}</Button.Label>
              </Button>
            </View>
          ) : null}
          <View className="flex-1">
            <Button
              disabled={!targetText.trim()}
              haptic="light"
              icon={<Glyph icon={CopyIcon} size="inherit" />}
              onPress={handleCopy}
              size="default"
              testID={`${testID}-copy`}
              variant="default"
            >
              <Button.Label numberOfLines={1}>{copyLabel}</Button.Label>
            </Button>
          </View>
        </View>
      }
      onClose={onClose}
      onClosed={onClosed}
      open={open}
      size="large"
      testID={testID}
      title={labels.title}
    >
      <View className="border-b border-border-subtle px-5 py-2">
        <Text className="text-muted-foreground text-xs" testID={`${testID}-hint`}>
          {hintLabel}
        </Text>
      </View>
      <ScrollView
        className="flex-1"
        contentContainerClassName="px-5 pt-4 pb-8"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator
      >
        {Platform.OS === 'ios' || Platform.OS === 'android' ? (
          <TextInput
            accessibilityLabel={labels.title}
            autoCorrect={false}
            className="p-0 text-foreground"
            // Android disables focus and selection events with editable=false. Keep the
            // original text controlled and suppress the keyboard independently.
            editable={Platform.OS === 'android'}
            multiline
            onSelectionChange={handleSelectionChange}
            scrollEnabled={false}
            selectionColor={selectionColor}
            showSoftInputOnFocus={false}
            style={textStyle}
            testID={`${testID}-content`}
            value={text}
          />
        ) : (
          <Text
            className="text-foreground"
            selectable
            selectionColor={selectionColor}
            style={textStyle}
            testID={`${testID}-content`}
          >
            {text}
          </Text>
        )}
      </ScrollView>
    </BottomSheet>
  );
}
