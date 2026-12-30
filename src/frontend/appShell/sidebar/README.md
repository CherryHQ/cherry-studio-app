# Sidebar

This App Shell module owns the drawer navigation surface, recent Agent Sessions, and bottom dock.
It is app-wide navigation infrastructure rather than a route page.

In compact windows the drawer is a temporary overlay spanning the full available window width
inside any trailing safe area (with a 280-point minimum), and is dismissed via the header close
button or swipe gesture. Wide windows (see [layout](../layout/README.md)) make
it a permanent column beside the content region, divided by a hairline. CherryUI resolves
the list width, search pane width, fold gap and reserved space with `useSidebarLayout`. Its
`useDrawerAppearance` owns the native gesture threshold, colors and overlay width.
`SidebarColumnProvider` owns whether the column shows the sidebar or search, and the
`ui.sidebar.collapsed` preference. A partly folded Duo ignores that preference: hiding the column
would leave the chat across the fold.

The header's leading sidebar button is the one entry for every width. `SidebarToggleProvider` wraps
the drawer and publishes its current action through `useSidebarToggle`,
exported from `@/frontend/appShell/sidebar/toggle` so headers do not load the sidebar UI: `open`
for the overlay, `hide` or `show` for a wide column, and nothing when inactive or held by a fold. Wide windows keep the drawer in permanent mode. A hidden sidebar stays mounted outside the
layout row, so it can return without rebuilding its lists. Swiping
opens the front overlay in compact windows over the stationary content and scrim. Navigation state reports a permanent drawer as closed, so visibility comes from
`useSidebarPresence`: `persistent`, `open`, or `closed`. Selection mode, the title marquee, and read
receipts use it instead of the raw drawer status.

In a wide window the sidebar stays beside every page in the content region, so its actions read the
content stack when they run. Agents, Paintings, Plugins, Marketplace, and Settings push above
the chat, or take the place of the destination already open, and the matching row or Settings button
shows selected through `resolveSidebarDestination`. Selecting the same page and chat context keeps
the existing page mounted. In compact windows, a page entry closes the drawer and starts navigation
in the same tap. With the chat covered, the sidebar remains mounted outside the content row and
the page transition is the only visible motion. An external launch still waits for the overlay to
close, and a newer action can cancel it. Conversation rows, New chat, device switching,
and Files first pop the content region back to the chat. Plugins and Marketplace act for the chat beside
the sidebar, or the one a page covers, which `ChatSourceProvider` keeps as `localChat`; the provider
also keeps the covered chat's source, so the sidebar does not switch catalogs while Settings fills
the content region. Files opens the [file pane](../pane/README.md) in place of the sidebar and stays
selected while the pane is open beside the chat. In compact windows the `/library` page carries the
current local chat, so its previews can add files to that chat.

The floating dock insets from the sidebar's leading safe area only. The column sits at the window's
leading edge, so a trailing safe area such as an iPhone Duo's status bar never reaches it.
On a plain background, `Drawer.Body` extends beneath the transparent floating `Drawer.Footer` with
bottom padding that keeps the final row reachable above the dock; with a photo, the list clips
above the controls while the artwork stays visible behind them. `Drawer.Footer` mounts a subtle
bottom `ProgressiveBlur` and native `ProgressiveBlur.EdgeContainer`, leaving the dock row
transparent between the left and right pill surfaces. `Drawer.Panel` wraps `Drawer.Body`,
`Drawer.Header`, and `Drawer.Footer` in a `ProgressiveBlur.Scope`. On iOS 26+, `Drawer.Header`
attaches official
UIKit `UIScrollEdgeElementContainerInteraction` via `ProgressiveBlur.EdgeContainer` to
`Drawer.Body`'s `UIScrollView`; on Android API 31+, `Drawer.Header`'s `ProgressiveBlur` and
floating `Surface` buttons sample `Drawer.Body`'s single GPU `RenderNode`.
`Drawer.Header` places the title row below the top safe area, except where the chat header
fills that inset (an upright iPhone Duo inner display) or keeps its own margin below a zero inset
(the same display on its side); there the row centers on the header's controls.

The circular search button beside the sidebar title opens the shared `/search` page for all phone
conversations (`local` and overlaid `team` chats) in compact windows (using route replacement when switching away from `/team`). In wide windows the same request renders as `AppSearchPanel` in
the left column: selecting a result opens its chat beside the panel and marks it, and the close button
returns the column to the sidebar. Before a query is entered, it shows the ten most recently active conversations.
Title matches use the cursor-paginated `/agent-sessions?q=...` collection and message matches use
`/search/contents`.
Nonempty input waits 250ms before querying. Each group advances through its own "Load more" action;
an empty message batch with more history offers "Continue searching". Message previews are compact
excerpts around the first keyword and keep code text intact. Selecting a title opens its Session; selecting a message also
carries its message id and a fresh navigation request id so repeated selections locate it again.
The `/search` page uses the shared transient selection contract and closes before opening the chat.

The sidebar owns conversation browsing, rename, and individual deletion. There is no separate
Session history/management route or chat-header history action.

Session rows use `ContextMenu.Trigger`, backed by Gesture Handler's `Pressable`. CherryUI owns the
Android relation that makes the row's tap wait for the menu's long press to fail; a committed hold
cancels the pending tap ([#1541](https://github.com/CherryHQ/cherry-studio-app/issues/1541)).
`ContextMenuLink` composes navigation and accessibility actions without owning gesture state.
Selection mode uses the same press target outside the menu. iOS keeps native menu recognition.

Multi-select deletion removes sessions serially so active work settles before its rows are deleted.
Deleted rows hide immediately, and each removal's catalog change notification refreshes the lists;
selection never refreshes them itself. Failed deletions remain selected for retry.

The recent-list menu switches between the conversation list and conversations grouped by Agent.
General settings owns `ui.sidebar.session_tree_enabled`, enabled by default. With it enabled,
local conversation rows with forks form collapsible groups under their main conversation in both
views. With it disabled, both views list main and branch conversations separately by each
conversation's latest activity, using the complete catalog rather than flattening loaded child
pages. Changing this preference resets list pagination and releases child queries; query caches and
local pagination cursors keep the two modes separate. The destination picker retains tree grouping.
The root row opens its conversation; its separate disclosure target expands only its direct
children. Each expanded node owns an independently paginated metadata query, ordered by creation
time and id so new replies do not move sibling nodes. Collapsing it releases the child queries.
Root groups are paginated by the family's latest activity. A lightweight root-first path read
restores the selected conversation's ancestors when the drawer opens, including ancestors outside
the loaded pages. It never loads transcripts. Relationship rails use the ordinary row's measured
height and retain 12-point indentation for every generation. `Drawer.Body` owns the
vertical viewport and measures mounted rows against its native content view after layout changes;
the catalog's actual depth supplies their horizontal coordinates. As a row crosses the visible top
edge below the floating header, the common offset interpolates toward the next row's depth. Text,
nodes and rails move together, returning to the ordinary gutter across headers and gaps. This is
scroll-driven UI-thread layout with no horizontal gesture, scrollbar, path toolbar or extra easing;
it does not change selection, hierarchy, expansion or pagination. The row canvas grows by the
current offset so text truncation and status stay inside its fixed trailing edge. Native measurements
publish as a complete batch; stale batches are discarded when rows change or unmount.
A row stops moving left once its own indentation is consumed, so shallower siblings below a deep
top row retain the beginning of their titles. Text and rails share this row-local boundary.
The navigation and native menu targets stay outside that moving canvas at the viewport's width;
their content callback places only row content and rails inside it. Native menu previews therefore
use the visible row bounds, including at deep offsets.
Selection uses the existing whole-row surface, with no additional selected label or branch count.
Every Agent group starts collapsed, including the current chat's. In local, overlaid `team`, and desktop (`remote`) catalogs,
tapping an Agent's header toggles its conversations without navigating; multiple groups can stay open. When expanded in the sidebar,
the group opens with a "New session" action row aligned to the Agent's text column and dispatched by
conversation source (`local`, `team`, or `desktop`) through `createNewConversationHref` and
`SidebarActions.startNewConversation`, followed by that Agent's sessions (queried only while
expanded, showing five initially and appending ten per "Load more" tap; empty groups omit the
redundant empty-list placeholder because the new-session row is already shown).
Conversation rows share selection and navigation; status, rename and deletion are supplied by the
source preview contract. Local previews retain these capabilities without opening transcripts.
Status consumes space only while present: progress uses a spinner, failure an alert icon, and
unread completion a dot; pending approval or input keeps a short translated label. Full labels
remain in each row's accessibility value. Default and read-completed rows have no status slot.
The disclosure stays at the same trailing edge at every depth, with no empty disclosure slot on
leaves. A collapsed family or Agent group shows its highest-priority status; expanded nodes show
their own status and leave descendant hints with the visible child rows. Status hints never
fetch child pages or transcripts.
Remote previews currently omit them because the desktop catalog does not supply them. Agent header labels
toggle their groups. The chat header's new-chat action opens a draft, where the user can
select an Agent.
Within Agent groups, ordinary conversation titles and pagination actions share the Agent's text
column. Branch rails start in that column, with titles following their node. Grouped rows keep the
avatar column empty; the ordinary conversation list has no avatar column and retains its original
left gutter. Selection surfaces keep the same outer gutters across groups. The navigation/menu
target and disclosure are siblings: a tap on the disclosure only expands or collapses, long press
on the conversation opens its existing native menu, and scrolling cancels those actions through
the shared gesture owners. In selection mode, the main target toggles the checkbox while disclosure
remains available for selecting descendants; all targets disable during deletion.
The bottom dock retains its existing iOS progressive blur. Its explicit stacking order keeps
scrolling rows and disclosure targets behind the controls. The container retains `box-none` touch
handling: controls own their taps, while gaps keep the existing pass-through behavior. The body's
existing bottom padding keeps the final conversation reachable above the dock.

The drawer title names whose chats it shows: "Cherry Studio" for this phone (unifying local and overlaid enterprise Team chats under one phone source), or the selected
desktop's name. The name always reads in full and never ends in an ellipsis: a long one shrinks
from 24 to at most 18 points, and one that still overflows is clipped and scrolls by in a single
marquee lap each time the drawer opens or the name changes (`Drawer.Title` documents the motion;
reduced motion keeps it still). Without a paired desktop (`connections.length === 0`) it stays plain text with no switcher chevron. Once any desktop is saved, a centered
disclosure chevron follows it and tapping opens a native menu listing "Cherry Studio" first, then
every saved desktop, with a separate "Manage devices" entry that opens Device Connections; pairing,
renaming and removal stay in Settings. The Conversations/Agents menu only switches the list view.
`ChatSourceProvider` shares `ui.sidebar.recent_view_mode` across phone `local` and `team` chats while tracking `lastPhoneKind` and last chat target per source, and keeps desktop `remoteViewMode` separate: returning to `"Cherry Studio"` resumes whichever phone kind (`local` or `team`) was most recently open, returning to the last desktop resumes its chat, while another desktop opens at its catalog. Phone recents mount `SidebarConversationList` inside local `ConversationSourceBoundary` plus `TeamCatalogOverlayProvider`, merging local and Team entries (`mergeCatalogAgents` / `mergeCatalogSessions`), wrapping each Team Agent group or flat Team session row in `ConversationSourceScope` for its owning source, marking Team entries with a neutral `CloudMark`, and keeping local-only multi-select registration limited to local sessions. Remote sources mount `SidebarConversationList` inside desktop `ConversationSourceBoundary` without phone search or Team overlays.
`SidebarDesktopSource` owns only connection framing.
The original local sidebar is the visual and interaction baseline across sources. Agent headers
keep the full-width avatar/name/disclosure row. The bottom dock groups the avatar, subscription
or usage action and Settings in one `chrome` pill capsule on the left, paired with the separate New
chat pill on the right over the transparent floating dock row. In wide-rail mode the rail owns
account and Settings actions.

The avatar opens sign-in or the account menu. Eligible guests and free accounts can open the
subscription page directly. Once Cloud confirms a paid entitlement, the dock and menu use the
same primary quota window and open the usage page through `openSettingsSubpage`. Cloud matches
the account's quota pools to plan metadata by allocation ID when available. The dock shows 0%
when exhausted and the plan label when no quota window is available. The avatar rim cycles
between the subscription artwork and that same percentage. Rotation pauses while hidden, in
the background or during selection. Reduce Motion keeps the percentage static.
Usage details list all windows.
The account menu checks for stale data when visible in the foreground and rechecks expiry on
resume. A temporary refresh failure keeps the last confirmed subscription until it expires.

Row gutters, text columns, selection/pressed surfaces, empty/loading/error spacing and pagination feedback
follow the local presentation. Avatar rendering is shared; desktop emoji is preserved, while a source without avatar metadata uses
the common fallback.
A connected PC is represented by a green status dot beside the list view heading, with the device
name retained in its accessibility label. Connection problems keep their message and recovery
action. Source switching stays inside the drawer chat stack. On a desktop, the drawer shows only
what exists there: the search button and the Agents, Paintings, Plugins, Marketplace and Library rows are hidden
because they manage this phone.

Conversation source acquisition and loaded content share the same header frame, including a reserved status
dot slot. For remote sources, one 200 ms loading-feedback delay spans controller acquisition, connection, and the first
list request; it never delays data. Normal connecting/reconnecting states do not insert a banner
above the list. Pending queries do not render empty rows, and cached lists remain
visible if a background refresh fails. Device discovery must finish before showing the unpaired
empty state.

Opening the compact sidebar briefly prepares the most recently selected eligible desktop, or the only eligible
paired desktop. The eight-second foreground lease shares the normal connection manager and cannot
create an Android notification or override a manual disconnect. Agent mode can prepare one metadata
page for that authorization binding. Session mode prepares only the channel because proving task
membership can require multiple catalog pages. Closing the sidebar or backgrounding releases the
speculative demand; an actual selection retains its own lease.

Both catalogs use appShell/conversation hooks and ConversationSourceBoundary. Rows receive
Agent summaries and ConversationRefs, and navigation uses the common conversation address helper.
Device selection still reads the pairing directory; action availability comes from the conversation
source. Local Data API metadata changes invalidate the catalog; lightweight Host status and read marks
update individual rows. Search availability is supplied by the sidebar navigation owner. Concurrent readers share catalog requests. The last reader cancels unfinished reads and releases
connection demand; completed metadata remains briefly in memory for reopening the sidebar.

`ConversationDestinationList`, exported from the module root, reuses those same Agent groups,
conversation queries, pagination and row frames for a caller-owned destination choice. It requires
`ConversationSourceBoundary`; it does not require drawer actions or sidebar selection state. In
this explicit consumer, pressing the Agent name/avatar chooses a new conversation under that Agent,
and a separate disclosure target expands its conversations. Pressing a conversation reports its
summary to the caller without closing a drawer or mounting rename/delete/multiselect controls.
The ordinary sidebar retains its full-row expansion and management behavior. The name and
arrow are sibling press targets; scroll cancellation remains with Gesture Handler and the shared
scroll interaction boundary. The picker changes neither row typography nor the avatar/text columns.
Its caller owns scrolling; without `Drawer.Body`, the shared row frames keep their
ordinary static indentation and do not acquire the drawer's automatic horizontal following.
