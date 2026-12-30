import { DockBadge } from './badge';
import { BottomDock } from './bottom';
import { DockDrag } from './drag';
import { DockDragHandle } from './drag-handle';
import { DockImageIcon } from './image-icon';
import { DockMenu } from './menu';
import { DockRail } from './rail';
import { ReadingProvider } from './reading-provider';
import { RailAction, WideDock } from './wide';

export const NavigationDock = {
  ReadingProvider,
  Bottom: BottomDock,
  Rail: DockRail,
  Wide: WideDock,
  Action: RailAction,
  Drag: DockDrag,
  DragHandle: DockDragHandle,
  Badge: DockBadge,
  ImageIcon: DockImageIcon,
  Menu: DockMenu,
};
