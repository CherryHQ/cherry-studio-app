# Navigation Shell

This App Shell module owns route selection, the manifest, dock pinning and drag state. It selects the
window posture and projects the allowed items and actions into CherryUI’s `NavigationDock`. The package
owns the chrome, gestures and clearance geometry.

## Public Interface

- `@/frontend/appShell/navigationShell` exports the navigation shell provider, UI surfaces
  (`MainTabsNavigator`, `FloatingNavDock`, `FloatingDragOverlay`, `VerticalNavRail`, `WideNavRail`,
  `NavPinPopover`, `NavIcon`, `NavCardBadge`, `NavRouteHeaderScope`, `BackgroundKeyboardDismissBridge`), navigator registration
  helpers, `CHAT_ROOT_ROUTE_NAMES`, and the public state hooks and layout constants. Raw React context objects stay omitted from the barrel.
- [`mainTabsRouter.ts`](./mainTabsRouter.ts) owns tab history and cross-tab return behavior for
  both navigator variants.
- `@/frontend/appShell/navigationShell/state` is the pure/hook sub-entry for features, shared
  components, sibling App Shell modules, and tests that read shell mode, route specs
  (`NAV_ROUTE_MANIFEST`, `CHAT_ROOT_ROUTE_NAMES`, `SidebarNavDestination`), dock clearance hooks, focused local edge-back
  hooks (`useLocalEdgeBack`, `useHasLocalEdgeBack`), or context providers without loading the dock
  and rail UI components.
- Internal helpers (`dockTabs`, `navRouteManifest`, `shellMode`, `useNavigationDock`) remain private to
  the module; external callers must not import internal leaves directly.

## Platform Navigator

- [MainTabsNavigator](./MainTabsNavigator/MainTabsNavigator.tsx) uses Expo Router's JS tabs with a
  hidden tab bar, `detachInactiveScreens={false}`, and `appearance.tabs` (`peer`, `animation: 'fade'`) on Android and Web so visited
  module stacks stay mounted inside `RNSScreenContainer` while `FloatingNavDock`, `VerticalNavRail`,
  and `WideNavRail` drive navigation without intercepting Android system edge-back.
- [MainTabsNavigator.ios](./MainTabsNavigator/MainTabsNavigator.ios.tsx) renders CherryUI's
  `IosTabDeck` with static `ScreenContainer` child order (`[...moreRoutes, ...otherRoutes]`),
  `resolveIosTabTransitionMode` (`fade` for peer switches and `wide-rail` or mutated exiting stacks;
  `push`/`pop` horizontal slides for `More` ↔ unpinned modules), and
  preserves leading-edge swipe-back for unpinned modules over More, cross-tab pushed screens, and
  focused local back layers. `CHAT_ROOT_ROUTE_NAMES` (`index`, `remote`, `team`) stay excluded from
  cold non-root tab edge-back.
- Compact iOS windows render CherryUI's borderless `BottomTabBar` inside `FloatingNavDock` (flat
  `76×44pt` capsule pill with `24pt` icons at rest and a GPU SkSL Liquid Glass loupe with
  Snell refraction and chromatic dispersion during switching and scrubbing). Android uses the same
  loupe. Web renders a horizontal strip. Wide and foldable postures use their respective rails.
- At the focused compact chat root on iOS and Android, reading older messages folds the strip
  into the chat button alongside an empty composer. Tapping the button restores the strip in
  place. Scrolling toward the latest messages or resuming follow also restores it. The shell
  keeps the current selection, pinned order and measured clearance throughout the transition.
