# NSH transcript beta

The **High-performance message list** setting selects an embedded [Native Shell](https://nsh.dev/docs/embedding/) reader for eligible local chats. iOS mounts `NshAppView` and Android mounts `NshView`. The embedded `List` virtualizes the existing React Native message rows. Changing the list leaves the conversation, current generation and composer mounted.

## Using the reader

In a [development client](../../docs/guides/local-builds.md#build-commands), open **Settings → General → High-performance message list**. The row has a **Beta** badge. The switch starts off. The device-local preference `ui.chat.nsh_transcript_enabled` applies to the current profile across chats and restarts. Turn it off in the same place to use the standard list. Both readers share the conversation’s in-memory scroll anchor. The exact line can move when text wraps differently.

Both lists render each message through the same `MessageListRow` and `renderMessage`. This keeps
the original Markdown selection menus, code controls, citations, process disclosures, attachments,
branches, translations, usage details and OpenUI cards. **More** uses the existing anchored action
menu. Changes in the toolbar manager affect both lists immediately.

Pending interactions, editing, share selection, precise quote navigation, fork dividers and model recovery use the standard list. Empty chats, previews, sheets, team and connected desktop chats keep their existing UI. A reported load error, render failure or missing acknowledgement while active retires that reader for the current window. The preference stays on.

## Ownership and limits

- Cherry owns the conversation and row content. The [channel](channel.ts) sends ordered row keys
  when the window changes, plus restoration and scroll commands. Streaming text, tool results,
  links and menu actions stay in the original React tree. The list has no message action protocol.
- The [embedded list](renderer/App.tsx) reports the mounted keys, including the cells prepared
  just outside the viewport. Cherry resolves each key against the current conversation window.
  The native hosts place each measured child in the matching `cherry.message` slot. A recycled
  cell releases its previous child. Height changes update the list as replies stream or cards expand.
- Scroll position, live tail visibility, paging and jump acknowledgements travel through the
  `transcript` callback. A jump outside the loaded window returns control to the turn navigator.
  Editing and share selection keep the standard list's gesture handling.
- [NSH limits](https://nsh.dev/docs/sandbox-and-capabilities/) apply to the embedded runtime.
  It shares the application process. The module loads only the bundled list and has no grant to
  open URLs, read files, run tools or change messages. Agent execution keeps its existing sandbox.

## Native integration

Development prebuild uses [the pinned release](upstream.json) for the CLI and SDK. It verifies downloads with SHA-256, compiles `renderer/App.tsx` with the matching CLI and packages only the embedded runtime, bytecode, manifests and license. The runtime has no development server connection. The CLI is a build tool. Its TSX uses the NSH compiler and generated declarations under `renderer/.nsh`, separate from Metro and the root React Native TypeScript configuration.

Verified archives are cached under `$XDG_CACHE_HOME/cherry-studio-app/nsh/<tag>` or `~/.cache/cherry-studio-app/nsh/<tag>`. The generated platform trees under `.cache/` are disposable. Rebuild the development client after changing the renderer, native bridge, manifest or SDK. Preview and production exclude the module and the setting.

## Renderer checks

From `modules/nsh-transcript/renderer`, run the pinned CLI's `nsh check App.tsx`, `nsh build App.tsx --out ../../../.context/nsh/compiled` and `nsh test App.test.tsx`. The last command runs the bundled UI with an in-memory host. Jest covers the list protocol, React Native adapter and shared message rendering path. These checks do not measure mobile frame times or validate device-specific integration.

## Acceptance criteria

Compare the two modes in the same client with the same saved conversation and identical reply input. Use long Chinese and English text, code, tables, a reply with tool output and a history window that can page. Confirm that a send reaches the end, streaming leaves an earlier reading position alone, history prepends keep the current message visible, and switching during a reply neither cancels it nor starts a second generation. Confirm the composer remains reachable with the keyboard open and after rotation. Check theme and text size, selection and screen readers on both platforms.

Stream an OpenUI reply between normal messages. Check that its toolbar appears once, an expanding card moves later rows without overlap, and inputs return to the correct card after scrolling away and back. Repeat with multiple cards, a history prepend and a change of session. Start a vertical drag on a card control and confirm release does not activate it. A stationary tap should activate it once.

Check that a tool approval restores the standard UI, that closing a detail returns to the same position, and that a dropped or failed reader cannot update another session. Compare time to first visible text, frame time percentiles, peak memory and retained memory after repeated toggles. Record the device, build, history size, dropped frames, missing updates and fallback count with any performance claim.
