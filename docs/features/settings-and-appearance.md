# Settings And Appearance

Settings hub controlling appearance (light/dark/system theme), language, chat display toggles,
AI usage, voice, data management, privacy, and diagnostics.

## User Entry

- Open the sidebar using `testID:main-header-open-sidebar` or the native iOS menu button’s
  accessibility label. Tap `testID:sidebar-settings`.
- Settings sections:
  - General & Appearance (`testID:settings-general`): theme selector (`testID:theme-preview-section-item`,
    `testID:theme-preview-dark`), chat background (`testID:settings-chat-background`),
    sidebar background (`testID:settings-sidebar-background`), language picker (`testID:language-picker`), watermark
    (`testID:settings-export-watermark`), keep screen on (`testID:settings-keep-screen-on`),
    chat toggles (`testID:settings-multi-model-cards`, `testID:settings-auto-collapse-process`,
    `testID:settings-session-branch-tree`, `testID:settings-enter-to-send`).
  - Other top-level entries: `testID:settings-ai-usage`, `testID:settings-voice`,
    `testID:settings-data`, and privacy shake-to-feedback (`testID:settings-shake-feedback`).

### Chat background

Choose a photo with `testID:chat-background-choose`. Compare `testID:chat-background-preview-draft`
and `testID:chat-background-preview-reading` in light and dark. Tap either preview, drag the photo
(`testID:chat-background-position`) and use `testID:chat-background-preview-done` to return.
Adjust `testID:chat-background-intensity` and `testID:chat-background-zoom`. Back discards edits.
Only `testID:chat-background-apply` persists a new photo, crop, or `testID:chat-background-reset`.
The choice survives a restart of this profile on this device. A missing file shows the default
background and still allows replacing or resetting the choice.
When the first outgoing message appears, the same crop remains faintly visible behind messages
and between turns. Open an existing chat and scroll a long answer to check that the photo stays
anchored. Code blocks keep their own surface, and reducing the photo intensity also dims it in chat.
Compare the [chat previews](../../.github/images/chat-appearance/ios-chat-settings.jpg) with
[an open conversation](../../.github/images/chat-appearance/ios-chat-reading.jpg).

### Sidebar background

Use `testID:sidebar-background-follow` to follow the current chat photo and crop, or
`testID:sidebar-background-choose` to pick an independent photo. Open
`testID:sidebar-background-preview-light` or `testID:sidebar-background-preview-dark` to
inspect the actual sidebar width. For an independent photo, drag `testID:sidebar-background-position`,
tap `testID:sidebar-background-preview-done` and adjust `testID:sidebar-background-intensity`
and `testID:sidebar-background-zoom`. Back discards changes. Save with `testID:sidebar-background-apply`.
Check that the photo stays fixed under scrolling sessions on compact and wide layouts.
Turning off follow restores the last saved independent crop, including after a restart.
Applying `testID:sidebar-background-reset` restores the plain sidebar without changing the chat.
See the [dark phone drawer](../../.github/images/chat-appearance/ios-sidebar-dark.jpg) and
[independent photos on a tablet](../../.github/images/chat-appearance/android-tablet.jpg).

## Verification Driver

- Deterministic Maestro flow (theme selection + full app restart persistence):
  - `.maestro/flows/appearance-persistence.yaml`
  - Run via `pnpm verify:device run --flow .maestro/flows/appearance-persistence.yaml --platform ios --device <UDID> --dev-client-url "<DEV_CLIENT_URL>"`
- i18n resource contract check: `pnpm i18n:check` and design contract check: `pnpm design:check`.

## Observable Acceptance

- Selecting `testID:theme-preview-dark` marks it checked before and after a full app relaunch.
  Maestro reads the native accessibility value on iOS and the checked attribute on Android.
- Switching language in `testID:language-picker` updates UI copy consistently across screens using
  the shared `resolveAppLanguage` resolver.

## Known Pitfalls

- `.maestro/flows/appearance-persistence.yaml` runs `clearState`; run it on a temporary workspace
  device rather than the shared resident device.
- Always verify preference persistence after a full app relaunch (`--relaunch` or `stopApp` followed by reopening
  `DEV_CLIENT_URL`), never only after Fast Refresh, to avoid stale SQLite WAL handle false positives.
