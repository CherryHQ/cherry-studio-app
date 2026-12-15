# Maestro End-to-End Flows

These end-to-end checks for Cherry Studio Mobile use stable accessibility identifiers where available.
The native iOS toolbar action is selected by its English or Simplified Chinese accessibility label.

## Prerequisites

- Install a compatible development build on the target simulator or emulator.
- Start the workspace's Metro session and copy the exact development-client URL it prints.
- Install the Maestro CLI and select the intended device explicitly.

Follow [Parallel Device Testing](../docs/guides/parallel-device-testing.md) for device ownership.
The two flows in `flows/config.yaml` and the offline chat flow clear application data. Run them
only on a disposable workspace installation. Keep primary and shared resident data intact.

## Run

Set `DEVICE_ID` to the selected simulator UDID or emulator serial. Set `DEV_CLIENT_URL` to the
exact URL printed by this workspace's Metro process; keep it quoted because it contains URL query
characters. On a fresh Expo SDK 58 development client, append
`&__expo_disable_onboarding=1&__expo_disable_fab=1&__expo_disable_auto_launch=1` to the printed URL
so the development client opens the app without its own onboarding or dev menu.

Set `PLATFORM` to `ios` or `android`. The device verification CLI supplies the development app ID.
Initialize a receipt for the selected target.

```bash
pnpm verify:device evidence init --scenario "Fresh installation" --baseline first-run \
  --platform "$PLATFORM" --device "$DEVICE_ID"
```

Set `EVIDENCE_DIR` to the printed directory. Run the flow and inspect the scenario summary.

```bash
pnpm verify:device run --flow .maestro/flows/onboarding-skip.yaml \
  --platform "$PLATFORM" --device "$DEVICE_ID" --dev-client-url "$DEV_CLIENT_URL" \
  --evidence-dir "$EVIDENCE_DIR"
pnpm verify:device evidence summary --dir "$EVIDENCE_DIR"
```

Repeat `run` with `.maestro/flows/appearance-persistence.yaml` in the same directory for
[separate results and retry logs](../docs/guides/parallel-device-testing.md#recording-maestro-results).
Use `--flow .maestro/flows` to record the configured suite as a single result.

## Scope

- `_skip-onboarding.yaml` skips the initial sign-in screen and waits for the chat composer.
- `onboarding-skip.yaml` verifies the fresh-install path from onboarding to the chat composer.
- `appearance-persistence.yaml` verifies selecting the dark theme and retaining that preference
  after a full app restart.
- Run `chat-mock-stream.yaml` by its explicit file path with Metro started using
  `EXPO_PUBLIC_DEV_MOCK_PROVIDER=1`. This development-only flow uses a fresh temporary installation,
  declines the privacy dialog shown for its seeded model, then sends a prompt and verifies the
  deterministic offline reply.
- `sidebar-search-round-trip.yaml` starts from an open local chat in a compact Android window.
  It checks that closing search repeatedly returns to the drawer.
