import { useMemo } from 'react';
import { Platform } from 'react-native';
import { useUniwind } from 'uniwind';

import { supportsLiquidGlass } from '../materials/glass-capability';
import { useThemeColor } from '../utils/use-theme-color';
import { routeOptions } from './route-options';

const glass = supportsLiquidGlass();
const softEdge = glass ? ({ top: 'soft' } as const) : undefined;
const transparent = { backgroundColor: 'transparent' };

/** iOS controls its native header background. Android paints the scene and header separately. */
export function useStackAppearance() {
  const [backgroundColor, headerTintColor, conversationBackground] = useThemeColor([
    'background',
    'foreground',
    'chat-background',
  ]);
  return useMemo(() => {
    const contentStyle = { backgroundColor };
    const headerStyle = Platform.OS === 'ios' ? undefined : contentStyle;
    const header = { ...routeOptions.header, headerTintColor };
    const home = { ...header, headerTransparent: glass };
    const page = { ...home, contentStyle, scrollEdgeEffects: softEdge };
    const moduleStack = { ...page, headerStyle };
    const form = { ...header, headerStyle, contentStyle, ...routeOptions.opaqueHeader };
    const conversation = {
      contentStyle: { backgroundColor: conversationBackground },
      headerStyle: Platform.OS === 'ios' ? undefined : transparent,
    };
    const android = Platform.OS === 'android';
    return {
      root: { ...home, headerStyle },
      main: { ...home, headerStyle, contentStyle },
      home,
      page,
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
      },
      hidden: { ...header, ...routeOptions.hidden },
      canvas: { ...routeOptions.hidden, contentStyle },
      stage: { contentStyle, headerStyle: transparent, headerTransparent: true },
      detail: { ...header, headerStyle, contentStyle },
      conversation,
      conversationRoot: { ...conversation, headerTintColor, scrollEdgeEffects: softEdge },
      tabs: { ...routeOptions.instant, lazy: true, sceneStyle: contentStyle },
      // Keep the Android source fragment attached during the search round trip.
      search: {
        ...routeOptions.hidden,
        animation: 'fade_from_bottom',
        animationDuration: routeOptions.searchDuration,
        contentStyle: android ? contentStyle : undefined,
        presentation: android ? 'transparentModal' : 'card',
      },
    } as const;
  }, [backgroundColor, conversationBackground, headerTintColor]);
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
