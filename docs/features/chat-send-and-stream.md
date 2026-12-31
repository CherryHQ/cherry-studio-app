# Chat Send And Stream

Primary conversation workspace where the user composes prompts, attaches tools/files/skills/prompts,
queues follow-up inputs during an active turn, observes streaming replies, quotes answer excerpts,
translates messages, and responds to agent tool/user-question sheets.

## User Entry

- Default landing screen after onboarding (`testID:chat-background`, `testID:chat-composer`,
  `testID:chat-composer-send`, `testID:chat-composer-stop`, `testID:chat-message-stopped`).
- Composer tools menu (`testID:composer-menu`) opens `testID:chat-tools-sheet`, linking to:
  - Camera opens the system camera, then Crop (`testID:chat-camera-crop-sheet`) after a capture.
  - File workspace (`testID:chat-file-workspace`), Plugins (`testID:chat-composer-plugins` -> `testID:chat-plugin-sheet`),
    Skills (`testID:chat-composer-skills` -> `testID:chat-skill-sheet`), Prompts (`testID:chat-composer-prompts` -> `testID:chat-prompt-sheet`),
    SSH (`testID:chat-composer-ssh` -> `testID:chat-ssh-sheet`).
- Reasoning effort gauge (`testID:chat-input-effort-gauge`), queued inputs (`testID:chat-input-queue`,
  `testID:chat-input-queue-toggle`, `testID:queue-take-back`, `testID:queue-detail-remove`).
- Assistant replies expose `testID:assistant-message-toolbar`, quote preview (`testID:chat-quote-preview`),
  message translation (`testID:message-translation`, `testID:message-translation-copy`, `testID:message-translation-language-menu`,
  `testID:message-translation-collapse`), and interactive question sheets (`testID:user-question-sheet`,
  `testID:user-question-previous`, `testID:user-question-next`, `testID:user-question-action`, `testID:user-question-custom`).

## Verification Driver

- Code-level streaming/state-machine regression suites:
  - `pnpm test:app -- src/frontend/features/chat/runtime/__tests__/AgentSessionChatClient.test.ts --runInBand`
  - `pnpm test:app -- src/frontend/features/chat/quotes/__tests__/useChatQuoteNavigation.test.tsx --runInBand`
- Start development Metro with `EXPO_PUBLIC_DEV_MOCK_PROVIDER=1` (add
  `EXPO_PUBLIC_DEV_MOCK_STRICT=1` to block local non-`dev-mock` AI calls—Pi chat, title naming,
  probing, image generation, and remote model listing; remote agent sessions and unrelated network
  calls are outside this guard). Follow the [Maestro workflow](../../.maestro/README.md#run):
  - Cold first-run check on a disposable simulator (`--allow-clear-data`):
    `.maestro/flows/chat-mock-stream.yaml`.
- Fast 4-target warm batches (in a clean local `Dev Mock Chat` draft with an empty composer, no
  `clearState`, unique `{{RUN_TOKEN}}` per run) via `pnpm verify:device run --engine agent-device`:
  - `.maestro/batches/chat-mock-stream-warm.json` (echo round-trip)
  - `.maestro/batches/chat-mock-stream-cancel.json` (mid-stream stop preserving partial streamed body
    and asserting the tail chunk never arrives)
- The [offline provider](../../src/backend/ai/provider/devMockProviderFetch.ts) supports
  `[mock:delay=<ms>]`, `[mock:slow]`, `[mock:disconnect]`, `[mock:reasoning]`, `[mock:tool]`, and
  `[mock:error]` for deterministic streaming, cancellation, disconnect, reasoning, tool, and retry
  verification.
- Live provider check: `agent-device` session targeting a configured workspace device with a valid
  provider (never claim a live third-party provider works based on the offline mock flow).

## Observable Acceptance

- Sending a prompt appends the user turn immediately, streams assistant text/reasoning chunks
  without flicker or dropped deltas, and settles with `testID:assistant-message-toolbar` visible.
- Cancelling mid-stream stops active generation promptly and leaves partial output intact without
  leaving stale loading indicators.
- Quoting text focuses the composer with an inline quote chip; tapping a sent quote navigates to
  the source message and briefly highlights it.
- Type a draft with existing attachments, open **Camera**, and take a photo. Drag the crop handles
  and tap **Done**. The cropped copy appears after the existing attachments and the draft text
  stays intact. Tap **Send** to send the draft with that image.
- In Crop, tap **Cancel** or use Android Back. The camera opens once after Crop closes. Take
  another photo to return to Crop, or cancel the camera to return to the original draft.

### Interactive browsing

- In default mode, the opening prompt names the website and purpose. After a successful open,
  additional tabs at the same origin in that turn need no new approval. A new turn asks again.
  Opening another origin in the same turn asks for approval again in default mode; automatic
  approval skips the opening prompt. Both modes keep each tab bound to its own origin, up to four
  tabs per turn.
- A simple same-origin search can open results without handing over the page. Signing in and
  submitting other forms still require user control.
- Watch `testID:browser-activity` inside the current assistant reply. Scrolling, navigating and
  switching tabs should update the same live preview. Check that the input stays clear while typing
  and the active command does not duplicate the preview with a running tool row.
- Ask to sign in before a login field appears. After you return control, the assistant should
  inspect the new page and continue any requested search. A request to read the selected section
  should produce an answer without replaying the original scroll.
- Try a dynamic search field with a placeholder, a suggestion menu and a search button. Check
  that search results appear without taking control and entering text alone is never reported as
  finding posts. Open a card after an image loads above it. Check for one navigation, including
  when the site handles the click itself. A disabled or temporarily covered target should not
  require manual control. Scroll a nested list and distinguish movement from reaching its boundary.
- Tap the preview to open `testID:browser-panel`. The same tab should expand without reloading.
  The floating bar shows the original task and who has control. Tap the task to move the bar
  between the bottom and top edges without changing control or resizing the page.
  The assistant keeps control until you tap `testID:browser-take` or accept a request to sign in.
  Close the panel during manual control. The preview should hide the page. Reopen the panel and
  check that the page is still private and editable. Tap `testID:browser-resume` to hand it back.
- After the turn ends, expand the process group. Settled browser actions count toward the total.
  Each `testID:browser-receipt` shows a short action and outcome, without query text, page content,
  links or screenshots. Reopening the chat must not restore a live page from a saved tool call.
- Check backgrounding, switching conversations and returning. No automatic handback, duplicate
  click or cross-session activity should occur. Capture requires a separate in-app decision.

## Known Pitfalls

- No deterministic offline mock provider is installed in default seed data; never claim a live
  model call passed merely because the composer opened.
- Keyboard open/close, foldable splits, and native text selection menus interact with composer
  focus and effort overlays; verify on both iOS and Android when changing input layout.
- After Fast Refresh, SQLite `BEGIN IMMEDIATE` locks can indicate a stale dev connection—fully
  relaunch the app before investigating persistence failures.
