import { routeOptions } from '../../layout/route-options';
import { EdgeGuard } from '../../materials/edge-guard';
import { supportsLiquidGlass } from '../../materials/glass-capability';
import { HeaderAction, InlineHeaderActionGroup } from './action';
import { BatchToolbar } from './batch';
import {
  OverlayToolbar,
  ToolbarHangingLabel,
  ToolbarItem,
  ToolbarTitle,
  ToolbarTitleHitArea,
} from './frame';
import { ToolbarIdentity, ToolbarSwitcher } from './identity';
import { InlineToolbar } from './inline';
import { SessionToolbar } from './session';

// Register before the first native frame so showing and hiding the header never shifts the list.
const iosOptions = {
  ...routeOptions.header,
  title: '',
  headerTransparent: true,
  headerBackground: supportsLiquidGlass() ? undefined : EdgeGuard.Toolbar,
  unstable_nativeProps: {
    // Follow the window as its appearance changes while a header is already visible.
    headerConfig: { experimental_userInterfaceStyle: 'unspecified' },
  },
} as const;

export const Toolbar = {
  iosOptions,
  Session: SessionToolbar,
  Action: HeaderAction,
  Group: InlineHeaderActionGroup,
  Inline: InlineToolbar,
  Item: ToolbarItem,
  Title: ToolbarTitle,
  TitleHitArea: ToolbarTitleHitArea,
  HangingLabel: ToolbarHangingLabel,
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
