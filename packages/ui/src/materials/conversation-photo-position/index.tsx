import { Image } from 'expo-image';
import { useMemo, useState } from 'react';
import { type LayoutChangeEvent, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { clamp, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import type { ConversationPhotoSource } from '../conversation-photo';

/** Move the cover rectangle on the UI thread. Only a completed drag changes the draft. */
export function PhotoPosition({
  photo,
  testID,
  label,
  opacity,
  onChange,
  onError,
}: {
  photo: ConversationPhotoSource;
  testID: string;
  label?: string;
  opacity: number;
  onChange: (x: number, y: number) => void;
  onError?: () => void;
}) {
  const [ratio, setRatio] = useState(0);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const { width, height } = size;
  const { x, y, zoom, uri } = photo;
  const imageWidth = Math.max(width, height * ratio) * zoom;
  const imageHeight = ratio ? imageWidth / ratio : height;
  const overflowX = Math.max(0, imageWidth - width);
  const overflowY = Math.max(0, imageHeight - height);
  const offset = useSharedValue({ x, y });
  const start = useSharedValue({ x, y });
  const pan = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(6)
        .onBegin(() => {
          start.set(offset.get());
        })
        .onUpdate((event) => {
          const from = start.get();
          offset.set({
            x: overflowX > 1 ? clamp(from.x - event.translationX / overflowX, 0, 1) : from.x,
            y: overflowY > 1 ? clamp(from.y - event.translationY / overflowY, 0, 1) : from.y,
          });
        })
        .onFinalize((_event, success) => {
          if (success) scheduleOnRN(onChange, offset.get().x, offset.get().y);
          else offset.set(start.get());
        }),
    [offset, start, onChange, overflowX, overflowY],
  );
  const position = useAnimatedStyle(() => ({
    transform: [
      { translateX: -overflowX * offset.get().x },
      { translateY: -overflowY * offset.get().y },
    ],
  }));
  const measure = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    setSize({ width: layout.width, height: layout.height });
  };

  return (
    <GestureDetector gesture={pan}>
      <View
        accessible
        accessibilityLabel={label}
        accessibilityRole="adjustable"
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }, { name: 'activate' }]}
        onAccessibilityAction={({ nativeEvent }) => {
          const { actionName } = nativeEvent;
          const delta = actionName === 'increment' ? 0.1 : -0.1;
          const next =
            actionName === 'activate'
              ? { x: 0.5, y: 0.5 }
              : overflowX >= overflowY
                ? { x: clamp(x + delta, 0, 1), y }
                : { x, y: clamp(y + delta, 0, 1) };
          offset.set(next);
          onChange(next.x, next.y);
        }}
        onLayout={measure}
        style={StyleSheet.absoluteFill}
        testID={testID}
      >
        <Animated.View
          style={[{ width: imageWidth || '100%', height: imageHeight || '100%' }, position]}
        >
          <Image
            accessible={false}
            cachePolicy="memory"
            contentFit="cover"
            onError={onError}
            onLoad={({ source }) => setRatio(source.width / source.height)}
            source={uri}
            style={[StyleSheet.absoluteFill, { opacity: ratio ? opacity : 0 }]}
          />
        </Animated.View>
      </View>
    </GestureDetector>
  );
}
