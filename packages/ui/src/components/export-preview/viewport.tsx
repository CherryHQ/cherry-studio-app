import { type ReactNode, useState } from 'react';
import { View } from 'react-native';

type Size = { width: number; height: number };

/** Scale the preview only. Export pagination and the drawing surface stay at source width. */
export function Viewport({
  width: frameWidth,
  height: frameHeight,
  bottomInset,
  sourceWidth,
  pageHeight,
  children,
}: Size & {
  bottomInset: number;
  sourceWidth: number;
  pageHeight?: number;
  children(viewport: { scale: number; style: Size }): ReactNode;
}) {
  const [bounds, setBounds] = useState<{ width: number; height: number }>();
  const width = bounds?.width ?? frameWidth;
  const height = bounds?.height ?? frameHeight;
  const isPagedImage = pageHeight !== undefined;
  const availableHeight = Math.max(1, height - bottomInset);
  const scale = isPagedImage
    ? Math.min(width / sourceWidth, availableHeight / pageHeight)
    : width / sourceWidth;
  const viewportHeight = isPagedImage ? pageHeight : height / scale;
  return (
    <View
      className="flex-1 overflow-hidden bg-card"
      onLayout={({ nativeEvent: { layout } }) =>
        setBounds((current) =>
          current?.width === layout.width && current.height === layout.height
            ? current
            : { width: layout.width, height: layout.height },
        )
      }
    >
      <View
        style={{
          position: 'absolute',
          left: (width - sourceWidth * scale) / 2,
          top: isPagedImage ? (availableHeight - pageHeight * scale) / 2 : 0,
          width: sourceWidth,
          height: viewportHeight,
          transform: [{ scale }],
          transformOrigin: 'top left',
        }}
        pointerEvents={isPagedImage ? 'none' : 'auto'}
      >
        {children({ scale, style: { width: sourceWidth, height: viewportHeight } })}
      </View>
    </View>
  );
}
