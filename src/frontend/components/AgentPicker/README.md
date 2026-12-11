# AgentPicker

`AgentPickerSheet` is the shared Agent choice sheet for local chat, desktop chat and SSH handoff.
It retains the existing avatar/name/model rows, selected state, loading/error/empty presentation,
optional pagination and optional edit/create actions. Callers own the catalog and navigation.

The caller controls `open` and sets it to `false` in `onClose`. A changed selection is dispatched
immediately after requesting dismissal. The Agent pinned to the top is captured on opening and
stays pinned through dismissal. Edit and create actions run once dismissal settles, before the
optional `onClosed` callback. Reopening discards any pending edit or create action.

Async handoff work lives with the caller so unmounting the sheet does not cancel it. SSH supplies
standard Agents only, its existing title and its standard-Agent empty message. Header callers
retain their existing management actions and source catalogs.
