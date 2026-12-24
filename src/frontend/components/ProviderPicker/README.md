# Provider Picker

`ProviderPickerDrawer` uses the same `useSearchablePickerSheet` lifecycle as the model picker.
The sheet opens at `medium`, expands to `full` on search focus and resets the search when
dismissal settles or a close is interrupted. The drawer supplies `SearchRow`, provider avatars
and the shared identity-row selection mark.

Callers supply provider identities, search text and results, selection,
localized copy and query feedback as children. The caller owns filtering, persistence and
whether selection dismisses. A caller can supply configured
providers or historical usage identities without manufacturing live connection settings.
