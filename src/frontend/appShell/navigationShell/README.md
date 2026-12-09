# Navigation Shell

This App Shell module owns the responsive root navigation chrome (compact bottom bar, foldable
vertical rail, and wide-window rail), shared route manifest, dock pinning/drag state, and dock
clearance hooks.

## Public Interface

- `@/frontend/appShell/navigationShell` exports the navigation shell provider, UI surfaces
  (`MainTabsNavigator`, `FloatingNavDock`, `FloatingDragOverlay`, `VerticalNavRail`, `WideNavRail`,
  `NavPinPopover`, `NavIcon`, `NavCardBadge`, `NavRouteHeaderScope`, `BackgroundKeyboardDismissBridge`), navigator registration
  helpers, and the public state hooks and layout constants. Raw React context objects stay omitted from the barrel.
- [`mainTabsRouter.ts`](./mainTabsRouter.ts) owns tab history and cross-tab return behavior for
  both navigator variants.
- `@/frontend/appShell/navigationShell/state` is the pure/hook sub-entry for features, shared
  components, sibling App Shell modules, and tests that read shell mode, route specs
  (`NAV_ROUTE_MANIFEST`, `SidebarNavDestination`), dock clearance hooks, focused local edge-back
  hooks (`useLocalEdgeBack`, `useHasLocalEdgeBack`), or context providers without loading the dock
  and rail UI components.
- Internal helpers (`dockTabs`, `navRouteManifest`, `shellMode`, `NavTabStrip`) remain private to
  the module; external callers must not import internal leaves directly.

## Platform Navigators

- [iOS](./MainTabsNavigator/MainTabsNavigator.ios.tsx) uses React Native Screens' UIKit
  `UITabBarController`. Compact windows show the icon-only Liquid Glass bar on iOS 26 and later.
  The bar contains Chat, the pinned destinations, and More. Long-pressing a pinned bottom tab uses
  `modules/tab-bar-menu`'s native `UIContextMenuInteraction` to reorder or unpin in place with
  UIKit's animated tab updates. Visited unpinned destinations share More's screen container. Wide
  and foldable postures hide the bar and use their respective rails.
- [Android and Web](./MainTabsNavigator/MainTabsNavigator.tsx) use Expo Router's JS tabs with a
  hidden tab bar and render `FloatingNavDock` in compact windows.
