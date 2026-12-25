import { type ReactNode, useState } from 'react';
import { type LayoutChangeEvent, View } from 'react-native';

export type GenerationFrameProps = {
  aspectRatio: number;
  children: (size: { height: number; width: number }) => ReactNode;
};

/** Reserve space before measuring. Size a generated preview from the real message width. */
export function GenerationFrame({ aspectRatio, children }: GenerationFrameProps) {
  const [width, setWidth] = useState(0);
  const handleLayout = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);
  return (
    <View className="w-full" onLayout={handleLayout}>
      {width > 0 ? (
        children({ width, height: width / aspectRatio })
      ) : (
        <View style={{ aspectRatio }} />
      )}
    </View>
  );
}
