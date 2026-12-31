import type { ReactElement, ReactNode } from 'react';
import type { SharedValue } from 'react-native-reanimated';

export type DockIconProps = {
  color: string;
  filled: boolean;
  size: number;
  strokeWidth?: number;
};

export type DockIcon = (props: DockIconProps) => ReactElement;

export type NavigationDockItem<Id extends string> = {
  value: Id;
  accessibilityLabel: string;
  renderIcon: DockIcon;
  /** Keep a detached item keyed and mounted until its active gesture finalizes. */
  state?: 'insert' | 'move' | 'detached';
};

export type DockFeedback = {
  tray: 'accepted' | 'full' | 'candidate' | 'idle';
  status?: { label: string; muted?: boolean };
};

export type DockTabs<Id extends string> = {
  value: Id | undefined;
  items: readonly NavigationDockItem<Id>[];
  onValueChange: (id: Id) => void;
  wrapItem?: (id: Id, button: ReactNode) => ReactNode;
  drag?: DockFeedback;
};

export type NavigationDockProps<Id extends string> = DockTabs<Id> & {
  visible: boolean;
  atRoot: boolean;
  onBoundsChange: (rect: DockRect | null) => void;
};

export type DockRect = {
  height: number;
  width: number;
  x: number;
  y: number;
};

export type NavDragMetrics = {
  draggingOut: boolean;
  insertIndex: number;
  overDock: boolean;
};

export type NavDragPosition = {
  x: SharedValue<number>;
  y: SharedValue<number>;
};

export type NavDragLayout<Id extends string> = {
  pinnedCount: number;
  orientation: 'horizontal' | 'vertical' | 'vertical-left';
  removableTabs: Id[];
};

export type DockDragController<Id extends string> = {
  activateDrag: (id: Id, source: 'dock' | 'more', metrics: NavDragMetrics) => void;
  dragDockRect: SharedValue<DockRect | null>;
  dragLayout: SharedValue<NavDragLayout<Id>>;
  dragPosition: NavDragPosition;
  updateDragMetrics: (metrics: NavDragMetrics) => void;
};
