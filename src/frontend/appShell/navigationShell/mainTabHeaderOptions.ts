import { headerScreenOptions } from '@/frontend/appShell/header';
import { getRootHeaderStyle } from '@/frontend/appShell/navigation';
import { isLiquidGlassAvailable } from '@/frontend/utils/constants';

export type MainTabHeaderOptionsInput = {
  backgroundColor: string;
  foregroundColor: string;
  opaque?: boolean;
};

/**
 * Shared native-stack screen options for titled top-level tab stacks (`(tabs)/*`).
 * Uses a floating Liquid Glass header with soft scroll edge effects by default,
 * and falls back cleanly to an opaque header when requested (e.g., wide-window
 * content search rows or child form/detail screens).
 */
export function getMainTabHeaderOptions({
  backgroundColor,
  foregroundColor,
  opaque = false,
}: MainTabHeaderOptionsInput) {
  const transparent = isLiquidGlassAvailable && !opaque;

  return {
    ...headerScreenOptions,
    contentStyle: { backgroundColor },
    headerStyle: getRootHeaderStyle(backgroundColor),
    headerTintColor: foregroundColor,
    headerTransparent: transparent,
    scrollEdgeEffects: isLiquidGlassAvailable
      ? ({ top: transparent ? 'soft' : 'automatic' } as const)
      : undefined,
  };
}
