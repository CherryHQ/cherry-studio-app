import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { createContext, memo, useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';

import { PhotoPosition } from './conversation-photo-position';

export type ConversationPhotoSource = {
  uri: string;
  x: number;
  y: number;
  zoom: number;
  intensity: number;
};

export const ConversationPhotoContext = createContext(false);

// Long replies and session titles sit directly on their canvas.
const photoOpacity = { draft: 1, reading: 0.25, sidebar: 0.3 };

function useReducedTransparency() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    let active = true;
    void AccessibilityInfo.isReduceTransparencyEnabled().then((value) => {
      if (active) setReduced(value);
    });
    const subscription = AccessibilityInfo.addEventListener(
      'reduceTransparencyChanged',
      setReduced,
    );
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  return reduced;
}

/** One static, clipped image. Zoom grows its cover rectangle around the saved crop point. */
export const ConversationPhoto = memo(function ConversationPhoto({
  photo,
  scene,
  onPositionChange,
  moveLabel,
  onError,
}: {
  photo: ConversationPhotoSource;
  scene: keyof typeof photoOpacity;
  onPositionChange?: (x: number, y: number) => void;
  moveLabel?: string;
  onError?: () => void;
}) {
  const { x, y, zoom, intensity, uri } = photo;
  const reduced = useReducedTransparency();
  const opacity = intensity * photoOpacity[scene] * (reduced ? 0.32 : 1);
  return (
    <View
      className="absolute inset-0 overflow-hidden"
      pointerEvents={onPositionChange ? 'box-none' : 'none'}
    >
      {onPositionChange ? (
        <PhotoPosition
          photo={photo}
          testID={scene === 'sidebar' ? 'sidebar-background-position' : 'chat-background-position'}
          opacity={opacity}
          onChange={onPositionChange}
          onError={onError}
          label={moveLabel}
        />
      ) : (
        <Image
          accessible={false}
          cachePolicy="memory"
          contentFit="cover"
          contentPosition={{ left: `${x * 100}%`, top: `${y * 100}%` }}
          onError={onError}
          recyclingKey={uri}
          source={uri}
          style={{
            position: 'absolute',
            left: `${-x * (zoom - 1) * 100}%`,
            top: `${-y * (zoom - 1) * 100}%`,
            width: `${zoom * 100}%`,
            height: `${zoom * 100}%`,
            opacity,
          }}
          testID={scene === 'sidebar' ? 'sidebar-photo' : 'conversation-photo'}
        />
      )}
      {scene === 'draft' ? <GreetingVeil /> : null}
    </View>
  );
});

function GreetingVeil() {
  const { backgroundColor: faint } = useResolveClassNames('bg-chat-background/15');
  const { backgroundColor: strong } = useResolveClassNames('bg-chat-background/70');
  const { backgroundColor } = useResolveClassNames('bg-chat-background');
  const base = typeof backgroundColor === 'string' ? backgroundColor : 'transparent';
  const clear = typeof faint === 'string' ? faint : base;
  const shade = typeof strong === 'string' ? strong : base;
  return (
    <LinearGradient
      pointerEvents="none"
      colors={[shade, clear, clear, shade, shade, clear, shade]}
      locations={[0, 0.16, 0.23, 0.4, 0.56, 0.76, 1]}
      style={StyleSheet.absoluteFill}
    />
  );
}
