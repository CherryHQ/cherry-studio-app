# Search Page

This page owns presentation and route lifecycle for the transient `/search` route.

[`index.tsx`](./index.tsx) renders the request supplied by `frontend/appShell/search`. The App Shell module
owns the cross-page opening action and keeps non-serializable callbacks in memory.

## When To Use It

Take this route when a screen cannot answer the query itself: results are paginated server-side,
carry filters, or are not the rows the screen already draws. A screen that already holds everything
it can match keeps its search in place with
[Inline Search](../../components/InlineSearch/README.md) instead.

The two share their matching rules through `@/frontend/utils/search` and nothing else.

## Contract

- `useAppSearch().open(request)` pushes `/search` and resolves to either `selected` with one item or
  `cancelled`.
- Every entry opens the same route and layout. Business requests adapt their data lookup, matching,
  grouping, input placeholder, labels, optional filter state, filter controls, and result content to
  that view; they do not supply another search screen.
- The route owns a full-page result list with no navigation header, a bottom capsule query input and
  circular close button, safe-area and keyboard insets, request cancellation, pagination, result
  presses, filter placement, native-stack entry and exit, and the empty/loading/error states.
- A request that supplies `filter` gives the route one initial value and a controlled component. The
  route owns that value and passes it into every search call. The filter component also receives
  the current query so derived counts stay aligned with its results.
- While a new query or filter is loading, previous results stay mounted and dimmed. The panel
  pauses selection and pagination, hides the stale list from assistive technology, and exposes a
  loading indicator. Selection resumes when results are ready. With no previous results, the
  panel shows the full loading state.
- `useAppSearchResults.ts` owns request scheduling, cancellation, and pagination. A request may
  debounce expensive nonempty queries and return group-owned continuations. Those continuations
  are loaded explicitly beside their group, including when a bounded search has not found a match
  yet. Group insertion preserves the visible position; pagination state is consumed by continuation
  controls instead of invalidating every result row.
- An empty or whitespace-only query calls the optional `loadRecent` function. Without that function,
  it stays in the waiting state. The route never calls `search` with an empty query or implicitly
  renders the request's full data set. Recent items share result grouping and selection behavior.
- A result press always closes the route. The close button, Android system back, and the iOS pop
  gesture cancel. On a result press, the optional `onSelectionStart` callback runs before the route
  pops so its caller can prepare the covered surface. The promise resolves only after the native
  exit transition finishes.
- `AppSearchPanel` is the route's body without the route lifecycle. The wide sidebar renders it in
  the left column with the same request: a press reports the item and the panel stays open, the
  close button returns the column to the sidebar, and `isSelected` marks the result open beside it.
  Drawer layouts use the public `search/SidebarSearchPanel` entry, which loads the panel when it
  first renders without loading the route's `SearchScreen`.
- The caller alone decides what a selected item means. The search route never writes preferences,
  navigates to a business destination, toggles selection, or keeps itself open after a press; only
  the panel's caller keeps the panel open.

Sessions live in memory and the route's `searchSessionId` param carries only the search-session id;
callbacks, data, and rendered items are never serialized into navigation state. Only one app-search
session can be active. The explicit param name keeps it distinct from an Agent chat `sessionId`.

## Extension Boundary

App Search is the application's one transient single-selection search view. Extend a business
request through its search function, filter control, grouping, and result renderer. Do not add
business-specific route variants or arbitrary full-page render slots. A workflow that needs a
different interaction contract owns a separate page instead of becoming another App Search mode —
persistent in-place search is [Inline Search](../../components/InlineSearch/README.md), and
multi-selection search belongs to whichever page needs it.
