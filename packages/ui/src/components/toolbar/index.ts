import { HeaderAction, InlineHeaderActionGroup } from './action';
import { BatchToolbar } from './batch';
import { OverlayToolbar, ToolbarItem, ToolbarTitle } from './frame';
import { ToolbarIdentity, ToolbarSwitcher } from './identity';
import { InlineToolbar } from './inline';
import { SessionToolbar } from './session';

export const Toolbar = {
  Session: SessionToolbar,
  Action: HeaderAction,
  Group: InlineHeaderActionGroup,
  Inline: InlineToolbar,
  Item: ToolbarItem,
  Title: ToolbarTitle,
  Overlay: OverlayToolbar,
  Identity: ToolbarIdentity,
  Switcher: ToolbarSwitcher,
  Batch: BatchToolbar,
};
export { HeaderIconButton } from './action';
export type { BatchAction } from './batch';
export type {
  HeaderActionTone,
  HeaderNativeIcon,
  HeaderToolbarAction,
  InlineToolbarProps,
} from './toolbar.types';
