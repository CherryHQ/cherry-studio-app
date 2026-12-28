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
- On iOS and Android, tap the bell (`testID:sidebar-notifications` or
  `testID:wide-rail-notifications`) to open `testID:notification-center-list`. Pull down to
  refresh or use the More menu to refresh or mark all as read. Tap a row to read
  `testID:notification-detail`. Supported subscription events can open the existing
  subscription sheet through `testID:notification-subscription`, and available app updates can
  open the existing update dialog through `testID:notification-app-update` while retaining upgraded
  or superseded entries quietly in history.
  See the [signed-out empty state](../../.github/images/sidebar/notification-empty.png) and
  example [unread bell](../../.github/images/sidebar/notification-entry.png),
  [inbox](../../.github/images/sidebar/notification-list.png),
  [announcement](../../.github/images/sidebar/notification-detail.png) and
  [actions](../../.github/images/sidebar/notification-actions.png) with sample messages.
- Scheduled tasks are available at `testID:sidebar-scheduled-tasks`.
- The bottom left capsule groups the avatar (`testID:sidebar-account-menu`), subscription or
  usage, and Settings (`testID:sidebar-settings`). The separate New chat button
  (`testID:sidebar-new-chat`) shows its icon and label on the right. The wide rail owns the
  account and Settings controls in wide-rail mode.
- The avatar opens sign-in or the signed-in account menu (`testID:account-menu-profile`,
  `testID:account-menu-subscription`, `testID:account-menu-feedback`,
  `testID:account-menu-switch-account`, `testID:account-menu-sign-out`).
- Eligible guests and free accounts can open Subscription directly
  (`testID:sidebar-account-menu-subscribe`). An active subscription replaces that action with
  the remaining percentage for the primary quota window, or the plan label when no window is
  available. Tap it to open usage details (`testID:sidebar-account-menu-usage`).
  See the [signed-out footer](../../.github/images/sidebar/profile-footer.png) and the
  [subscribed footer with sample quota](../../.github/images/sidebar/profile-footer-usage.png).
- Compact iOS uses the native `UITabBar` for Chat, pinned tabs, and More (`floating-nav-tab-<id>`).
  Long-pressing a pinned bottom tab opens the native UIKit menu to reorder or unpin it; holding a
  module card in More pins it to the bottom bar.
- Android and Web compact windows use `testID:floating-nav-dock` with the same tab identifiers.
  The foldable trailing rail (`testID:vertical-nav-rail`) uses `vertical-rail-tab-<id>`.
  Both surfaces support drag-to-pin, reorder, and unpin.
- More hub module cards include `testID:more-module-card-marketplace`,
  `testID:more-module-card-miniApps`, `testID:more-module-card-drawings`,
  `testID:more-module-card-files`, `testID:more-module-card-plugins`,
  `testID:more-module-card-builtinTools`, and `testID:more-module-card-devices`. The settings shortcut
  renders as a native `Stack.Toolbar.Button` addressed by its accessibility label on iOS 26+ and
  keeps `testID:more-settings-button` on earlier iOS versions and Android; the pin popover uses
  `testID:nav-pin-popover`.
- Wide icon rail (`testID:wide-nav-rail`): `testID:wide-rail-tab-chat`,
  `testID:wide-rail-tab-agents`, `testID:wide-rail-tab-marketplace`,
  `testID:wide-rail-tab-miniApps`, `testID:wide-rail-tab-drawings`,
  `testID:wide-rail-tab-files`, `testID:wide-rail-tab-plugins`,
  `testID:wide-rail-tab-builtinTools`, `testID:wide-rail-tab-devices`,
  `testID:wide-rail-subscription`, `testID:wide-rail-settings`,
  and `testID:wide-rail-account-menu`.
- Recents list controls: `testID:sidebar-recents-mode-toggle`, `testID:sidebar-select-all`.

## Verification Driver

- Focused Jest suites:
  - `pnpm test:app -- src/frontend/appShell/cloud/__tests__/AccountAvatarMenu.test.tsx --runInBand`
  - `pnpm test:app -- src/frontend/appShell/sidebar/components/__tests__/SidebarFooter.test.tsx --runInBand`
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
- Opening the notification list preserves unread dots. Reading a detail clears only that row's
  dot on this device. Signing out removes personal events while keeping applicable announcements.
  An account with no recent events can have an empty inbox when there are no current announcements.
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
