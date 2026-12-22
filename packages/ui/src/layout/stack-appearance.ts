import { useMemo } from 'react';
import { Platform } from 'react-native';
import { useUniwind } from 'uniwind';

import { supportsLiquidGlass } from '../materials/glass-capability';
import { useThemeColor } from '../utils/use-theme-color';
import { routeOptions } from './route-options';
import { useScreenOrientation } from './screen-orientation';

const glass = supportsLiquidGlass();
const softEdge = glass ? ({ top: 'soft' } as const) : undefined;
const transparent = { backgroundColor: 'transparent' };

/** iOS controls its native header background. Android paints the scene and header separately. */
export function useStackAppearance() {
  const defaultOrientation = useScreenOrientation('default');
  const landscapeOrientation = useScreenOrientation('allow-landscape');
  const [backgroundColor, headerTintColor, conversationBackground] = useThemeColor([
    'background',
    'foreground',
    'chat-background',
  ]);
  return useMemo(() => {
    const contentStyle = { backgroundColor };
    const headerStyle = Platform.OS === 'ios' ? undefined : contentStyle;
    const header = { ...routeOptions.header, headerTintColor };
    const home = { ...header, headerTransparent: glass, orientation: defaultOrientation };
    const page = { ...home, contentStyle, scrollEdgeEffects: softEdge };
    const moduleStack = { ...page, headerStyle };
    const form = {
      ...header,
      headerStyle,
      contentStyle,
      orientation: defaultOrientation,
      ...routeOptions.opaqueHeader,
    };
    const conversation = {
      contentStyle: { backgroundColor: conversationBackground },
      headerStyle: Platform.OS === 'ios' ? undefined : transparent,
      orientation: defaultOrientation,
    };
    const android = Platform.OS === 'android';
    return {
      root: { ...home, headerStyle },
      main: { ...home, headerStyle, contentStyle },
      home,
      moduleStack,
      // A constrained reading column owns a regular search row below its native header.
      constrained: {
        ...form,
        scrollEdgeEffects: glass ? ({ top: 'automatic' } as const) : undefined,
      },
      form,
      viewer: {
        ...routeOptions.opaqueHeader,
        contentStyle,
        headerStyle: contentStyle,
        headerTintColor,
        orientation: landscapeOrientation,
      },
      hidden: { ...header, ...routeOptions.hidden, orientation: defaultOrientation },
      canvas: { ...routeOptions.hidden, contentStyle, orientation: defaultOrientation },
      stage: {
        contentStyle,
        headerStyle: transparent,
        headerTransparent: true,
        orientation: defaultOrientation,
      },
      detail: { ...header, headerStyle, contentStyle, orientation: defaultOrientation },
      conversation,
      conversationRoot: { ...conversation, headerTintColor, scrollEdgeEffects: softEdge },
      tabs: { ...routeOptions.instant, lazy: true, sceneStyle: contentStyle },
      // Keep the Android source fragment attached during the search round trip.
      search: {
        ...routeOptions.hidden,
        animation: 'fade_from_bottom',
        animationDuration: routeOptions.searchDuration,
        contentStyle: android ? contentStyle : undefined,
        orientation: defaultOrientation,
        presentation: android ? 'transparentModal' : 'card',
      },
    } as const;
  }, [
    backgroundColor,
    conversationBackground,
    defaultOrientation,
    headerTintColor,
    landscapeOrientation,
  ]);
}

/** Keep the router's fonts and other defaults, applying only the app's semantic palette. */
export function useNavigationTheme<T extends { colors: object }>(base: T) {
  const { theme } = useUniwind();
  const [background, foreground, separator] = useThemeColor([
    'background',
    'foreground',
    'border-strong',
  ]);
  return useMemo(
    () => ({
      ...base,
      dark: theme === 'dark',
      colors: {
        ...base.colors,
        background,
        border: separator,
        card: background,
        notification: foreground,
        primary: foreground,
        text: foreground,
      },
    }),
    [base, background, foreground, separator, theme],
  );
}

/** Keep the only search field visible as the results scroll beneath it. */
export function useNativeSearchAppearance() {
  const [barTintColor, tintColor] = useThemeColor(['secondary-active', 'foreground']);
  return {
    allowToolbarIntegration: false,
    autoCapitalize: 'none',
    barTintColor,
    hideWhenScrolling: false,
    obscureBackground: false,
    placement: 'stacked',
    tintColor,
  } as const;
}
