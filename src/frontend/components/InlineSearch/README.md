# Inline Search

This module owns the search field a screen keeps in place above its own content, the shared
content/sheet search row (`SearchRow`), the query behind it, and the one place that decides how
each platform draws it.

## Public Interface

- `InlineSearch`, `InlineSearchProps`, `SearchRow`, `SearchRowProps`, `useInlineSearch`,
  `InlineSearchOptions`, and `InlineSearchState` are exported from `index.ts`.
- Callers should import from `@/frontend/components/InlineSearch`.
- App-shell callers that cannot depend on `expo-router` or `appShell` (such as
  `DiagnosticModelPicker`) import `SearchRow` directly from
  `@/frontend/components/InlineSearch/SearchRow`.

## Contract

- **Prefer native iOS `Stack.SearchBar` for screen-level search.** `InlineSearch` is placed between
  the screen's `RouteHeader` and its content. On narrow iOS native-stack screens (`layout="screen"`,
  outside `ReadingFrame` wide columns and inline `PaneChrome`), iOS mounts `Stack.SearchBar`. On
  wide reading columns, inline panes, `layout="embedded"`, and Android, it renders `InlineSearchField`
  (`SearchRow` with `Picker.Search` + CherryUI `SearchField`).
- **Use `SearchRow` for bottom-sheet pickers and embedded forms** (`ModelPickerDrawer`,
  `RemoteModelPicker`, `ProviderPickerDrawer`, `AgentPickerSheet`, `DiagnosticModelPicker`,
  `OnboardingModelList`). Business callers pass `variant`, `placement`, optional `leadingIcon`,
  sibling `trailing` controls (such as capability filters), `maxLength`, and `onSubmit` instead of
  importing CherryUI `SearchField` directly in product code.
- **Keep header actions reachable when needed.** Pass `hideNavigationBar={false}` on screens whose
  header submit action (such as provider model synchronization `Apply`/`Update`) must remain visible
  while the iOS native search bar is focused.
- The field and the query are separable. `useInlineSearch` owns the query and the filtering;
  `InlineSearch` draws the input. A screen that filters server-side takes the component alone, and a
  screen whose field lives somewhere unusual takes the hook alone.
- Mount search with the header, outside the list's loading, error, and empty branches. Data arriving
  or a query returning no matches must not add or remove the native search bar.
- The query is controlled on both platforms. Parent updates — including an initial non-empty value,
  `maxLength` clamping, and later clears or restores — synchronize into the native iOS search bar.
- A screen that hides search for a mode, such as multi-select editing, unmounts the component. There
  is no `hidden` prop: unmounting removes the field, including any native header options on iOS.
- Matching is keyword-based, not substring-based, through `@/frontend/utils/search`. `gpt 4o` finds
  `GPT-4o`, and a query may span an item's fields.
- `isFiltering` separates "nothing matched" from "nothing exists yet". Screens need both empty
  states and they do not say the same thing.

## Organization

- `InlineSearch.ios.tsx` chooses placement using `useReadingWidthConstrained` and `usePaneChrome`,
  and skips mounting `Stack.SearchBar` during `useIsPreview`. Narrow native screens mount
  `Stack.SearchBar` via `useNativeSearchAppearance()`; wide windows and inline panes render
  `InlineSearchField`.
- [`SearchRow/index.tsx`](./SearchRow/index.tsx) composes CherryUI `Picker.Search` and `SearchField` with localized defaults,
  `maxLength`, `onSubmit`, deduplicated `onClear`, optional `leadingIcon`, and sibling `trailing`.
- [`InlineSearchField/index.tsx`](./InlineSearchField/index.tsx) delegates to `SearchRow`; `InlineSearch.android.tsx` always uses it.
- `InlineSearch.types.ts` holds the shared controlled props for both `InlineSearch` and `SearchRow`.
- `useInlineSearch.ts` holds the query state and the filtering, and nothing about placement.

## Extension Boundary

This is the persistent, in-place search for one screen's own content or a sheet/embedded picker.
Transient single-selection search that opens its own view (such as conversations and installed
skills) belongs to [Search Page](../../features/search/README.md).
