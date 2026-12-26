# Navigation And Insets

This reference defines Cherry Studio Mobile navigation gestures, Android predictive back,
edge-to-edge layout, and safe-area/inset strategy. Terms follow
[Domain Language](./domain-language.md).

## Principles

- The [route manifest](../../src/frontend/appShell/navigationShell/manifest/index.ts) declares static
  screen order for both platforms and the wide rail. Settings belongs to the drawer. Chat and Agents
  stay outside the More grid. Keep saved pin IDs and their migrations in preferences. Dynamic MiniApp
  pins resolve to the existing MiniApps route through `dockTabs.ts`.
- Android edge back is a platform-native capability. Cherry Mobile does not simulate edge-swipe back in JavaScript.
- Expo Router `Stack` / React Navigation native-stack bridges native screen stacks and back animations through `react-native-screens`.
- Edge-to-edge is a platform window layout capability. The app is responsible for fitting headers, chat input, message lists, sheets, and keyboard areas against insets.
- System gesture zones belong to the system. Product horizontal gestures must not compete with Android screen edges.
- Whether a route has a native header is declared with the route in its layout, so the first frame
  already has it. A screen does not create or remove the header as it mounts; `Stack.Screen`
  options inside a screen set header content, or switch the header for a mode the user enters,
  such as image editing. Android 0.5.1 left the empty app bar of a chat header removed at mount in
  place, pushing the whole chat below the window.
- Back interception is limited to explicit product states such as unsaved edits, active generation confirmation, or dangerous action confirmation, and to layers inside a route that Android back dismisses first, such as the file pane, an expanded answer, sidebar selection, or the template stage.
- Layers inside a route take Android back through `useFocusedBackPress` from
  `src/frontend/appShell/navigation`, so they hold it only while their route is focused. A route
  pushed over the layer keeps the layer mounted underneath, and Android calls the latest listener
  first, so an unfocused listener would take back from the visible route.
- Opening a detail page or a temporary workflow preserves its source page with push navigation.
  Settings sign-in, device pairing and desktop provider import follow this rule. The sidebar's
  first-level destination switching retains its separate no-history contract below.
- A workflow owns its continuation, cancellation and completion targets. Scan → pairing and retry
  replace the transient step, retaining the page that opened the flow. Cancellation pops to that
  retained page, with an explicit target for cold entries. Completion dismisses to an existing
  destination, or replaces the transient step when the destination is absent. A missing repair
  connection returns to the device list instead of its removed detail.
- First-use admission and its committed setup steps keep replacement navigation: completed setup
  must not reappear in ordinary back history. Back within its preparation stages follows the
  persisted onboarding progress rather than replaying completed native routes.
- Login carries an internal `returnTo`. Its browser and callback paths close the same login flow;
  callbacks never choose a universal homepage. Account expiry opens the same real login route,
  while an opaque account gate hides restricted content without unmounting the root navigator or
  its drafts. Same-profile reauthentication returns to the original page. Changing profiles still
  reloads JavaScript and never restores another profile's navigation intent.
- The target priority and cancellation rules between system gestures, scrolling, app-defined pan,
  long press, tap, and text selection are in
  [Interaction And Gesture Arbitration](./interaction-and-gesture-arbitration.md) (`Status: design`).
- Route-level sheets are reserved for page-like flows; no current route uses one. Every model
  selection entry uses `ModelPickerDrawer`, including its in-place search.

## Android Back Gesture

Left/right edge back on Android devices is handled by system navigation gestures. Cherry Mobile only declares navigation structure and screen options:

```tsx
<Stack
  screenOptions={{
    headerShown: false,
  }}
/>
```

Back navigation should use the native stack. Do not add a global `PanGestureHandler` or custom full-screen back gesture on Android just to imitate iOS interactive pop.

## Predictive Back

Android predictive back preview is a system capability, not an app-drawn animation. Expo exposes it through:

```json
{
  "expo": {
    "android": {
      "predictiveBackGestureEnabled": false
    }
  }
}
```

For v1, keep `false` as the conservative default. Enable it after navigation structure, modal behavior, unsaved state, and active generation state are stable, then validate on real devices.

Before enabling it, verify:

- Normal root-stack and nested feature-stack back shows the correct preview.
- Returning from a root-pushed feature screen targets the chat surface.
- Modal / sheet dismissal matches platform expectations.
- Local `BackHandler` usage does not break system preview.
- Active generation, unsaved edits, and dangerous confirmations can block or confirm back correctly.

## Current Navigation Shape

- `src/app/_layout.tsx` owns the app root wrappers: gesture handler root, keyboard provider,
  `QueryProvider`, `AppBootstrapProvider`, `AppBootstrapGate`, navigation theme, bottom sheet
  provider, and the root Stack.
- The root Stack hosts the `(drawer)` group (header hidden) plus window-level `login`,
  `auth/callback`, `home`, `onboarding`, `search`, `files/[fileEntryId]`, and the transparent `share`
  modal, which cover the whole
  window, sidebar included. Sharing uses the common BottomSheet above its source screen.
- [The drawer shell](../../src/app/%28drawer%29/_layout.tsx) owns a Stack with the
  [content group](../../src/app/%28drawer%29/%28content%29/_layout.tsx) as its initial route and
  [Settings](../../src/app/%28drawer%29/settings/_layout.tsx) above it. The content group owns the
  Drawer navigator. Its single scene, [(main)](../../src/app/%28drawer%29/%28content%29/%28main%29/_layout.tsx),
  is a Stack starting at the keep-alive [(tabs)](../../src/app/%28drawer%29/%28content%29/%28main%29/%28tabs%29/_layout.tsx)
  group (`(chat)`, `agents`, `skills`, `mini-apps`, `drawings`, `library`, `plugins`, `tools`,
  `devices`, and `more`),
  with secondary overlays (`scheduled-tasks`, `trash`, and `paintings`) pushed above it. Route
  groups are omitted from public URLs. [MainTabsNavigator](../../src/frontend/appShell/navigationShell/MainTabsNavigator/MainTabsNavigator.tsx)
  renders a hidden keep-alive tab navigator while `FloatingNavDock` shows the bottom navigation
  dock in compact posture. CherryUI `NavigationDock.Bottom` renders its borderless `BottomTabBar`
  with a transient Liquid Glass switching lens on iOS and Android, and a tab strip on Web.
  Wide and foldable postures hide it
  and show `WideNavRail` or `VerticalNavRail`.
- Opening an unpinned module from More (「更多」) switches keep-alive tabs. The module root returns
  to More via the header Back action, Android system Back, or iOS leading-edge swipe-back (which
  reveals More underneath during the drag). Cross-tab pushed screens, compact `/scheduled-tasks`,
  and focused local back layers registered with `useLocalEdgeBack` also support iOS leading-edge
  swipe-back, while top-level pinned tabs and More retain their iOS drawer swipe. Child screens
  inside each module and overlays in `(main)` retain native Stack swipe-back where the platform
  supports it.
- In a compact window, ordinary sidebar destinations close the drawer. Settings pushes a card
  above the drawer, and Search pushes above the drawer shell. Back or a cancelled search reveals
  the same open drawer. A changed destination after Settings, or selecting a search result,
  closes the drawer and reveals the destination. Nested Settings pages draw their own headers and
  return within the Settings Stack before back reaches the drawer.
- In a wide window the rail and permanent sidebar column sit beside the shell Stack. The rail
  prepares the destination in `(main)` before popping Settings, with animations disabled for
  peer switches. Pairing and import keep their source pages. Opening desktop chat from device
  details dismisses Settings to the existing content scene.
- The chat surface is the drawer's initial scene. Its nested native Stack hosts the toolbar.
  The main stack owns `ChatProvider` so local drafts and in-flight submissions survive replacing
  a chat route. Each chat page subscribes to its Session while mounted.
- Route files stay thin and re-export exact page boundaries from `src/frontend/features`.

## Unified Route Transitions

Every navigator and screen selects its transition from the package-internal `RouteTransitionRole`
contract inside `@cherrystudio/ui/layout` (`useStackAppearance` and semantic `routeOptions`
helpers). Business code and individual `_layout.tsx` files must not hand-write raw transition,
presentation, sheet, or gesture keys; `cherry-navigation/no-raw-route-transition` and
`cherry-navigation/require-layout-appearance` enforce this in Oxlint (including local `const`
references, spreads, `useMemo`/`useCallback`, aliased imports, `<*.Screen>`, `<Drawer>`, and
navigation `.setOptions()`). `routeTransitionContract.test.ts` dynamically checks all `_layout.tsx`
files and callback routes, plus the 7 known legacy pure redirect routes.

| Role | Usage | Normal (iOS / Android) | Reduce Motion | Gesture |
| --- | --- | --- | --- | --- |
| `drill` | Hierarchical push (settings children, details, editors, file viewer, AI usage, pushed chat, `/subscription`, non-expired `/login`) | iOS `default` / Android `slide_from_right` | `fade` (iOS `200ms`, Android `150ms` XML) | Inherits stack default (omits `gestureEnabled` so locks are never clobbered) |
| `peer` | Dock/rail `(tabs)` switches, chat root source switches (`/`, `/remote`, `/team`) | Cross-fade (iOS `140ms` / Android `Tabs` `150ms`), instant for iOS tabs using native glass | `none` | `gestureEnabled: false` |
| `step` | Linear wizard entry & replacement (`onboarding` root & steps) | `fade` (iOS `200ms`, Android `150ms` XML) | `none` | `gestureEnabled: false` |
| `search` | `/search` root route | `fade_from_bottom` (iOS `250ms`, Android XML `350ms` in / `250ms` out; Android `transparentModal`) | `fade` (iOS `200ms`, Android `150ms` XML) | `gestureEnabled: true` |
| `hostOverlay` | Child-owned dismissal surfaces (`/share`, `/drawings/templates`) | `transparentModal` + `none` | Owned by child | `gestureEnabled: false` |
| `instant` | OAuth/deep-link callbacks, pure redirects, expired auth gate (`locked`) | `none`, header hidden | `none` | Optional lock |
| `adaptivePanel` | `settings`, `scheduled-tasks` | Compact = `drill`, wide-rail = `peer` | Follows resolved role | Compact `true`, wide `false` |

`animationDuration` is honored on iOS; Android `react-native-screens` ignores `setTransitionDuration`
and uses its built-in XML resources. `/search` prefers native `transitionEnd` and keeps
`searchExitFallbackDelay` (`266ms`) only as a fallback.

`/home/ai-usage` and `/home/ai-usage-records` intentionally dropped their legacy
`fullScreenGestureEnabled: true` override so every stack screen shares one standard edge-back
gesture policy (note: iOS 26 enables full-screen pop by default natively in `react-native-screens`,
while earlier iOS versions use leading-edge pop).

Inside `(tabs)`, Android/Web keep Expo Router `<Tabs detachInactiveScreens={false}>` with
`appearance.tabs` (`peer`, 150ms native-driver cross-fade; note upstream Expo Router 58.0.29
`useAnimatedHashMap` initializes first-ever lazy tab route keys at progress `0`, so the initial
visit snaps opaque while subsequent switches cross-fade), while iOS keeps `IosTabDeck` with
static `ScreenContainer` child order (`[...moreRoutes, ...otherRoutes]`) and
`CHAT_ROOT_ROUTE_NAMES` (`index`, `remote`, `team`) shared with `(chat)/_layout.tsx` (which uses
`conversationRoot` at index 0 and `conversationPushed` above index 0). On iOS compact/vertical-rail
postures, `resolveIosTabTransitionMode` plays a horizontal push/pop slide (`250ms`, `easing.sheet`)
for `More` ↔ unpinned module transitions (distinguishing the Mini Apps Hub `index` from pinned
`pinned/[appId]` runners, skipping replay after an interactive edge-back commit, and returning
`'instant'` to snap cleanly and detach exiting tabs immediately when their nested stack was
synchronously mutated). Peer switches normally cross-fade in paint order over `140ms`. Under
Reduce Motion, peers switch immediately and `More` ↔ unpinned modules fade over `200ms`.

With native Liquid Glass active, `IosTabDeck` replaces both fades with immediate switches.
It keeps each screen opaque even while detached so UIKit can install glass as soon as the
screen reattaches. Horizontal slides and interactive edge-back keep their usual motion.

## Window Sizes

`useWindowClass` in the [app-shell layout](../../src/frontend/appShell/layout/README.md) resolves
each window to `compact` or `wide` from its width, both horizontal safe areas, and the rendered text
size. Device identity never decides layout, so iPad Split View, Android tablets, and foldable inner
displays follow the width they actually have. An iPad 11" or 13" is wide in both orientations; an
iPad mini and an iPhone Duo's inner display are compact upright and wide on their side.

Compact windows keep the overlay drawer. It spans the full available window width inside any
trailing safe area (with a 280-point minimum) and is dismissed via the header close button or swipe
gesture. A wide window places the rail and a permanent column beside the content Stack. The
column hosts the 280-point sidebar alongside Chat and Settings, or the file pane or conversation
search at the file pane width. The chat header's sidebar button
(`RouteHeaderProvider rootAction="drawer"`) shows or hides the column. Its setting persists across
launches and changes in window size. While an iPhone Duo is partly folded, the column fills the
leading side of the fold so the chat fits on the other side. The chat header keeps New chat at every
width. The rail switches first-level destinations without animation or accumulating peer pages.
Child pages still push and lead with back. Resizing preserves the mounted content Stack and any
open destination.

In wide windows, Files opens the [file pane](../../src/frontend/appShell/pane/README.md) beside the
current chat instead of pushing `/library`. The pane takes the left column while the chat is
focused, and the sidebar returns when the pane closes or a page covers the chat. File previews
replace the list inside the pane. The pane belongs to the drawer group, so it hides with a desktop
chat source and in compact windows, and pages above the chat keep opening their own viewer page. A
pane preview can expand over the chat's space; the chat stays mounted behind it. While the chat is
focused, Android back first returns an expanded preview beside the chat, then leaves the preview,
then the pane. On a partly folded iPhone Duo the left column, sidebar or pane, ends at the fold.

The app-shell [page frames](../../src/frontend/appShell/layout/README.md) constrain reading/composer
and form/management content to 720 points, inside the horizontal safe area. They
retain the same mounted page tree during rotation and resizing. Galleries measure their own list
viewport and grow their column count from two as space permits; image previews and picker grids
also measure their own region instead of assuming it fills the window.

The iPad device family supports all four orientations and does not require full screen. On phones,
native configuration allows system landscape rotation so `react-native-screens` can keep standard
routes in `portrait_up` while full-screen viewer/canvas routes (`mini-apps/[appId]`,
`files/[fileEntryId]`, `mermaid-diagram`, and focused painting boards) follow system rotation.
Tablets and unfolded displays (`sw600dp` / short edge `>= 600pt`, and iPad) remain unrestricted.
The Android `withTabletOrientation` config plugin supplies a portrait orientation resource for
phones and an unspecified orientation in `values-sw600dp`, with resizing enabled. These native
declarations require a rebuilt development client. Android 16 may override orientation restrictions
on large displays; layout follows the actual available region.

## Page Identity And Cached Data

Every route-bound entity or semantic selection defines a complete page identity, such as a
Provider id, Agent id, Session id, or usage date. Route parameters are parsed before content renders,
and query keys include that complete identity even while their observers are disabled.

When identity changes on a reused route instance, local forms, search text, filters, pending actions,
and other entity-owned state reset through a keyed component boundary. Data from a different
identity must not be used as placeholder data. Cached data for the same identity may render while it
refreshes in the background when that product surface permits stale-while-revalidate behavior.

The `/paintings` route distinguishes an existing task from a new editing draft. A task is identified
by `paintingId`; an edit or resize is identified by its unique `handoff` token, with `paintingId`
only selecting the source painting/model. When generation is admitted, the route clears `handoff`
and adopts the new task's `paintingId` without remounting its composer. Task notification navigation
can then reuse that page, while another edit always owns a fresh draft.

Stack pages that show one entity declare that identity through the stack's `getId`: the file viewer
by `fileEntryId`, the painting viewer by `paintingId` plus `fileEntryId`, and the Agent editor by
`agentId`. Pushing an identity that is already open reuses its page, so repeated taps cannot stack
copies. Blank canvases and new drafts have no identity; their entry points push only while the
source page is still focused.

## Chat Identity Contract

The chat route has two complete identities:

- A Session is `{ kind: 'session', sessionId }`.
- A draft is `{ kind: 'draft', agentId }`.

Every in-app entry constructs one of these targets through `chatHref` or `chatRouteParams`. A
Session link identifies its conversation by `sessionId`; the destination reads the Session entity to derive its Agent
for presentation and composer behavior. Drafts have no Session entity yet, so `agentId` is their
complete route identity. If a Session no longer exists, the destination uses the same draft or
no-Agent fallbacks as an identity-free launch.

A message search result additionally carries `messageId` and `messageRequestId`. These describe a
one-time viewport destination, not another conversation/composer identity. The message window
loads the target and its neighbors directly, pages both older and newer, and gives the list an
explicit initial scroll target. A fresh request id permits selecting the same result again.

Opening `/` without an identity opens a draft for the first available Agent, or the no-Agent empty
state if none exists. Existing Sessions do not select the launch destination. Resolution renders a
loading state while Agents load, never a previous identity's content or the no-Agent empty state as
a loading placeholder. Explicit Session links still open the requested conversation.

| Entry | Destination |
| --- | --- |
| Sidebar Session row or title search result | That Session id |
| Sidebar search entry | Global conversation search on `/search` |
| Message search result | Its Session and message id |
| Sidebar dock or chat-header new-chat action | Draft for the current available Agent, otherwise the first Agent |
| Agent-list row | That Agent's editor |
| Assistant-message fork | The returned fork Session id |

The Agent list manages Agent definitions; the chat drawer owns Agent switching. The chat header
only displays the current Agent. Keep those responsibilities distinct when adding future Agent
entry points.

Correctness belongs to the destination screen and its query/local-state identity. Press-time
prefetching may improve latency, but navigation must not wait behind a global coordinator or route
guard.

Provider setup follows the same rule. Entry points pass their internal href as `returnTo`, including
the identity parameter when the destination requires one; the catalog, credentials form, and
model-selection step carry it forward. Completion dismisses to that href, or replaces the current
screen with it when it is not already in the stack. The no-Agent chat empty state uses
`/agents/new`, because configuring a provider alone cannot create the Agent required by a chat
draft.

## Picker Sheets

Short, single-level local pickers use the package-owned
`@cherrystudio/ui/components` `BottomSheet`, a focused wrapper over
`@swmansion/react-native-bottom-sheet`'s `ModalBottomSheet`. It owns the drag handle, title,
scrim, card geometry, safe areas, swipe/scrim dismissal, Android back, and accessibility escape.
Feature-level picker components pass their content into this shell, while screen callers only pass
open/close and selection state.

The sheet fills the horizontal safe area up to a 720-point maximum and stays centered at the window's
bottom edge without a bottom gap or bottom corner radii. Only its exposed top corners use a 32-point
radius. The native host retains the full-window scrim; tapping the transparent space beside the card
uses the same guarded close action as the scrim above it. The background extends behind the bottom
system UI, while the shell applies bottom safe-area padding to its content. Its maximum height stays
12 points below the top safe area. Resizing changes card geometry within the same mounted sheet.

Component sheets use the shared `compact`, `medium`, `large`, and `full` height specs (40%, 60%,
80%, and 100% of available height). Features choose or dynamically switch the semantic size; they
do not calculate screen height or pass native detents.

Multi-level component sheets keep their current page in the owning feature and replace their content
inside the same physical sheet. They pass `backAction` only while a nested page is visible; the
shared shell owns the consistent header placement but does not expose a navigation stack.

Agent editing, painting input, provider connectivity checks, and model settings all open
`ModelPickerDrawer`, the one model-selection view. Its search field filters the grouped catalog in
place. Focusing search expands the sheet from `medium` to `full`; clearing search, dismissing the
keyboard, changing filters, or scrolling retains the current height until the user drags the sheet
back down or dismisses it.

The app has two search shapes, and which one a screen takes follows from where the answer lives.

A screen that already holds everything it can match keeps its search in place, through
`components/InlineSearch`. The field sits between the screen's `RouteHeader` and its content: iOS
mounts `Stack.SearchBar` with `placement="stacked"` when the safe window width fits the form column.
Above the 720-point form limit, iOS draws CherryUI's `SearchField` inside that column, aligned with
the results, and the Agent list uses an opaque header to reserve space above it. Android always
draws the content field. Android's own header search bar exists but arrives
as a toolbar menu item, pinned right of the screen's actions and styled by the platform rather than
by CherryUI, so it is deliberately not used. Agent list, model-service list, MCP server list, AI
usage call details, marketplace browse screens, provider model pull, and file library search are
all this shape; file library keeps search embedded despite its filters and paged query because the
library screen owns the category selection and renders results in place without opening `/search`.

Search that has to leave the screen to find its answer — because results are paginated server-side,
carry filters, or are not the rows the screen already draws — uses the root `/search` route. It is
one fixed view: callers adapt data, matching, optional filters, and result content rather than
supplying business-specific search screens. Native back or an interactive pop cancels without
calling business logic; selection resolves only after the route's exit transition completes. The
route has no navigation header: it owns a bottom query input and close button, with the result list
above them. It handles safe-area and keyboard insets at that boundary. Empty queries only load
recent items when the request supplies `loadRecent`; they never trigger a full search. Session
search and provider model search are this shape.

The two share their matching rules through `frontend/utils/search`, which is keyword-based: a query
splits on whitespace and every keyword has to appear across an item's searchable fields. They share
nothing else.

Route-level sheets remain appropriate for page-like flows that need navigation history, deep
linking, or system-back dismissal semantics. Settings uses a normal card in the drawer shell
with its own nested Stack. Local pickers use the shared component sheet.

Do not write raw `presentation`, `sheetAllowedDetents`, `sheetInitialDetentIndex`, or
`sheetCornerRadius` options directly in `<Stack.Screen>`. Route-level sheets and transitions must
be added as named semantic roles in `packages/ui/src/layout/route-transitions.ts` and exposed
through `useStackAppearance()`; local pickers use CherryUI's `BottomSheet`.

App search uses a full-window root stack route. On Android it uses `transparentModal` with an opaque
background so opening search keeps its source fragment attached. This avoids removing and attaching
the drawer shell during repeated search transitions. iOS uses a stack card. Both platforms keep
the same entry, selection dismissal, and system back contract.

## Component Sheet Boundary

Component-level bottom sheets are only for local, short-lived panels that do not need navigation history, such as a few quick actions, local filters, or temporary action menus.

Do not add more growing pickers as JavaScript bottom sheets unless the flow explicitly does not need system back preview, deep linking, page-like dismissal semantics, or navigation history. JS sheets usually need their own `BackHandler`, which weakens Android predictive back continuity.

## Edge-to-Edge And Insets

Android edge-to-edge should not be avoided by pinning a system navigation bar background color. Cherry Mobile must handle layout explicitly:

- Top headers avoid the status bar inset.
- Chat input handles both bottom inset and keyboard inset.
- Message list `contentContainerStyle` leaves room for chat input and bottom inset.
- Full-screen pages, image previews, modals, and sheets explicitly choose whether they draw behind system bars.
- Sheets opened from chat input should not leave keyboard, bottom inset, and sheet detents fighting each other.

## Gesture Conflict Boundaries

- Do not place product gestures that require horizontal swiping on the left/right screen edge.
- Drawers, message swipe actions, carousels, and media scrubbers should start from content areas, not the system edge zone.
- If a page must use an edge horizontal gesture, validate on Android that system back remains intact.
- iOS interactive pop and Android system back are not the same product contract; do not flatten them into one JavaScript gesture.

Current horizontal gestures, such as Session-row swipe actions, start inside content areas. The
overlay drawer accepts a full-width open swipe (`swipeEdgeWidth` spans the screen) on compact
roots that have a drawer button. A covering Settings or Search card uses native back gestures.
The drawer pan commits after the platform scroll threshold, so native horizontal scroll surfaces
inside chat (markdown tables, code blocks, math) claim their own touches first and cancel the
drawer. On Android, the drawer gesture coexists with system edge back and must be re-validated
whenever predictive back is enabled.

## Acceptance

- Android system edge back works in normal screens, nested stacks, and modal/sheet flows.
- Back targets, animations, and product confirmation states are predictable before and after enabling predictive back.
- Compact drawer roots expose the sidebar button and full-width drawer gesture. Closing Settings
  or cancelling Search from the drawer reveals it still open. Selecting a result or navigating
  to a different conversation closes it. Resizing preserves the chat, its draft, scroll position,
  and any open destination.
- In wide windows, Files and file previews open beside the chat without changing its
  route, draft, or scroll position; closing and reopening the pane keeps the list's place.
  Expanding a preview and returning to chat keeps the same draft and scroll position, and Add to
  current chat attaches the file once without changing the draft text.
- In edge-to-edge mode, headers, chat input, and message lists are not obscured by the status bar, navigation bar, or keyboard.
- Opening model selection from chat input keeps the picker stable; focusing or clearing in-place
  search changes the sheet size without a competing route, back handler, or inset jump.
- Product horizontal gestures do not steal system edge back.
- A scroll that begins on an interactive row does not also navigate, open a contextual menu, or
  start native text selection.
- Only screens with explicit product reasons use local back interception.
