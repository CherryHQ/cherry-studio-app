import { useLayoutEffect, useMemo } from 'react';
import { Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';

import { DRAG_SLOP } from '../../utils/drag-slop';
import { useMeasuredWidth } from './use-measured-width';

const barColors = {
  1: 'bg-chart-1',
  2: 'bg-chart-2',
  3: 'bg-chart-3',
  4: 'bg-chart-4',
  5: 'bg-chart-5',
} as const;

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
  height: number;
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
  isEmpty: empty = false,
  selectedIndex,
  onSelectIndex,
  formatTick,
  accessibilityLabel,
  accessibilityValueText,
  testID,
}: BarChartProps) {
  const bars = empty ? [] : points;
  const isEmpty = bars.length === 0;
  // The parent owns selection, including updates from other charts. Keep the gesture
  // stable while scrubbing and snapshot the committed selection at touch-down.
  const selection = useSharedValue(selectedIndex);
  useLayoutEffect(() => {
    selection.set(selectedIndex);
  }, [selectedIndex, selection]);
  const drag = useSharedValue({ x: 0, y: 0, previous: selectedIndex, active: false });
  const { ref, width, onLayout } = useMeasuredWidth();
  const max = Math.max(0, ...bars.map((point) => point.value ?? 0));
  const magnitude = max > 0 ? 10 ** Math.floor(Math.log10(max)) : 1;
  const ceiling = (Math.ceil((max / magnitude) * 2) * magnitude) / 2;
  const pointCount = bars.length;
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
    const pan = Gesture.Pan()
      .enabled(!isEmpty)
      .runOnJS(true)
      .onTouchesDown((event) => {
        const touch = event.allTouches[0];
        if (touch) drag.set({ x: touch.x, y: touch.y, previous: selection.get(), active: false });
      })
      .onTouchesMove((event, manager) => {
        const touch = event.allTouches[0];
        const start = drag.get();
        if (!start.active && touch && Math.abs(touch.y - start.y) > Math.abs(touch.x - start.x))
          manager.fail();
      })
      .onStart((event) => {
        drag.set({ ...drag.get(), active: true });
        select(event.x);
      })
      .onUpdate((event) => select(event.x))
      .onFinalize((_event, success) => {
        if (!success && drag.get().active) onSelectIndex(drag.get().previous);
      });
    return Gesture.Race(pan, tap);
  }, [drag, isEmpty, onSelectIndex, pointCount, selection, width]);

  return (
    <View className="gap-2">
      <View className="flex-row gap-2">
        <GestureDetector gesture={gesture}>
          <View
            ref={ref}
            onLayout={onLayout}
            className="flex-1"
            style={{ height }}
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
                      style={{ height: height * fraction * 0.8 }}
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
                      style={{ height: point.value ? (point.value / (ceiling || 1)) * height : 0 }}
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
        <View className="justify-between" style={{ height }}>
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
