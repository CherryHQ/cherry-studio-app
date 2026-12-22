import { createContext, type PropsWithChildren, type ReactNode, use } from 'react';
import { Platform, View } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { Extrapolation, interpolate, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ProgressiveBlur } from '../components/progressive-blur';
import { ConversationEdgeContext, useConversationEdge } from '../materials/conversation-edge';
import {
  ConversationPhoto,
  ConversationPhotoContext,
  type ConversationPhotoSource,
} from '../materials/conversation-photo';
import { useFullScreenLayerProgress, useIsFullScreenLayerPresented } from './full-screen-layer';

/** By this point of a layer's growth, an in-app header has faded out under it. */
const HEADER_FADE_END = 0.5;

const ConversationSurface = createContext<'default' | 'sheet' | 'inline'>('inline');

function ConversationColumn({ children, overlay }: PropsWithChildren<{ overlay?: boolean }>) {
  const { left, right } = useSafeAreaInsets();
  return (
    <View
      className={overlay ? 'absolute inset-0' : 'flex-1'}
      collapsable={false}
      pointerEvents={overlay ? 'box-none' : undefined}
      style={{ paddingLeft: left, paddingRight: right }}
    >
      {children}
    </View>
  );
}

// The greeting moves above the keyboard. Keep the crop fixed and protect its new location.
function KeyboardVeil() {
  const { progress } = useReanimatedKeyboardAnimation();
  const style = useAnimatedStyle(() => ({ opacity: progress.get() * 0.48 }));
  return (
    <Animated.View
      pointerEvents="none"
      className="absolute inset-0 bg-chat-background"
      style={style}
    />
  );
}

/** The only recorded subtree. Floating controls must remain siblings so they never sample themselves. */
function Content({
  children,
  photo,
  reading = false,
}: PropsWithChildren<{ photo?: ConversationPhotoSource; reading?: boolean }>) {
  const surface = use(ConversationSurface);
  if (surface === 'inline') return children;
  const background = surface === 'default' ? photo : undefined;
  return (
    <ProgressiveBlur.Target
      className={surface === 'sheet' ? 'bg-transparent' : 'bg-chat-background'}
      navigationBarTopEdge={surface === 'sheet' ? 'none' : 'soft'}
    >
      {background ? (
        <>
          <ConversationPhoto photo={background} scene={reading ? 'reading' : 'draft'} />
          {reading ? null : <KeyboardVeil />}
        </>
      ) : null}
      <ConversationPhotoContext value={Boolean(background)}>
        <ConversationColumn>{children}</ConversationColumn>
      </ConversationPhotoContext>
    </ProgressiveBlur.Target>
  );
}

/** Places the header inside the conversation or above it, respecting a full-screen reader. */
function Frame({
  backdropEnabled = true,
  children,
  headerPlacement = 'overlay',
  surface = 'default',
  headerHidden,
  renderHeader,
}: PropsWithChildren<{
  backdropEnabled?: boolean;
  headerPlacement?: 'overlay' | 'inline';
  surface?: 'sheet' | 'default';
  headerHidden?: boolean;
  renderHeader: (hidden?: boolean) => ReactNode;
}>) {
  const isLayerPresented = useIsFullScreenLayerPresented();
  const layerProgress = useFullScreenLayerProgress();
  const headerFadeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      layerProgress?.get() ?? 0,
      [0, HEADER_FADE_END],
      [1, 0],
      Extrapolation.CLAMP,
    ),
  }));
  const bodySurfaceClassName = surface === 'sheet' ? 'bg-transparent' : 'bg-chat-background';
  if (headerPlacement === 'inline') {
    return (
      <>
        {renderHeader()}
        <View className={`flex-1 ${bodySurfaceClassName}`}>
          <ConversationColumn>{children}</ConversationColumn>
        </View>
      </>
    );
  }
  return (
    <ProgressiveBlur.Scope enabled={backdropEnabled}>
      <View className={`flex-1 ${bodySurfaceClassName}`}>
        <ConversationSurface value={surface}>{children}</ConversationSurface>
      </View>
      {Platform.OS === 'android' ? (
        // Android draws its header in the app, so it fades with the layer's motion on the UI
        // thread; removing it partway through would stall the motion and pop.
        <Animated.View
          className="absolute inset-0"
          importantForAccessibility={isLayerPresented ? 'no-hide-descendants' : 'auto'}
          pointerEvents={isLayerPresented ? 'none' : 'box-none'}
          style={headerFadeStyle}
        >
          {renderHeader(headerHidden)}
        </Animated.View>
      ) : (
        renderHeader(headerHidden || isLayerPresented)
      )}
    </ProgressiveBlur.Scope>
  );
}

/** Keep floating controls inside horizontal safe areas without narrowing the native sampling target. */
function Controls({ children, composerHidden }: PropsWithChildren<{ composerHidden?: boolean }>) {
  const surface = use(ConversationSurface);
  const edge = useConversationEdge();
  if (surface === 'inline') return children;
  return (
    <ConversationEdgeContext value={surface === 'default' && !composerHidden ? edge : undefined}>
      <ConversationColumn overlay>{children}</ConversationColumn>
    </ConversationEdgeContext>
  );
}

export const ConversationFrame = Object.assign(Frame, { Content, Controls });
