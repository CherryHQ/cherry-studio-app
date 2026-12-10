# System Entry

The app shell owns one foreground consumer for native shares. It starts only after the bootstrap
and router gates are ready. `SystemEntryBridge` wraps the root navigator and retains one unsent
share in React context while `/share-destination` chooses its destination. Later shares stay in
`useSystemEntryClaims` or native staging.

A share is composer content, not a submission. The destination page consumes
`useSystemShareDestination` and the sidebar's `ConversationDestinationList`. Choosing an Agent
opens its draft; choosing a conversation adds a composer handoff to that Session. Nothing is sent
until the user sends it. The destination list owns Agent loading, empty and error states; opening
the page does not wait for an Agent query. Route parameters carry a memory-only handoff token,
never shared text, file paths or callback functions.

`useSystemEntryClaims` owns the claim loop. A resolved claim reserves the native entry until
`SystemEntryBridge` settles it: confirming a destination runs `accept(id)` to import attachments into
the library and hands the result to chat, while closing or navigating back runs `discard(id)` to
drop native staging without touching the user's file library. Unaccepted shares remain staged on
app disposal so they can resume on next foreground. The bridge delivers claims through the latest
render, holds them while the shell cannot open them, runs a queued claim once the current one
settles, and uses a synchronous phase guard to keep the next share queued until the current
destination route has left.

The route push keeps the previous chat mounted. A handoff back into that Session appends without
losing its live draft. Drafts in conversations that are not mounted are not persisted by this flow.
Choosing a destination imports and dismisses to chat, which replaces the current page when chat is
not in the stack. Close, system back and an interactive pop discard this share when the
destination route exits, leaving the previous route, file library and composer unchanged. A
cancelled share does not reopen on foreground. All content remains transient, as with composer
handoffs; this is not durable per-conversation draft storage.

`useSystemEntryReceiving` reports an accepted share that is currently importing, so app-shell
surfaces can reflect active share import progress.
