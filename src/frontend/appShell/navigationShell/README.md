# Navigation Shell

This App Shell module owns route selection, the manifest, dock pinning and drag state. It selects the
window posture and projects the allowed items and actions into CherryUI’s `NavigationDock`. The package
owns the chrome, gestures and clearance geometry.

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
- Internal helpers (`dockTabs`, `navRouteManifest`, `shellMode`, `useNavigationDock`) remain private to
  the module; external callers must not import internal leaves directly.

## Platform Navigator

- [MainTabsNavigator](./MainTabsNavigator/MainTabsNavigator.tsx) uses `KeepAliveTabDeck` on Android
  and Web (and `IosTabDeck` on iOS) with a hidden tab bar so visited module stacks stay mounted
  with memoized inactive scenes while `FloatingNavDock`, `VerticalNavRail`, and `WideNavRail` drive
  navigation.
- Compact iOS windows render CherryUI's borderless `BottomTabBar` inside `FloatingNavDock` (flat
  `76×44pt` capsule pill with `24pt` icons at rest and a GPU SkSL Liquid Glass loupe with
  Snell refraction and chromatic dispersion during switching and scrubbing). Android and Web render
  the shared horizontal strip. Wide and foldable postures hide the bottom dock and use their respective rails.
