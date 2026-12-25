# Voice And Background

Speech-to-text dictation in the composer, read-aloud TTS playback and cancellation, system
permission prompts, and background/foreground lifecycle transitions (including iOS Live Activity
and Android background generation).

## User Entry

- Voice settings: Sidebar (`testID:sidebar-settings`) -> `testID:settings-voice`.
- iOS progress display: Settings → Notifications → Dynamic Island & Live Activities.
- With dictation enabled and an empty draft, tap `testID:chat-composer-dictation` in
  `testID:chat-composer`. The editor stays mounted. Look for the recording controls in the
  separate full-screen [dictation overlay](../../src/frontend/features/chat/voice/DictationVoiceOverlay/index.tsx).
- With a cloud Realtime voice model configured in Voice Settings (`testID:settings-voice-realtime-model`),
  tap `testID:chat-header-realtime` in the top-right chat header beside New Chat for a local Agent
  session to open the full-screen
  [realtime voice overlay](../../src/frontend/appShell/realtimeVoice/RealtimeVoiceOverlay/index.tsx)
  (`testID:realtime-voice-overlay`). Minimizing collapses into `testID:realtime-voice-floating-pill`;
  spoken user and assistant turns stream into the chat timeline and persist per turn (isolated from
  `pi-durable`), while delegated tasks are extracted into separate `submit_work` user messages.
- Desktop pairing paste entry (related background/remote workflow): `testID:desktop-pairing-paste`.

## Verification Driver

- Focused Jest suites cover the editor lifetime, overlay state, timer and controls.

  ```sh
  pnpm test:app --runInBand --runTestsByPath \
    src/frontend/features/chat/components/ChatInput/__tests__/ChatInputSurface.test.tsx \
    src/frontend/features/chat/voice/__tests__/DictationVoiceOverlay.test.tsx \
    src/frontend/features/chat/voice/__tests__/DictationStatus.test.ts \
    src/frontend/appShell/realtimeVoice/__tests__/RealtimeVoiceOverlay.test.tsx \
    src/frontend/features/chat/voice/__tests__/useChatRealtimeHeaderAction.test.tsx \
    src/frontend/features/chat/voice/__tests__/useRealtimeVoiceMessages.test.ts \
    packages/ui/src/components/voice-visualizer/__tests__/voice-visualizer.test.tsx
  ```

- Device acceptance: `agent-device` on a device/simulator with microphone permissions configured;
  if hardware audio capture or external speech service credentials are unavailable on simulator,
  explicitly record the audio capture step as `inconclusive`.

## Observable Acceptance

- In `testID:chat-voice-overlay`, startup shows no timer and disables `testID:chat-voice-finish`.
  Once listening starts, `testID:chat-composer-dictation-status` shows elapsed time in the
  overlay, updates every second and the finish button becomes available.
- Tap finish. While awaiting the final result, the timer stops, the finish button is disabled
  and `testID:chat-voice-transcribing` appears. The overlay closes when dictation returns to idle.
- In a separate recording, tap `testID:chat-composer-dictation-cancel` while listening or
  transcribing. The overlay closes and the draft loses the text contributed by that recording.
- Cancelling read-aloud playback stops audio immediately across both local and DeepSeek engines.
- Sending the app to background and foregrounding mid-task preserves active generation state and
  flushes pending drafts cleanly.
- Start a chat or painting on iOS 26+ and switch apps. An admitted long task shows its system
  progress card and can be cancelled there. Turning off Dynamic Island & Live Activities hides only the
  app's fallback cards. On older iOS or after refused admission, the preference controls the
  [Cherry card shown on the Lock Screen and Dynamic Island](../../.github/images/background-activity/ios-dynamic-island.png).
- With two chats and a painting running, open the Home Screen and another app. Cherry occupies one
  compact Dynamic Island. Touch and hold to expand that same surface. Finish one chat while the
  other tasks run: its completion is available in Notification Center without a second top banner.

## Known Pitfalls

- Native system permission alerts must be serialized through `devicePermissions.request`; never
  trigger overlapping microphone/notification/photo prompts simultaneously.
- iOS Simulators lack a reliable physical microphone stream for all speech-recognition backends;
  never substitute a fake success when hardware audio input cannot be exercised.
- Backgrounding suspends `requestAnimationFrame`; timers that must fire across lifecycle boundaries
  (such as draft flush on backgrounding) must listen to `AppState` rather than frame callbacks.
