import {
  type NativeCherryMenuRef,
  NativeCherryMenuView,
} from '@ui/components/menu/use-native-menu';
import { useCallback, useMemo } from 'react';
import { Platform } from 'react-native';
import { callback } from 'react-native-nitro-modules';

export type AndroidLongPressConfig = {
  maxDistance: number;
  minDuration: number;
};

const EMPTY_NATIVE_ITEMS: [] = [];
const IGNORE_NATIVE_ACTION = callback(() => {});
const PROBE_STYLE = { height: 0, position: 'absolute', width: 0 } as const;

/**
 * Single hidden Android probe reading system `ViewConfiguration` long-press
 * timing and touch slop once for a shared list menu host.
 */
export function AndroidLongPressConfigProbe({
  onMeasure,
}: {
  onMeasure: (config: AndroidLongPressConfig) => void;
}) {
  const handleView = useCallback(
    (view: NativeCherryMenuRef) => {
      onMeasure({
        maxDistance: view.getLongPressMaxDistance(),
        minDuration: view.getLongPressMinDuration(),
      });
    },
    [onMeasure],
  );
  const probeRef = useMemo(() => callback(handleView), [handleView]);

  if (Platform.OS !== 'android') {
    return null;
  }

  return (
    <NativeCherryMenuView
      hybridRef={probeRef}
      items={EMPTY_NATIVE_ITEMS}
      onAction={IGNORE_NATIVE_ACTION}
      pointerEvents="none"
      style={PROBE_STYLE}
      trigger="longPress"
    />
  );
}
