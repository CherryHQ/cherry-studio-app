import { StyleSheet, View } from 'react-native';

import { Surface } from '../surface';

type IndexBackdropProps = {
  variant: 'rail' | 'preview';
};

/**
 * The picker index and its identity preview float over the enclosing `ProgressiveBlur.Scope`,
 * rendering native Liquid Glass on iOS 26+ and GPU AGSL glass on Android API 31+.
 */
export function IndexBackdrop({ variant }: IndexBackdropProps) {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Surface
        className={
          variant === 'rail'
            ? 'border-border/50 bg-card/65 dark:bg-card/70'
            : 'border-border-subtle bg-popover/85 dark:bg-popover/80'
        }
        shape={variant === 'rail' ? 'pill' : 'card'}
        style={StyleSheet.absoluteFill}
        tone={variant === 'rail' ? 'chrome' : 'popover'}
      />
    </View>
  );
}
