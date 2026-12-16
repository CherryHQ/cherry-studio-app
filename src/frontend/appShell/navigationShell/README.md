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
- [`getMainTabHeaderOptions`](./mainTabHeaderOptions.ts) provides shared native-stack header
  options for titled top-level tab stacks (`(tabs)/*`).
- `@/frontend/appShell/navigationShell/state` is the pure/hook sub-entry for features, shared
  components, sibling App Shell modules, and tests that read shell mode, route specs
  (`NAV_ROUTE_MANIFEST`, `SidebarNavDestination`), dock clearance hooks, focused local edge-back
  hooks (`useLocalEdgeBack`, `useHasLocalEdgeBack`), or context providers without loading the dock
  and rail UI components.
- Internal helpers (`dockTabs`, `navRouteManifest`, `shellMode`, `NavTabStrip`) remain private to
  the module; external callers must not import internal leaves directly.

## Platform Navigator

- [MainTabsNavigator](./MainTabsNavigator/MainTabsNavigator.tsx) uses Expo Router's JS tabs with a
  hidden tab bar across iOS, Android, and Web so visited module stacks stay mounted inside
  `RNSScreenContainer` while `FloatingNavDock`, `VerticalNavRail`, and `WideNavRail` drive
  navigation.
- Compact iOS windows render CherryUI's borderless `BottomTabBar` inside `FloatingNavDock` (flat
  `76×44pt` capsule pill with `24pt` icons at rest and a GPU SkSL Liquid Glass loupe with
  Snell refraction and chromatic dispersion during switching and scrubbing). Android and Web render
  `NavTabStrip`. Wide and foldable postures hide the bottom dock and use their respective rails.
