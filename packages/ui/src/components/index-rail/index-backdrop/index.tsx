import { Surface } from '@ui/components/surface';
import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';

type IndexBackdropProps = {
  children?: ReactNode;
  variant: 'rail' | 'preview';
};

/**
 * The picker index and its identity preview float over the enclosing `ProgressiveBlur.Scope`,
 * rendering native Liquid Glass on iOS 26+ and GPU AGSL glass on Android API 31+.
 */
export function IndexBackdrop({ children, variant }: IndexBackdropProps) {
  if (variant === 'preview') {
    return (
      <Surface className="shadow-none" shape="card" tone="popover-tinted">
        {children}
      </Surface>
    );
  }

  return <Surface shape="pill" style={StyleSheet.absoluteFill} tone="chrome" />;
}
