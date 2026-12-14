import { toolbarMetrics } from '@cherrystudio/ui/layout';

export const mainHeaderRowHeight = toolbarMetrics.rowHeight;

/** Invariants shared by every native top header in the app. */
export const headerScreenOptions = {
  headerBackVisible: false,
  headerShadowVisible: false,
} as const;
