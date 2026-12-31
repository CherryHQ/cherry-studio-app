import { BackgroundPressExclusion } from '@ui/components/background-press';
import { InfoPopover } from '@ui/components/info-popover';
import { Inline } from '@ui/layout/content-stack';
import { type ReactNode, useState } from 'react';
import { Text, View } from 'react-native';

// Keeps the model icon on the line of the name's last character.
const WORD_JOINER = '\u2060';
/**
 * The agent's name always shows in full and wraps rather than truncating. The
 * model gives way first: its name shows only when it fits whole on the name's
 * line, and otherwise its icon alone trails the name. Tapping the header names
 * the model either way.
 */

export function MessageAuthor({
  avatar,
  name,
  secondary,
  isSelecting,
  testID,
}: {
  avatar: ReactNode;
  name: string;
  secondary?: { text: string; icon: ReactNode; accessibilityLabel: string };
  isSelecting: boolean;
  testID?: string;
}) {
  const [isNameWrapped, setIsNameWrapped] = useState(false);
  const header = (
    <Inline align="start" gap="compact" size="fullWidth">
      {avatar}
      {/* Centres the first line on the avatar. A model name that does not fit wraps onto a
          zero-height line below the name, which this row clips away. */}
      <View className="mt-0.5 min-w-0 flex-1 flex-row flex-wrap gap-x-1 overflow-hidden">
        <Text
          className={
            isSelecting
              ? 'min-w-0 shrink font-medium text-foreground text-sm'
              : 'min-w-0 shrink font-semibold text-foreground text-sm'
          }
          onTextLayout={
            secondary ? (event) => setIsNameWrapped(event.nativeEvent.lines.length > 1) : undefined
          }
        >
          {name}
          {secondary ? (
            <>
              {WORD_JOINER}
              {/* An inline view rests on the baseline; per-platform offsets centre it on the
                  glyphs. */}
              <View className="translate-y-px pl-1.5 android:translate-y-[3px]">
                {secondary.icon}
              </View>
            </>
          ) : null}
        </Text>
        {/* A wrapped name leaves no line to share, even where its first line has room. Text
            measures no taller than its parent, so a hidden copy sizes the slot and the shown
            copy floats free of it. */}
        {secondary && !isNameWrapped ? (
          <View className="h-0">
            <Text className="text-sm opacity-0">{secondary.text}</Text>
            <Text className="absolute top-0 left-0 text-foreground-tertiary text-sm">
              {secondary.text}
            </Text>
          </View>
        ) : null}
      </View>
    </Inline>
  );

  if (!secondary || isSelecting) return header;
  return (
    <BackgroundPressExclusion>
      <InfoPopover
        accessibilityLabel={secondary.accessibilityLabel}
        testID={testID}
        text={secondary.text}
      >
        {header}
      </InfoPopover>
    </BackgroundPressExclusion>
  );
}
