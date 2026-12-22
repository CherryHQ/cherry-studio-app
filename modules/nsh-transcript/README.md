# NSH transcript beta

The **High-performance message list** setting selects an embedded [Native Shell](https://nsh.dev/docs/embedding/) reader for eligible local chats. iOS mounts `NshAppView` and Android mounts `NshView`. The embedded `List` virtualizes rows and `TextView` renders assistant Markdown. Changing the list leaves the conversation, current generation and composer mounted.

## Using the reader

In a [development client](../../docs/guides/local-builds.md#build-commands), open **Settings → General → High-performance message list**. The row has a **Beta** badge. The switch starts off. The device-local preference `ui.chat.nsh_transcript_enabled` applies to the current profile across chats and restarts. Turn it off in the same place to use the standard list. Both readers share the conversation’s in-memory scroll anchor. The exact line can move when text wraps differently.

The reader shows questions, Markdown answers, assistant avatars, model names, timestamps, status, numbered citations, file cards and translated text. Expand the process to see reasoning previews and tool or subagent progress. Tap a step, source or attachment to open its existing Cherry detail view. Fenced code uses the native highlighter, horizontal scrolling and a copy action. The reader sends a quoted selection back to the composer.

Both lists use the same message actions. Assistant buttons follow the user's pinned order, and **More** uses the configured overflow and toolbar manager. Usage has a separate trigger on the right. Eligible questions show copy, edit and share. The native reader draws the supplied icons at the standard message glyph size and reports their IDs. Cherry checks the current row's enabled buttons before invoking a handler. The turn directory asks the reader to scroll first. If the target is outside the current history window, the usual navigator loads it.

Pending interactions, editing, share selection, precise quote navigation, fork dividers and model recovery use the standard list. Empty chats, previews, sheets, team and connected desktop chats keep their existing UI. A reported load error, render failure or missing acknowledgement while active retires that reader for the current window. The preference stays on.

## Embedded message content

Ordinary answers use the original agent and model header. Visible translations use the original translation component. Each section has its own measured slot. Only mounted cells, including the list’s overscan, subscribe to toolbar state. Branch groups, edited question versions, questions with quote previews or attachment reports, and rows with source-owned attachment controls use the original interactive row.

A local assistant reply containing an OpenUI card uses the existing React Native message row inside the NSH list, including while the card is streaming. NSH keeps the other messages, scrolling, history loading and jump targets. A user question or an ordinary code sample that mentions OpenUI stays in the reader.

The reader gets an ID and placeholder for the whole interactive reply. Its mounted cells request React rows by ID, including the cells being prepared just outside the viewport. Cherry resolves each request against the current window. React owns the row content, toolbar and card inputs in the same conversation tree. The iOS and Android hosts attach each measured child to its matching `cherry.message` slot and report size changes to NSH. When the list reassigns a cell it releases the old child. Card state uses the existing conversation, message and block scope.

## Ownership and limits

- The conversation source owns history, streaming, persistence and actions. `ChatWorkspace` reconciles pending sends and visible rows. [The projection](../../src/frontend/features/chat/components/ChatWorkspace/utils/nshRows.ts) passes display text, opaque message IDs, roles, status and presentation metadata. Visible text, titles and images may contain sensitive content. The projection omits raw tool arguments and results, full reasoning records, file objects, session objects and credentials. Cherry resolves thumbnails and bounded reasoning previews for visible rows using the file and Agent services. The reader drops these previews after they leave view or the user closes the process.
- [The channel](channel.ts) sends a full initial window, then changes against the last acknowledged snapshot. It keeps at most one packet in flight and coalesces later snapshots. Appends carry the text suffix and can retain existing metadata. Edits replace the row. Paging sends the new order and new rows. A newly mounted engine starts from a full snapshot.
- [The bundled reader](renderer/App.tsx) accepts data only. The manifest and both hosts expose one callback named `transcript`. It carries layout and jump acknowledgements, position, visible content requests, history requests and typed user actions. [The action handler](../../src/frontend/features/chat/components/ChatWorkspace/hooks/useNshMessageActions.ts) resolves message and part identifiers against the current window. The reader disables HTML and image loading in Markdown. It reports links, code and selections to Cherry. Cherry resolves citation numbers, opens eligible web links and owns the clipboard.
- The reader has no grant to use the network, open URLs, read files, run tools or modify messages. [NSH limits](https://nsh.dev/docs/sandbox-and-capabilities/) apply to its embedded runtime. It shares the application process. Keep the execution sandbox and all Agent decisions in their existing owners. Never load model-supplied scripts, bytecode or downloaded packages through this module.

## Native integration

Development prebuild uses [the pinned release](upstream.json) for the CLI and SDK. It verifies downloads with SHA-256, compiles `renderer/App.tsx` with the matching CLI and packages only the embedded runtime, bytecode, manifests and license. The runtime has no development server connection. The CLI is a build tool. Its TSX uses the NSH compiler and generated declarations under `renderer/.nsh`, separate from Metro and the root React Native TypeScript configuration.

Verified archives are cached under `$XDG_CACHE_HOME/cherry-studio-app/nsh/<tag>` or `~/.cache/cherry-studio-app/nsh/<tag>`. The generated platform trees under `.cache/` are disposable. Rebuild the development client after changing the renderer, native bridge, manifest or SDK. Preview and production exclude the module and the setting.

## Renderer checks

From `modules/nsh-transcript/renderer`, run the pinned CLI's `nsh check App.tsx`, `nsh build App.tsx --out ../../../.context/nsh/compiled` and `nsh test App.test.tsx`. The last command runs the bundled UI with an in-memory host. Jest exercises the message projection, protocol, React Native adapter, action routing and supporting components separately. These checks do not measure mobile frame times or validate device-specific integration.

## Acceptance criteria

Compare the two modes in the same client with the same saved conversation and identical reply input. Use long Chinese and English text, code, tables, a reply with tool output and a history window that can page. Confirm that a send reaches the end, streaming leaves an earlier reading position alone, history prepends keep the current message visible, and switching during a reply neither cancels it nor starts a second generation. Confirm the composer remains reachable with the keyboard open and after rotation. Check theme and text size, selection and screen readers on both platforms.

Stream an OpenUI reply between normal messages. Check that its toolbar appears once, an expanding card moves later rows without overlap, and inputs return to the correct card after scrolling away and back. Repeat with multiple cards, a history prepend and a change of session. Start a vertical drag on a card control and confirm release does not activate it. A stationary tap should activate it once.

Check that a tool approval restores the standard UI, that closing a detail returns to the same position, and that a dropped or failed reader cannot update another session. Compare time to first visible text, frame time percentiles, peak memory and retained memory after repeated toggles. Record the device, build, history size, dropped frames, missing updates and fallback count with any performance claim.
