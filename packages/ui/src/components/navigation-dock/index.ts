import { DockBadge } from './badge';
import { BottomDock } from './bottom';
import { DockDrag } from './drag';
import { DockDragHandle } from './drag-handle';
import { DockMenu } from './menu';
import { DockRail } from './rail';
import { RailAction, WideDock } from './wide';

export const NavigationDock = {
  Bottom: BottomDock,
  Rail: DockRail,
  Wide: WideDock,
  Action: RailAction,
  Drag: DockDrag,
  DragHandle: DockDragHandle,
  Badge: DockBadge,
  Menu: DockMenu,
};
