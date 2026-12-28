import ImageOffIcon from '@cherrystudio/app-icons/icons/image-off';
import { createContext, type PropsWithChildren, type ReactNode, use } from 'react';
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { ScopedTheme, useUniwind } from 'uniwind';

import { ContentStack } from '../../layout/content-stack';
import { OverlayLayer } from '../../layout/overlay-layer';
import { EdgeGuard } from '../../materials/edge-guard';
import { ImageViewportInsetContext } from '../image-viewport/viewport-inset';
import { ImageGenerationLoader } from '../loading/image-generation-loader';
import { ProgressiveBlur } from '../progressive-blur';
import { SurfaceStatusBar } from '../surface-status-bar';
import { Typography } from '../typography';
import { useWorkspaceViewport } from './use-workspace-viewport';
import { Versions } from './versions';

const ViewportContext = createContext<ReturnType<typeof useWorkspaceViewport> | null>(null);
const ImmersiveContext = createContext(false);

function useViewport() {
  const viewport = use(ViewportContext);
  if (!viewport) throw new Error('Wrap media workspace slots in MediaWorkspace.');
  return viewport;
}

function Workspace({ children, immersive }: PropsWithChildren<{ immersive: boolean }>) {
  const { theme } = useUniwind();
  const viewport = useWorkspaceViewport();
  return (
    <ViewportContext value={viewport}>
      <ImmersiveContext value={immersive}>
        <ScopedTheme theme={immersive ? 'dark' : theme}>
          <View className={immersive ? 'flex-1 bg-constant-black' : 'flex-1'}>
            <ProgressiveBlur.Scope>
              {immersive ? <SurfaceStatusBar /> : null}
              {children}
            </ProgressiveBlur.Scope>
          </View>
        </ScopedTheme>
      </ImmersiveContext>
    </ViewportContext>
  );
}

/** Keep the image mounted beneath selection and full-screen editing. */
function Canvas({ children, blocked }: PropsWithChildren<{ blocked: boolean }>) {
  const immersive = use(ImmersiveContext);
  return (
    <View
      accessibilityElementsHidden={blocked}
      className="absolute inset-0"
      importantForAccessibility={blocked ? 'no-hide-descendants' : 'auto'}
      pointerEvents={blocked ? 'none' : 'auto'}
    >
      <ProgressiveBlur.Target className={immersive ? 'bg-constant-black' : 'bg-background'}>
        {children}
      </ProgressiveBlur.Target>
    </View>
  );
}

function Stage({
  children,
  showChrome,
  inPane,
  testID,
}: PropsWithChildren<{ showChrome: boolean; inPane: boolean; testID?: string }>) {
  const { insets, canvasInset, canvasStyle } = useViewport();
  return (
    <View className="flex-1 bg-constant-black" testID={testID}>
      <Animated.View className="flex-1" style={canvasStyle}>
        <ImageViewportInsetContext value={canvasInset}>{children}</ImageViewportInsetContext>
      </Animated.View>
      {showChrome ? (
        <EdgeGuard.Media topInset={inPane ? 0 : insets.top} bottomInset={insets.bottom} />
      ) : null}
    </View>
  );
}

function Generation({ children }: PropsWithChildren) {
  const { insets, generationStateStyle } = useViewport();
  return (
    <Animated.View
      className="flex-1"
      style={[{ paddingTop: insets.top + 64 }, generationStateStyle]}
    >
      <ScrollView
        contentContainerClassName="grow items-center justify-center px-6 py-4"
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
    </Animated.View>
  );
}

function usePreviewSize(aspectRatio: number) {
  const { insets } = useViewport();
  const { width, height } = useWindowDimensions();
  const previewWidth = Math.min(
    width - insets.left - insets.right - 48,
    height * 0.36 * aspectRatio,
  );
  return { width: previewWidth, height: previewWidth / aspectRatio };
}

function Pending({
  label,
  aspectRatio,
  active,
  onPress,
}: {
  label: string;
  aspectRatio: number;
  active: boolean;
  onPress: () => void;
}) {
  const size = usePreviewSize(aspectRatio);
  return (
    <Generation>
      <Pressable className="items-center" onPress={onPress}>
        <ImageGenerationLoader accessibilityLabel={label} active={active} {...size} />
      </Pressable>
    </Generation>
  );
}

function Failure({
  children,
  aspectRatio,
  prompt,
  title,
  testID,
}: PropsWithChildren<{ aspectRatio: number; prompt?: string; title: string; testID?: string }>) {
  const { width, height } = usePreviewSize(aspectRatio);
  return (
    <Generation>
      <ContentStack align="center" gap="panel" size="fullWidth" testID={testID}>
        <View
          className="items-center justify-center gap-3 overflow-hidden rounded-xl border border-dashed border-border-strong bg-secondary px-8 py-6"
          style={{ minHeight: height, width }}
        >
          <View className="absolute left-4 top-4 size-5 border-l border-t border-border-selected" />
          <View className="absolute right-4 top-4 size-5 border-r border-t border-border-selected" />
          <View className="absolute bottom-4 left-4 size-5 border-b border-l border-border-selected" />
          <View className="absolute bottom-4 right-4 size-5 border-b border-r border-border-selected" />
          <ImageOffIcon className="size-8 text-foreground-tertiary" strokeWidth={1} />
          <ContentStack align="center" gap="tight">
            <Typography.Compact accessibilityRole="header" align="center" emphasis="medium">
              {title}
            </Typography.Compact>
            {prompt ? (
              <Typography.Description align="center" selectable>
                {prompt}
              </Typography.Description>
            ) : null}
          </ContentStack>
        </View>

        {children}
      </ContentStack>
    </Generation>
  );
}

function Empty({ children, onPress }: PropsWithChildren<{ onPress: () => void }>) {
  return (
    <Pressable className="flex-1 justify-center px-8" onPress={onPress}>
      {children}
    </Pressable>
  );
}

function Controls({ children }: PropsWithChildren) {
  const { overlayStyle } = useViewport();
  return (
    <Animated.View
      className="absolute right-0 bottom-0 left-0 gap-2 px-4"
      pointerEvents="box-none"
      style={overlayStyle}
    >
      {children}
    </Animated.View>
  );
}

function Counter({ position, count }: { position: number; count: number }) {
  return (
    <ContentStack align="end" pointerEvents="none">
      <View className="rounded-full bg-constant-black/55 px-3 py-1">
        <Text className="text-constant-white text-xs">
          {position} / {count}
        </Text>
      </View>
    </ContentStack>
  );
}

function AnnotationChip({
  hasText = false,
  label,
  onPress,
  selected,
}: {
  hasText?: boolean;
  label: string;
  onPress: () => void;
  selected: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      className={
        selected
          ? 'h-8 flex-row items-center justify-center gap-1.5 rounded-full bg-foreground px-3.5'
          : 'h-8 flex-row items-center justify-center gap-1.5 rounded-full bg-card/95 px-3.5 active:opacity-70'
      }
      onPress={onPress}
    >
      {hasText ? (
        <View
          className={
            selected ? 'size-1.5 rounded-full bg-background' : 'size-1.5 rounded-full bg-primary'
          }
        />
      ) : null}
      <Typography.Compact emphasis="medium" tone={selected ? 'inverse' : 'card'}>
        {label}
      </Typography.Compact>
    </Pressable>
  );
}

function Dock({
  hidden,
  renderDock,
}: {
  hidden: boolean;
  renderDock: (onHeightChange: (height: number) => void) => ReactNode;
}) {
  const { onDockHeightChange } = useViewport();
  return <OverlayLayer hidden={hidden}>{renderDock(onDockHeightChange)}</OverlayLayer>;
}

export const MediaWorkspace = Object.assign(Workspace, {
  Canvas,
  Stage,
  Pending,
  Failure,
  Empty,
  Controls,
  Counter,
  AnnotationChip,
  Versions,
  Dock,
});
