# NSH transcript beta

The **High-performance message list** setting selects an embedded [Native Shell](https://nsh.dev/docs/embedding/) reader for the shared chat transcript. iOS mounts `NshAppView` and Android mounts `NshView`. The embedded `List` virtualizes the conversation and NSH draws every message, including the streaming reply. Changing the list leaves the conversation, current generation and composer mounted.

## Using the reader

In [development and production builds](../../docs/guides/local-builds.md#app-variants), open **Settings → General → High-performance message list**. The row has a **Beta** badge. The switch starts off. The device-local preference `ui.chat.nsh_transcript_enabled` applies to the current profile across chats and restarts. Turn it off in the same place to use the standard list. Both readers share the conversation’s in-memory scroll anchor. The exact line can move when text wraps differently.

NSH draws the header, user bubble, Markdown, code, tables, activity groups, errors, citations,
quote preview, translation, selection and toolbar. CherryUI supplies theme colors, type sizes,
avatar and attachment metrics. Both modes use the existing Cherry message state and action
handlers. The same toolbar configuration determines button order, availability and **More**
entries. NSH presents these entries with its own built-in menu. The composer, language picker,
dialogs and other controls outside the rows remain in the app.

When the local conversation supplies a card scope, settled OpenUI answers use the same
validation, expressions, form state, saved inputs and action handlers as the standard reader.
NSH draws the card controls in place. Streaming, interrupted and unscoped cards use a read-only
projection. Charts and diagrams use values or descriptions. Question and answer navigation
switches the selected branch. Multi-model previews, inline reasoning previews, specialized
tool cards, cloud recovery buttons, link navigation and custom code controls are limited to
the standard list. The embedded reader uses summaries and opens existing detail sheets where
available. These limits never change the reader during a reply.

Managed files and connected chat resources use the app's existing viewers. NSH draws image
thumbnails and attachment rows. Generated images stay in the answer and other files follow it.
Markdown can show embedded raster image data. External image links show alternative text.
The reader has no network or filesystem grant.

The setting alone selects the list. Local, team and connected desktop
conversations use NSH throughout a reply, including approvals, editing, share selection and
quote navigation. A load error, render failure or missing acknowledgement shows the existing
retry banner. Retry remounts NSH for that window. Only turning the setting off selects the
standard list.

## Ownership and limits

- Each mounted chat screen owns a single native reader through an Expo shared object. Switching
  conversations or opening another history window reuses its runtime and list. The new React
  window provides its own rows, scroll anchor and event identity. Old measurements and replies
  cannot update the new window, even when both contain the same message keys. Disabling the
  setting, unmounting the screen or retiring a failed reader releases that reader.
- Cherry owns the conversation. The [embedded list](renderer/App.tsx) reports visible, mounted
  and prefetched keys once per frame when the set changes. Each recycled slot releases only
  its own binding. Cherry subscribes to those rows and sends display data through the
  [channel](channel.ts). Updates for a row are coalesced while a packet is in flight. The
  [message renderer](renderer/messageRow.tsx) lays out the content directly and releases the
  projection when it leaves the requested range. Neither platform embeds React Native rows.
- The shared message components own process grouping, collapse preferences, tool titles, elapsed
  time and error text. The [row adapter](../../src/frontend/features/chat/components/ChatWorkspace/components/ChatNshMessage/index.tsx)
  binds the visible parts, including the source-provided usage renderer. A timer tick updates
  only the process header. Opening a tool or reasoning phase uses the app's existing detail sheet.
- The host keeps the action callbacks. An action event must match the current window, row,
  revision and a registered enabled action. Field edits use the mounted control's identity so
  rapid keystrokes can arrive before an acknowledgement. File paths, resource handles, OpenUI
  source and tool arguments stay with the host. Thumbnail and card updates travel separately
  from streaming text and are released with the row.
- Scroll position, live tail visibility, paging and jump acknowledgements travel through the
  `transcript` callback. A jump outside the loaded window returns control to the turn navigator.
  The same NSH list opens the requested history window and pages in both directions. Share
  selection supports tapping individual rows. Drag selection is limited to the standard list.
- While following a streaming reply, the NSH list scrolls to the measured end as lines grow.
  A drag, a history jump or an expanded tool interrupts following. Reduce Motion keeps the
  immediate end anchor. Streaming Markdown keeps completed blocks in place.
- [NSH limits](https://nsh.dev/docs/sandbox-and-capabilities/) apply to the embedded runtime.
  It shares the application process. The module loads only the bundled list and has no grant to
  open URLs, read files or run tools directly. Agent execution keeps its existing sandbox.

## Native integration

Prebuild uses [the pinned release](upstream.json) for the CLI and SDK. It verifies downloads with SHA-256, compiles `renderer/App.tsx` with the matching CLI and packages only the embedded runtime, bytecode, manifests and license. The runtime has no development server connection. The CLI is a build tool. Its TSX uses the NSH compiler and generated declarations under `renderer/.nsh`, separate from Metro and the root React Native TypeScript configuration.

Verified archives are cached under `$XDG_CACHE_HOME/cherry-studio-app/nsh/<tag>` or `~/.cache/cherry-studio-app/nsh/<tag>`. The generated platform trees under `.cache/` are disposable. Rebuild the app after changing the renderer, native bridge, manifest or SDK. Preview builds exclude the module and the setting.

## Renderer checks

From `modules/nsh-transcript/renderer`, run the pinned CLI's `nsh check App.tsx`, `nsh build App.tsx --out ../../../.context/nsh/compiled` and `nsh test App.test.tsx`. The last command runs the bundled UI with an in-memory host. Jest covers the list protocol, adapter, display data and shared toolbar actions. These checks do not measure mobile frame times or validate device-specific integration.

## Acceptance criteria

Compare the two modes in the same client with the same saved conversation and identical reply input. Use long Chinese and English text, code, tables, a reply with tool output and a history window that can page. Confirm that a send reaches the end, streaming leaves an earlier reading position alone, history prepends keep the current message visible, and switching during a reply neither cancels it nor starts a second generation. Confirm the composer remains reachable with the keyboard open and after rotation. Check theme and text size, selection and screen readers on both platforms.

Stream an OpenUI answer between normal messages. Change a local input, check the computed
value, scroll offscreen and back, and submit once. Confirm a remote card stays read-only.
Repeat with multiple cards, a history prepend and a session change. Verify a stale control cannot
affect another branch. Open a user image, a generated image, a document and a remote attachment.
Check that each original opens through its normal viewer and dismissing it preserves the NSH list.

With the setting on, check that approvals, editing, sharing and quote navigation keep the NSH list. After a reader failure, check that retry opens NSH and a late event cannot update another session. Compare time to first visible text, frame time percentiles, peak memory and retained memory after repeated toggles. Record the device, build, history size, dropped frames, missing updates and reader failures with any performance claim.
