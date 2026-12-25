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

- After approving a browser task in chat, keep typing a draft. The page must stay hidden until
  you tap `testID:browser-activity`. Pause with `testID:browser-pause` or stop with `testID:browser-stop`.
- In `testID:browser-panel` the blue frame glows during agent control and stays still during manual control.
  Tap the status on the floating toolbar to move it away from a link. Tap `testID:browser-take` to
  interact privately. Hide and reopen the sheet. It must retain the same page and manual control.
  Tap `testID:browser-resume` to hand back or `testID:browser-panel-stop` to end browsing.
- Check backgrounding, switching conversations and returning. No automatic handback, duplicate
  click or cross-session activity should occur. Capture requires a separate in-app decision.

## Known Pitfalls

- No deterministic offline mock provider is installed in default seed data; never claim a live
  model call passed merely because the composer opened.
- Keyboard open/close, foldable splits, and native text selection menus interact with composer
  focus and effort overlays; verify on both iOS and Android when changing input layout.
- After Fast Refresh, SQLite `BEGIN IMMEDIATE` locks can indicate a stale dev connection—fully
  relaunch the app before investigating persistence failures.
