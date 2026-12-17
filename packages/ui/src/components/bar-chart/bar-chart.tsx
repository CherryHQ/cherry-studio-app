import { use, useLayoutEffect, useMemo } from 'react';
import { Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';

import { DRAG_SLOP } from '../../utils/drag-slop';
import { ZoomGestureContext } from '../fullscreen-content-viewer/zoom-gesture-context';
import { barColors } from './series';
import { useMeasuredWidth } from './use-measured-width';

export type BarChartPoint = {
  key: string;
  label: string;
  /** Nonnegative magnitude. Null distinguishes a gap from a measured zero. */
  value: number | null;
  /** Stacked top to bottom. Each color identifies one series in the stack. */
  segments?: readonly { color: keyof typeof barColors; value: number }[];
};

export type BarChartProps = {
  points: readonly BarChartPoint[];
  color?: keyof typeof barColors;
  height?: number;
  /** Semantic height preset when callers outside packages/ui need an expanded fullscreen chart. */
  size?: 'default' | 'expanded';
  isEmpty?: boolean;
  selectedIndex?: number;
  onSelectIndex: (index: number | undefined) => void;
  formatTick: (value: number) => string;
  accessibilityLabel: string;
  accessibilityValueText: string;
  testID?: string;
};

export function BarChart({
  points,
  color = 1,
  height,
  size = 'default',
  isEmpty: empty = false,
  selectedIndex,
  onSelectIndex,
  formatTick,
  accessibilityLabel,
  accessibilityValueText,
  testID,
}: BarChartProps) {
  const resolvedHeight = height ?? (size === 'expanded' ? 220 : 128);
  const bars = empty ? [] : points;
  const isEmpty = bars.length === 0;
  // The parent owns selection, including updates from other charts. Keep the gesture
  // stable while scrubbing and snapshot the committed selection at touch-down.
  const selection = useSharedValue(selectedIndex);
  const beforeDrag = useSharedValue(selectedIndex);
  useLayoutEffect(() => {
    selection.set(selectedIndex);
  }, [selectedIndex, selection]);
  const { ref, width, onLayout } = useMeasuredWidth();
  const max = Math.max(0, ...bars.map((point) => point.value ?? 0));
  const magnitude = max > 0 ? 10 ** Math.floor(Math.log10(max)) : 1;
  const ceiling = (Math.ceil((max / magnitude) * 2) * magnitude) / 2;
  const pointCount = bars.length;
  const { doubleTap, isZoomed, pan: stagePan } = use(ZoomGestureContext) ?? {};
  const gesture = useMemo(() => {
    const select = (x: number) => {
      if (width <= 0) return;
      const index = Math.max(0, Math.min(pointCount - 1, Math.floor((x / width) * pointCount)));
      onSelectIndex(index);
    };
    // A vertical pan can fail before activation, leaving the tap eligible on release.
    const tap = Gesture.Tap()
      .maxDistance(DRAG_SLOP)
      .enabled(!isEmpty)
      .runOnJS(true)
      .onEnd((event, success) => {
        if (success) select(event.x);
      });
    // Let the native recognizer reject vertical swipes before the chart captures scrolling.
    const pan = Gesture.Pan()
      .enabled(!isEmpty && !isZoomed)
      .activeOffsetX([-DRAG_SLOP, DRAG_SLOP])
      .failOffsetY([-DRAG_SLOP, DRAG_SLOP])
      .runOnJS(true)
      .onBegin(() => {
        beforeDrag.set(selection.get());
      })
      .onStart((event) => select(event.x))
      .onUpdate((event) => select(event.x))
      .onEnd((_event, success) => {
        if (!success) onSelectIndex(beforeDrag.get());
      });
    if (doubleTap && stagePan) {
      tap.requireExternalGestureToFail(doubleTap);
      pan.maxPointers(1);
      if (!isZoomed) pan.blocksExternalGesture(stagePan);
    }
    return Gesture.Race(pan, tap);
  }, [
    beforeDrag,
    doubleTap,
    isEmpty,
    isZoomed,
    onSelectIndex,
    pointCount,
    selection,
    stagePan,
    width,
  ]);

  return (
    <View className="gap-2">
      <View className="flex-row gap-2">
        <GestureDetector gesture={gesture}>
          <View
            ref={ref}
            onLayout={onLayout}
            className="flex-1"
            style={{ height: resolvedHeight }}
            accessible
            accessibilityRole={isEmpty ? 'image' : 'adjustable'}
            accessibilityLabel={accessibilityLabel}
            accessibilityValue={
              isEmpty
                ? undefined
                : {
                    min: 0,
                    max: points.length - 1,
                    now: selectedIndex ?? points.length - 1,
                    text: accessibilityValueText,
                  }
            }
            accessibilityActions={
              isEmpty ? undefined : [{ name: 'increment' }, { name: 'decrement' }]
            }
            onAccessibilityAction={(event) => {
              const { actionName } = event.nativeEvent;
              if (isEmpty || (actionName !== 'increment' && actionName !== 'decrement')) return;
              const next = Math.max(
                0,
                Math.min(
                  points.length - 1,
                  (selectedIndex ?? points.length - 1) + (actionName === 'increment' ? 1 : -1),
                ),
              );
              onSelectIndex(next);
            }}
            testID={testID}
          >
            <View className="absolute inset-0 justify-between" pointerEvents="none">
              {[0, 1, 2].map((line) => (
                <View className="border-t border-border-subtle" key={line} />
              ))}
            </View>
            {isEmpty ? (
              <View
                className="absolute inset-0 items-center justify-center"
                pointerEvents="none"
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                <View className="h-full flex-row items-end justify-center gap-2 px-5">
                  {[0.24, 0.48, 0.37, 0.74, 0.56, 0.91, 0.64].map((fraction) => (
                    <View
                      key={fraction}
                      className="w-4 rounded-t-sm border border-dashed border-border-strong bg-secondary"
                      style={{ height: resolvedHeight * fraction * 0.8 }}
                    />
                  ))}
                </View>
              </View>
            ) : null}
            <View
              className="h-full flex-row items-end"
              style={{ gap: pointCount > 30 ? 1 : 3 }}
              pointerEvents="none"
            >
              {bars.map((point, index) => {
                // Yoga leaves unused space when the sum of flex weights is below one.
                const total = point.segments?.reduce((sum, segment) => sum + segment.value, 0) || 1;
                return (
                  <View className="h-full min-w-0 flex-1 justify-end" key={point.key}>
                    {selectedIndex === index ? (
                      <View className="absolute inset-0 border-x border-border-strong bg-secondary" />
                    ) : null}
                    <View
                      className={`overflow-hidden rounded-t-sm ${point.segments?.length ? '' : barColors[color]}`}
                      style={{
                        height: point.value ? (point.value / (ceiling || 1)) * resolvedHeight : 0,
                      }}
                    >
                      {point.segments?.map(({ color, value }) => (
                        <View
                          key={color}
                          className={barColors[color]}
                          style={{ flex: value / total }}
                        />
                      ))}
                    </View>
                  </View>
                );
              })}
            </View>
          </View>
        </GestureDetector>
        <View className="justify-between" style={{ height: resolvedHeight }}>
          {[1, 0.5, 0].map((fraction) => (
            <Text className="text-muted-foreground text-xs" key={fraction}>
              {max === 0 && fraction > 0 ? '' : formatTick(ceiling * fraction)}
            </Text>
          ))}
        </View>
      </View>
      <View className="flex-row justify-between gap-2">
        {[
          points[0],
          points.length > 2 ? points[Math.floor(points.length / 2)] : undefined,
          points.length > 1 ? points.at(-1) : undefined,
        ].map((point) =>
          point ? (
            <Text className="text-muted-foreground text-xs" key={point.key}>
              {point.label}
            </Text>
          ) : null,
        )}
      </View>
    </View>
  );
}
