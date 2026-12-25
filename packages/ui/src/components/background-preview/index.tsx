import { type ReactNode, useState } from 'react';
import { Modal, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { ScopedTheme } from 'uniwind';

import { useModalSupportedOrientations } from '../../layout/screen-orientation';
import { ProgressiveBlur } from '../progressive-blur';
import { SurfaceStatusBar } from '../surface-status-bar';
import { TactilePressable } from '../tactile-pressable';
import { Typography } from '../typography';

type Theme = 'light' | 'dark';

/** Scale the actual viewport in settings. Opening it keeps the same aspect ratio and crop. */
export function BackgroundPreview<Scene extends string>({
  scenes,
  labels,
  frameWidth,
  disabled,
  themeFor,
  children,
}: {
  scenes: readonly { key: Scene; testID: string }[];
  labels: Record<Scene, string>;
  frameWidth: number;
  disabled?: boolean;
  themeFor: (scene: Scene) => Theme;
  children: (scene: Scene, close?: () => void) => ReactNode;
}) {
  const { height } = useWindowDimensions();
  const supportedOrientations = useModalSupportedOrientations('portrait-only-on-phone');
  const [scene, setScene] = useState<Scene>();
  const [available, setAvailable] = useState(0);
  const scale = Math.min(Math.max(0, available - 16) / (2 * frameWidth), 360 / height, 0.41);
  const close = () => setScene(undefined);

  return (
    <View
      className="flex-row justify-center gap-4"
      onLayout={({ nativeEvent }) => setAvailable(nativeEvent.layout.width)}
    >
      {scale > 0
        ? scenes.map(({ key: sample, testID }) => (
            <TactilePressable
              key={sample}
              accessibilityLabel={labels[sample]}
              accessibilityRole="button"
              contentClassName="items-center gap-2"
              disabled={disabled}
              onPress={() => setScene(sample)}
              testID={testID}
            >
              <View
                className="items-center justify-center overflow-hidden rounded-3xl border border-border"
                pointerEvents="none"
                style={{ width: frameWidth * scale, height: height * scale }}
              >
                <View style={{ width: frameWidth, height, transform: [{ scale }] }}>
                  <ScopedTheme theme={themeFor(sample)}>{children(sample)}</ScopedTheme>
                </View>
              </View>
              <Typography.Description>{labels[sample]}</Typography.Description>
            </TactilePressable>
          ))
        : null}
      {scene ? (
        <Modal
          navigationBarTranslucent
          onRequestClose={close}
          presentationStyle="fullScreen"
          statusBarTranslucent
          supportedOrientations={supportedOrientations}
        >
          <GestureHandlerRootView style={styles.fill}>
            <ScopedTheme theme={themeFor(scene)}>
              <SurfaceStatusBar />
              <View className="flex-1 items-center bg-chat-background">
                <View style={{ flex: 1, width: frameWidth }} onAccessibilityEscape={close}>
                  {children(scene, close)}
                </View>
              </View>
            </ScopedTheme>
          </GestureHandlerRootView>
        </Modal>
      ) : null}
    </View>
  );
}

// Only a full-size Android preview needs to record a backdrop for native controls.
export function PreviewCanvas({
  background,
  expanded,
  children,
  className,
}: {
  background: ReactNode;
  expanded: boolean;
  children: ReactNode;
  className: string;
}) {
  const nativePreview = Platform.OS === 'android' && expanded;
  const preview = (
    <View className={`flex-1 overflow-hidden ${className}`}>
      {nativePreview ? <ProgressiveBlur.Target>{background}</ProgressiveBlur.Target> : background}
      {children}
    </View>
  );
  return nativePreview ? <ProgressiveBlur.Scope>{preview}</ProgressiveBlur.Scope> : preview;
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
