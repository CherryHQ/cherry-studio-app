# Headers

CherryUI `Toolbar` owns targets, surfaces, agent label width, inline layout and selection controls. The shell supplies route policy, native toolbar children, labels and callbacks.

This module owns Expo Router header adapters used by the app screens.

## Public Interface

- `RouteHeader`, `RouteHeaderProvider`, `MainHeader`, `MainHeaderView`, `UnifiedAgentPicker`,
  `HeaderToolbarAction`, `HeaderActionGroup`, `HeaderChrome`, `HeaderIconButton`, and
  `headerScreenOptions` are exported from `index.ts`.
- Screens import from `@/frontend/appShell/header`. Shared forms may use the public
  `@/frontend/appShell/header/RouteHeader` sub-entry to avoid loading `MainHeader` and its Agent
  editor dependency.

## Organization

- Route layouts declare the root screen's leading behavior with `RouteHeaderProvider`. The root
  stack uses back, the `(chat)` stack uses the drawer action, and the content region beside the
  sidebar uses back in compact windows and the drawer action in wide ones, where the sidebar column
  moves between first-level pages. Any screen above a stack's root resolves to back, and a page that
  intercepts back keeps it even at a drawer root.
- The drawer action is the sidebar button from `useSidebarToggle`
  (`@/frontend/appShell/sidebar/toggle`): it opens the overlay in a compact window and hides or
  shows the column in a wide one, with one glyph and a label for each. It is absent while the file
  pane or a fold holds the column. `MainHeader` always ends with New chat, at every width.
- Business screens declare only titles,
  right-side actions, and exceptional back interception, and inherit their leading action from the
  provider. When no navigation history exists, the default back action replaces to `/`.
- The right side defaults to empty. Business screens choose `menu`, `icon`, or `label` according to
  the action semantics; multiple secondary actions belong in a menu, while save/done remain direct.
- Management selection uses `RouteHeader.selection`: the header replaces the normal title and
  actions with the selected count and one leading exit action. `MainHeader.selection` uses the
  same count/single-exit contract in local and desktop chat, while retaining each platform's existing
  transparent-header owner. Commit actions for forms and
  pickers remain feature-owned.
- `components/HeaderChrome` is the single native placement boundary. Android mounts actions through
  native-stack options, while iOS mounts the same actions through `Stack.Toolbar`. A page rendered in
  a side pane (see `PaneChromeProvider` in `appShell/layout`) has no native-stack screen, so the same
  props render as an inline row instead, and the route leading action yields to the pane's exit
  unless the page declares its own back step.
- `components/HeaderAction` maps CherryUI actions to native toolbar children. `Toolbar.Action`
  owns the `icon`, `label`, `menu`, and `custom` presentation and interaction states.
- `components/HeaderActionGroup` is the platform gateway for adjacent top actions. Callers declare
  placement, tone, and actions without choosing a platform: iOS delegates the group surface to the
  native toolbar, while Android draws the Cherry fallback surface.
- `MainHeaderView` keeps a thin platform adapter because Android draws an ultra-thin blurred overlay
  above the scrolling chat scene, while iOS uses the native transparent toolbar. Android 12 and
  newer sample the chat surface through Expo Blur; older releases fall back to the material tint.
  The Android blur fades to fully transparent at the lower edge so it does not split the header and
  message canvas into separate visual surfaces. Both adapters mount the same action lists from
  `useMainHeaderActions`, so platform files only own how the surface is mounted. Each adapter also
  exports `mainHeaderScreenOptions`, which the chat stack declares with its routes: Android never
  creates the native toolbar, and iOS starts with the transparent one. The Android view sets no
  screen options, and the iOS view only toggles that transparent toolbar for `hidden`.
- `headerScreenOptions` owns native top-header invariants. Top headers are separator-free on both
  platforms, and self-drawn headers do not add bottom borders or elevation.
- Top-bar controls share one Cherry action size and grouping contract. iOS lets the native toolbar
  draw its shared glass background where supported and adds token-colored translucent surfaces on
  older systems. Android supplies the matching fallback surface: one action forms a circle when it
  is an icon, while a label action and adjacent actions form a capsule. The visible surface stays
  36dp tall inside non-overlapping Android touch targets; short label targets keep a 64dp minimum
  width so their inset surface cannot collapse into a circle. Default surfaces use the card token
  and a compact shadow so their complete outline remains visible against the header; inverse
  surfaces use constant contrast because they sit over uncontrolled media.
- `MainHeaderAgentLabel` is the one exception to the black-icon rule: it carries the current
  Agent's avatar, so the chat identifies its Agent the same way the Agent list does. A compact
  avatar and medium-weight single-line name sit in a capsule beside the leading menu action on
  the left on both platforms, without a disclosure chevron. iOS lets the native toolbar own the
  glass material where supported, and older iOS versions add a progressive blur and translucent
  action surfaces behind the native toolbar; a spacer separates the capsule from the menu action.
  The Expo Router patch preserves spacer indices when converting header items, so native screens
  inserts each spacer between the intended custom views instead of before both buttons;
  Android draws a borderless translucent card tint over the header's existing blur,
  in the flexible space between the action groups. The capsule reuses that blur without another
  blur view or sampling target; Android versions below 12 retain the translucent material fallback.
  Long names truncate at the end, and cloud Team Agents show a neutral `CloudMark` indicator beside the name (`isCloud`). In local chat the capsule opens the shared auto-saving Agent
  editor as a handle-only sheet; in Team chat the capsule opens the readonly `TeamAgentDetailSheet` without an extra info button in the trailing toolbar. In wide-rail layouts, an independent `bot` button with a compact `chevron-down` (`MainHeaderAgentSwitch`) is available for local and Team chats and opens `UnifiedAgentPicker`, merging local and overlaid Team Agents into `AgentPickerSheet` with live search (`SearchField`), per-row edit actions for local Agents only, and fixed Create footer. Compact phone layouts omit that header switcher trigger and switch Agents through the drawer or `/agents` tabs. The picker is also shared
  with SSH. Remote and Team entries omit local management callbacks and stay selection-only, while source-aware selection distinguishes local vs Team Agents cleanly. Selecting the
  current Agent in its current source only closes the picker.
  Switching within a draft preserves text and attachments,
  while switching from an existing Session opens a draft for that Agent. The upper-right new-chat
  action always starts a blank draft with the current Agent, including from an unsent draft.
  Remote capsules retain their catalog picker and selection behavior. The sheet owns presentation and pagination controls, while
  callers own navigation and source observation. Unknown remote/team model metadata is not shown as an
  unconfigured model.

`MainHeader` supplies local Agent data to `MainHeaderView`; Team chat supplies cloud Team Agent data via `MainHeaderView`; and remote chat supplies PC Agent data
to the same view. The source adapters do not duplicate platform chrome.

On iOS 26 and later, every native header renders icon and menu actions that carry a `nativeIcon`
as standard `Stack.Toolbar.Button` and `Stack.Toolbar.Menu` items rather than custom views, through
`renderHeaderToolbarItem`, so the system can place them where the window keeps its controls: on an
iPhone Duo, the vertical rail under the status bar. `nativeIcon` is a template image of the same
glyph as the action's React icon, never a substitute SF Symbol. The native adapter uses template
rendering so toolbar tint follows the theme. Header-only images in `assets/header-toolbar` retain
the existing 18pt glyphs at 1x, 2x and 3x; regenerate them with
`pnpm exec tsx scripts/generateHeaderToolbarIcons.ts` when their source geometry changes.
A native menu keeps the custom menu's
sections, checked items and destructive items. The Agent capsule, labels, custom elements and
actions without a native image (such as the GitHub mark, or a translation still in progress) stay
custom views and remain at the top, as Apple's guidance keeps labeled controls in the horizontal
bar. Toolbar items are written as direct children of `Stack.Toolbar`, because Expo reads them
before rendering. Older systems keep the custom views with their fallback surfaces, and Android
headers and pane headers render inline as before.
