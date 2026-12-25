import type { PropsWithChildren } from 'react';
import { StyleSheet, type StyleProp, View, type ViewStyle } from 'react-native';

import { MESSAGE_ROW_HORIZONTAL_PADDING, MESSAGE_ROW_VERTICAL_PADDING } from '../list-metrics';
import type { TranscriptItem, TranscriptListOptions } from '../types';

export function Row({
  role,
  children,
  insets,
}: PropsWithChildren<{
  role: TranscriptItem['role'];
  insets: TranscriptListOptions['rowInsets'];
}>) {
  return (
    <View
      style={
        insets && role !== 'system'
          ? { paddingHorizontal: insets.horizontal, paddingVertical: insets[role] }
          : messageRowStyles[role]
      }
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  assistant: {
    paddingVertical: MESSAGE_ROW_VERTICAL_PADDING.assistant,
  },
  root: {
    paddingHorizontal: MESSAGE_ROW_HORIZONTAL_PADDING,
  },
  user: {
    paddingVertical: MESSAGE_ROW_VERTICAL_PADDING.user,
  },
});

const messageRowStyles = {
  assistant: [styles.root, styles.assistant],
  system: undefined,
  user: [styles.root, styles.user],
} satisfies Record<TranscriptItem['role'], StyleProp<ViewStyle>>;
