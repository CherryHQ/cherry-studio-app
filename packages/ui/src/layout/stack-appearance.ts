import { useMemo } from 'react';
import { Platform } from 'react-native';
import { useUniwind } from 'uniwind';

import { supportsLiquidGlass } from '../materials/glass-capability';
import { useLiveReducedMotion } from '../motion-preferences';
import { useThemeColor } from '../utils/use-theme-color';
import { routeOptions } from './route-options';
import { resolveRouteTransition } from './route-transitions';
import { useScreenOrientation } from './screen-orientation';

const glass = supportsLiquidGlass();
const softEdge = glass ? ({ top: 'soft' } as const) : undefined;
const transparent = { backgroundColor: 'transparent' };

const instant = resolveRouteTransition('instant', { os: 'default', reducedMotion: false });
const lockedInstant = resolveRouteTransition('instant', {
  locked: true,
  os: 'default',
  reducedMotion: false,
});
const hostOverlay = resolveRouteTransition('hostOverlay', {
  os: 'default',
  reducedMotion: false,
});

/**
 * Unified native header, scene surface, and route transition presets (iOS controls its native
 * header background; Android paints the scene and header separately).
 *
 * Preset selection by `RouteTransitionRole`:
 * - `drill`: `root`, `main`, `home`, `moduleStack`, `form`, `constrained`, `detail`, `viewer`,
 *   `hidden`, `canvas`, `stage`, `conversation`, `conversationPushed`
 * - `peer`: `tabs`, `conversationRoot`
 * - `step`: `onboarding`
 * - `search`: `search`
 * - `hostOverlay`: `hostOverlay`
 * - `instant`: `instant`, `lockedInstant`
 * - `adaptivePanel`: `panel(wide)`
 *
 * See `docs/references/navigation-and-insets.md` for the full role matrix and platform behavior.
 */
export function useStackAppearance() {
  const defaultOrientation = useScreenOrientation('default');
  const landscapeOrientation = useScreenOrientation('allow-landscape');
  const [backgroundColor, headerTintColor, conversationBackground] = useThemeColor([
    'background',
    'foreground',
    'chat-background',
  ]);
  const reducedMotion = useLiveReducedMotion({ pendingValue: 'native' });
  const transitions = useMemo(() => {
    const os = Platform.OS;
    return {
      drill: resolveRouteTransition('drill', { os, reducedMotion }),
      peer: resolveRouteTransition('peer', { os, reducedMotion }),
      step: resolveRouteTransition('step', { os, reducedMotion }),
      searchTransition: resolveRouteTransition('search', { os, reducedMotion }),
      panelWide: resolveRouteTransition('adaptivePanel', { os, reducedMotion, wide: true }),
      panelCompact: resolveRouteTransition('adaptivePanel', { os, reducedMotion, wide: false }),
    };
  }, [reducedMotion]);
  return useMemo(() => {
    const android = Platform.OS === 'android';
    const contentStyle = { backgroundColor };
    const headerStyle = Platform.OS === 'ios' ? undefined : contentStyle;
    const header = { ...routeOptions.header, headerTintColor };
    const { drill, panelCompact, panelWide, peer, searchTransition, step } = transitions;
    const homeBase = { ...header, headerTransparent: glass, orientation: defaultOrientation };
    const page = { ...homeBase, contentStyle, scrollEdgeEffects: softEdge };
    const moduleStack = { ...drill, ...page, headerStyle };
    const form = {
      ...drill,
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
    return {
      root: { ...drill, ...homeBase, headerStyle },
      main: { ...drill, ...homeBase, headerStyle, contentStyle },
      home: { ...drill, ...homeBase },
      moduleStack,
      // A constrained reading column owns a regular search row below its native header.
      constrained: {
        ...form,
        scrollEdgeEffects: glass ? ({ top: 'automatic' } as const) : undefined,
      },
      form,
      viewer: {
        ...drill,
        ...routeOptions.opaqueHeader,
        contentStyle,
        headerStyle: contentStyle,
        headerTintColor,
        orientation: landscapeOrientation,
      },
      hidden: { ...drill, ...header, ...routeOptions.hidden, orientation: defaultOrientation },
      canvas: { ...drill, ...routeOptions.hidden, contentStyle, orientation: defaultOrientation },
      stage: {
        ...drill,
        contentStyle,
        headerStyle: transparent,
        headerTransparent: true,
        orientation: defaultOrientation,
        title: '',
      },
      detail: {
        ...drill,
        ...header,
        headerStyle,
        contentStyle,
        orientation: defaultOrientation,
      },
      conversation: { ...drill, ...conversation },
      conversationRoot: {
        ...peer,
        ...conversation,
        headerTintColor,
        scrollEdgeEffects: softEdge,
      },
      conversationPushed: {
        ...drill,
        ...conversation,
        headerTintColor,
        scrollEdgeEffects: softEdge,
      },
      onboarding: {
        ...step,
        ...header,
        ...routeOptions.hidden,
        contentStyle,
        orientation: defaultOrientation,
      },
      tabs: { ...peer, ...routeOptions.hidden, lazy: true, sceneStyle: contentStyle },
      // Keep the Android source fragment attached during the search round trip.
      search: {
        ...searchTransition,
        ...routeOptions.hidden,
        contentStyle: android ? contentStyle : undefined,
        orientation: defaultOrientation,
      },
      instant,
      lockedInstant,
      hostOverlay,
      panel: (wide: boolean) => (wide ? panelWide : panelCompact),
    } as const;
  }, [
    backgroundColor,
    conversationBackground,
    defaultOrientation,
    headerTintColor,
    landscapeOrientation,
    transitions,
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
