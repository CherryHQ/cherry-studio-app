import type { PropsWithChildren, Ref } from 'react';
import { View, type ViewProps, type ViewInstance } from 'react-native';
import { WebView, type WebViewProps } from 'react-native-webview';
import { withUniwind } from 'uniwind';

import { useProductColorScheme } from '../../utils/use-theme-color';
import { DiagramPreview } from './diagram-preview';
import { WebActivity, WebStage } from './web-activity';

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
      textZoom={clear ? 100 : undefined}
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

function Fragment({
  html,
  contentSecurityPolicy,
  ...props
}: Omit<NativeProps, 'source'> & {
  html: string;
  contentSecurityPolicy: string;
}) {
  const colorScheme = useProductColorScheme();
  return (
    <Strip
      textZoom={100}
      {...props}
      source={{
        html: `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="${colorScheme}"><meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy}"><style>html,body{margin:0;padding:0;overflow:hidden;background:transparent}body{padding:2px 1px;box-sizing:border-box}</style></head><body>${html}</body></html>`,
      }}
    />
  );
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

function Renderer(props: NativeProps & { ref?: Ref<WebView> }) {
  return (
    <Measure>
      <NativeSurface textZoom={100} {...props} />
    </Measure>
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
      <NativeSurface
        textZoom={100}
        {...props}
        className="bg-constant-white"
        style={{ width, height }}
      />
    </View>
  );
}

export const WebSurface = Object.assign(Page, {
  Activity: WebActivity,
  Stage: WebStage,
  Capture,
  Renderer,
  Fragment,
  Fixed,
  LongImage,
  DiagramPreview,
});
