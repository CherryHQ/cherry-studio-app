import type { PropsWithChildren, Ref } from 'react';
import { View, type ViewProps, type ViewInstance } from 'react-native';
import { WebView, type WebViewProps } from 'react-native-webview';
import { withUniwind } from 'uniwind';

import { DiagramPreview } from './diagram-preview';

const NativeSurface = withUniwind(WebView);
type NativeProps = Omit<
  WebViewProps,
  'style' | 'containerStyle' | 'className' | 'containerClassName'
>;
type Viewport = { width: number; height: number };
type PageProps = NativeProps & {
  ref?: Ref<WebView>;
  surface?: 'page' | 'document' | 'transparent' | 'embedded';
};

/** The host supplies document sources, navigation policy, native events and any script bridge. */
function Page({ surface = 'page', ...props }: PageProps) {
  const clear = surface === 'transparent';
  return (
    <NativeSurface
      {...props}
      className={
        clear
          ? 'flex-1 bg-transparent'
          : surface === 'document'
            ? 'flex-1 bg-constant-white'
            : 'flex-1 bg-background'
      }
      containerClassName={
        clear ? 'flex-1 bg-transparent' : surface === 'embedded' ? 'flex-1' : 'flex-1 bg-background'
      }
    />
  );
}

function Fixed({
  viewport,
  ...props
}: NativeProps & { ref?: Ref<WebView<object>>; viewport: Viewport }) {
  return <WebView<object> {...props} style={viewport} />;
}

function LongImage({ width, ...props }: NativeProps & { width: number }) {
  return (
    <WebView {...props} style={{ width, alignSelf: 'center', backgroundColor: 'transparent' }} />
  );
}

const stripStyle = { height: 58, backgroundColor: 'transparent' };
const stripContainer = { ...stripStyle, flex: 0 };
function Strip(props: NativeProps) {
  return <WebView {...props} containerStyle={stripContainer} style={stripStyle} />;
}

function Measure({ children }: PropsWithChildren) {
  return (
    <View
      accessibilityElementsHidden
      className="absolute top-0 left-0 size-96"
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
    >
      {children}
    </View>
  );
}

function Capture({
  frameRef,
  onFrameLayout,
  width,
  height,
  ...props
}: NativeProps &
  Viewport & {
    ref?: Ref<WebView>;
    frameRef: Ref<ViewInstance>;
    onFrameLayout: NonNullable<ViewProps['onLayout']>;
  }) {
  return (
    <View
      ref={frameRef}
      collapsable={false}
      className="bg-constant-white"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={onFrameLayout}
      style={{ width, height, overflow: 'hidden' }}
    >
      <NativeSurface {...props} className="bg-constant-white" style={{ width, height }} />
    </View>
  );
}

export const WebSurface = Object.assign(Page, {
  Capture,
  Measure,
  Fixed,
  LongImage,
  Strip,
  DiagramPreview,
});
