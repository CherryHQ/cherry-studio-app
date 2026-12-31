import {
  Children,
  cloneElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
  type Ref,
  useCallback,
  useState,
} from 'react';
import {
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  StyleSheet,
  View,
  type ViewInstance,
  type ViewStyle,
} from 'react-native';

import { EdgeScrim } from '../../materials/edge-scrim';
import { cn } from '../../utils/cn';

export type ScrollShadowVisibility = 'auto' | 'top' | 'bottom' | 'both' | 'none';

export type ScrollShadowProps = {
  children: ReactNode;
  className?: string;
  color?: string;
  isEnabled?: boolean;
  ref?: Ref<ViewInstance>;
  size?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  visibility?: ScrollShadowVisibility;
};

type ScrollChildProps = {
  onContentSizeChange?: (width: number, height: number) => void;
  onLayout?: (event: LayoutChangeEvent) => void;
  onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  scrollEventThrottle?: number;
};

const EDGE_THRESHOLD = 4;

class ScrollMetrics {
  containerHeight = 0;
  contentHeight = 0;
  offsetY = 0;

  computeEdges(): { bottom: boolean; top: boolean } {
    const overflow = this.contentHeight - this.containerHeight;
    if (overflow <= EDGE_THRESHOLD) {
      return { bottom: false, top: false };
    }
    return {
      bottom: this.offsetY < overflow - EDGE_THRESHOLD,
      top: this.offsetY > EDGE_THRESHOLD,
    };
  }
}

export function ScrollShadow({
  children,
  className,
  color,
  isEnabled = true,
  ref,
  size = 40,
  style,
  testID,
  visibility = 'auto',
}: ScrollShadowProps) {
  const [autoEdges, setAutoEdges] = useState({ top: false, bottom: false });
  const [metrics] = useState(() => new ScrollMetrics());

  const updateEdges = useCallback(() => {
    const next = metrics.computeEdges();
    setAutoEdges((prev) => (prev.top === next.top && prev.bottom === next.bottom ? prev : next));
  }, [metrics]);

  const singleChild =
    visibility === 'auto' && isEnabled && Children.count(children) === 1 && isValidElement(children)
      ? (children as ReactElement<ScrollChildProps>)
      : null;

  const renderedChildren = singleChild
    ? cloneElement(singleChild, {
        scrollEventThrottle: singleChild.props.scrollEventThrottle ?? 16,
        onLayout: (event: LayoutChangeEvent) => {
          singleChild.props.onLayout?.(event);
          metrics.containerHeight = event.nativeEvent.layout.height;
          updateEdges();
        },
        onContentSizeChange: (width: number, height: number) => {
          singleChild.props.onContentSizeChange?.(width, height);
          metrics.contentHeight = height;
          updateEdges();
        },
        onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
          singleChild.props.onScroll?.(event);
          const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
          metrics.containerHeight = layoutMeasurement.height;
          metrics.contentHeight = contentSize.height;
          metrics.offsetY = contentOffset.y;
          updateEdges();
        },
      })
    : children;

  const showTop =
    isEnabled &&
    (visibility === 'top' || visibility === 'both' || (visibility === 'auto' && autoEdges.top));
  const showBottom =
    isEnabled &&
    (visibility === 'bottom' ||
      visibility === 'both' ||
      (visibility === 'auto' && autoEdges.bottom));

  return (
    <View
      className={cn('relative overflow-hidden', className)}
      ref={ref}
      style={style}
      testID={testID}
    >
      {renderedChildren}
      {showTop ? (
        <View pointerEvents="none" style={[styles.edge, styles.top, { height: size }]}>
          <EdgeScrim color={color} direction="top-to-bottom" style={StyleSheet.absoluteFill} />
        </View>
      ) : null}
      {showBottom ? (
        <View pointerEvents="none" style={[styles.edge, styles.bottom, { height: size }]}>
          <EdgeScrim color={color} direction="bottom-to-top" style={StyleSheet.absoluteFill} />
        </View>
      ) : null}
    </View>
  );
}

ScrollShadow.displayName = 'ScrollShadow';

const styles = StyleSheet.create({
  edge: {
    left: 0,
    position: 'absolute',
    right: 0,
  },
  top: {
    top: 0,
  },
  bottom: {
    bottom: 0,
  },
});
