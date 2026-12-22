const searchDuration = 250;
const instant = { headerShown: false, animation: 'none' } as const;
const overlay = {
  ...instant,
  contentStyle: { backgroundColor: 'transparent' },
  presentation: 'transparentModal',
} as const;

/** Native-stack presets without route names, navigation actions or router dependencies. */
export const routeOptions = {
  header: { headerBackVisible: false, headerShadowVisible: false },
  opaqueHeader: { headerTransparent: false },
  hidden: { headerShown: false },
  instant,
  overlay,
  fixedOverlay: { ...overlay, gestureEnabled: false },
  fullScreenGesture: { fullScreenGestureEnabled: true, gestureEnabled: true },
  panel: (wide: boolean) =>
    wide
      ? ({ ...instant, gestureEnabled: false } as const)
      : ({ gestureEnabled: true, headerShown: false } as const),
  searchDuration,
  searchSettleDelay: searchDuration + 16,
} as const;
