# Sidebar And Navigation

Application shell combining the conversation drawer (`testID:sidebar`, docked beside chat on wide
screens), compact bottom navigation bar, foldable trailing rail
(`testID:vertical-nav-rail`), permanent wide icon rail (`testID:wide-nav-rail`), More hub, and
caller-preserving sign-in/setup return flows.

## User Entry

- Open drawer from chat header button `testID:main-header-open-sidebar` (or swipe from screen edge;
  docked beside chat on wide window classes).
- Sidebar root: `testID:sidebar`.
- Header controls: search trigger `tap testID:sidebar-search` (opens `testID:app-search-input` /
  `testID:app-search-close`) and device switcher `testID:sidebar-device-switcher`.
- Sidebar destination entries: `testID:sidebar-scheduled-tasks`, `testID:sidebar-settings`, and
  new-conversation action `testID:sidebar-new-chat`.
- When signed out (and upgrade entries are available), the sidebar dock fuses the avatar trigger
  (`testID:sidebar-account-menu`) and subscription action (`testID:sidebar-account-menu-subscribe`)
  into one rounded pill capsule. Tapping the avatar opens sign-in directly, while tapping
  Subscription opens the subscription sheet directly. Once signed in, the subscription segment
  disappears and only the circular avatar remains, opening the account popover
  (`testID:account-menu-profile`, `testID:account-menu-subscription`, `testID:account-menu-feedback`,
  `testID:account-menu-switch-account`, `testID:account-menu-sign-out`) and cycling the avatar rim
  through the subscription and quota-window states.
  [Light and dark drawer footers](../../.github/images/sidebar/profile-footer.png)
- Compact iOS uses the native `UITabBar` for Chat, pinned tabs, and More (`floating-nav-tab-<id>`).
  Long-pressing a pinned bottom tab opens the native UIKit menu to reorder or unpin it; holding a
  module card in More pins it to the bottom bar.
- Android and Web compact windows use `testID:floating-nav-dock` with the same tab identifiers.
  The foldable trailing rail (`testID:vertical-nav-rail`) uses `vertical-rail-tab-<id>`.
  Both surfaces support drag-to-pin, reorder, and unpin.
- More hub module cards include `testID:more-module-card-skills`,
  `testID:more-module-card-drawings`, `testID:more-module-card-files`,
  `testID:more-module-card-mcp`, `testID:more-module-card-plugins`,
  `testID:more-module-card-builtinTools`, `testID:more-module-card-devices`,
  `testID:more-module-card-ssh`, and `testID:more-module-card-agentMarket`. The settings shortcut
  renders as a native `Stack.Toolbar.Button` addressed by its accessibility label on iOS 26+ and
  keeps `testID:more-settings-button` on earlier iOS versions and Android; the pin popover uses
  `testID:nav-pin-popover`.
- Wide icon rail (`testID:wide-nav-rail`): `testID:wide-rail-tab-chat`,
  `testID:wide-rail-tab-agents`, `testID:wide-rail-tab-skills`, `testID:wide-rail-tab-drawings`,
  `testID:wide-rail-tab-files`, `testID:wide-rail-tab-mcp`, `testID:wide-rail-tab-plugins`,
  `testID:wide-rail-tab-builtinTools`, `testID:wide-rail-tab-devices`, `testID:wide-rail-tab-ssh`,
  `testID:wide-rail-tab-agentMarket`, `testID:wide-rail-subscription`, `testID:wide-rail-settings`,
  and `testID:wide-rail-account-menu`.
- Recents list controls: `testID:sidebar-recents-mode-toggle`, `testID:sidebar-select-all`.

## Verification Driver

- Focused Jest suites:
  - `pnpm test:app -- src/frontend/appShell/cloud/__tests__/AccountAvatarMenu.test.tsx --runInBand`
  - `pnpm test:app -- src/frontend/appShell/sidebar/components/__tests__/SidebarProfileButton.test.tsx --runInBand`
  - `pnpm test:app -- src/frontend/appShell/search/__tests__/useAppSearchResults.test.ts --runInBand`
- Device acceptance: `agent-device` round-trip opening `testID:sidebar`, switching destinations,
  verifying the avatar ring cycles an active quota frame while `testID:account-menu-subscription`
  matches the primary quota window percentage, and returning via back gesture / Android hardware back.
- Android conversation search: run
  [sidebar-search-round-trip.yaml](../../.maestro/flows/sidebar-search-round-trip.yaml) from the
  local chat screen in a compact window. It opens and dismisses search 12 times and checks that
  each dismissal returns to the drawer.

## Observable Acceptance

- Opening the sidebar displays `testID:sidebar`, shows the cached subscription when available,
  and navigates cleanly to each destination without leaving orphaned overlays.
- If loading more matches fails, existing results stay in place. Retry requests the same page
  for the affected group. Changing the query clears the old retry action.
- Completing sign-in or provider setup triggered from a nested route returns to the caller route
  instead of dumping the user back to an unexpected root screen.
- On Android, hardware back dismisses open sheets/layers before popping the underlying route.

## Known Pitfalls

- Wide screens and foldables dock the sidebar beside chat (`useCanDockSidebar`, `FoldRegionProvider`);
  test both compact drawer mode and wide split layouts when changing shell navigation.
- Retained native navigation views can still exist in the view hierarchy after dismissal; verify
  both destination disappearance (`kind: "absent"`) and original screen landmark visibility in
  `agent-device` round-trips.
