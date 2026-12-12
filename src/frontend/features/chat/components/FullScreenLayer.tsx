import {
  createContext,
  type PropsWithChildren,
  use,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useWindowDimensions, View, type ViewInstance } from 'react-native';
import { type SharedValue, useSharedValue } from 'react-native-reanimated';

type FullScreenLayerActions = Readonly<{
  /** Returns the release; screen chrome stays hidden until every covering layer releases. */
  coverChrome: () => () => void;
  /** Returns the release; the screen stays covered until every layer released. */
  present: () => () => void;
  /** How far the shown layer has grown over the screen, from 0 to 1. */
  progress: SharedValue<number>;
}>;

const FullScreenLayerActionsContext = createContext<FullScreenLayerActions | null>(null);
const FullScreenLayerPresentedContext = createContext(false);
const FullScreenLayerChromeContext = createContext(false);

/**
 * The chat screen's record of content covering all of it, such as an answer opened to read in
 * full. While one is shown the screen hides its header and draws its host above the composer.
 */
export function FullScreenLayerProvider({ children }: PropsWithChildren) {
  const [count, setCount] = useState(0);
  const [chromeCount, setChromeCount] = useState(0);
  const progress = useSharedValue(0);
  const present = useCallback(() => {
    setCount((current) => current + 1);
    return () => setCount((current) => current - 1);
  }, []);
  const coverChrome = useCallback(() => {
    setChromeCount((current) => current + 1);
    return () => setChromeCount((current) => current - 1);
  }, []);
  const actions = useMemo(
    () => ({ coverChrome, present, progress }),
    [coverChrome, present, progress],
  );
  return (
    <FullScreenLayerActionsContext value={actions}>
      <FullScreenLayerPresentedContext value={count > 0}>
        <FullScreenLayerChromeContext value={chromeCount > 0}>
          {children}
        </FullScreenLayerChromeContext>
      </FullScreenLayerPresentedContext>
    </FullScreenLayerActionsContext>
  );
}

export function useIsFullScreenLayerPresented() {
  return use(FullScreenLayerPresentedContext);
}

/** Whether a full-screen layer currently covers peripheral screen chrome (such as the floating dock). */
export function useIsFullScreenLayerCoveringChrome() {
  return use(FullScreenLayerChromeContext);
}

/** The screen's layer progress, which its own chrome follows; absent outside a chat screen. */
export function useFullScreenLayerProgress() {
  return use(FullScreenLayerActionsContext)?.progress;
}

/**
 * Covers the screen while `active`; outside a chat screen there is nothing to cover. Pass
 * `isCoveringChrome` separately when the host stays elevated longer than peripheral chrome needs
 * to stay hidden.
 */
export function useFullScreenLayer(active: boolean, isCoveringChrome = active) {
  const actions = use(FullScreenLayerActionsContext);
  const present = actions?.present;
  const coverChrome = actions?.coverChrome;
  useLayoutEffect(() => {
    if (active && present) return present();
  }, [active, present]);
  useLayoutEffect(() => {
    if (active && isCoveringChrome && coverChrome) return coverChrome();
  }, [active, isCoveringChrome, coverChrome]);
}

/**
 * The region a layer covers from. While a layer is shown it reaches over the composer below it to
 * the screen's end and draws above it; the composer keeps its place underneath.
 */
export function FullScreenLayerHost({ children }: PropsWithChildren) {
  const isPresented = useIsFullScreenLayerPresented();
  const { height: windowHeight } = useWindowDimensions();
  const ref = useRef<ViewInstance>(null);
  const [restingBottom, setRestingBottom] = useState<number>();
  const elevated = isPresented && restingBottom !== undefined;
  const measure = () => {
    if (!isPresented)
      ref.current?.measureInWindow((_x, y, _width, height) => setRestingBottom(y + height));
  };
  return (
    <View
      // Screen readers stay inside the layer, as they would in the composer it covers.
      accessibilityViewIsModal={isPresented}
      className={elevated ? 'z-20 flex-1' : 'flex-1'}
      collapsable={false}
      onLayout={measure}
      ref={ref}
      style={elevated ? { marginBottom: Math.min(0, restingBottom - windowHeight) } : undefined}
    >
      {children}
    </View>
  );
}
