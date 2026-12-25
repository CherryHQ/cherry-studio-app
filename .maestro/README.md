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

Set `DEVICE_ID` to the selected simulator UDID or emulator serial. You can either pass
`--metro-port "$CONDUCTOR_PORT"` (which queries Expo SDK 58's read-only `/_expo/open` endpoint,
verifies the workspace root, and appends the Expo dev-UI disable parameters automatically—add
`--prewarm` to verify Metro bundle compilation before launching Maestro) or set `DEV_CLIENT_URL`
to the exact URL printed by this workspace's Metro process. Keep explicit URLs quoted because they
contain query characters. On a fresh Expo SDK 58 development client, append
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
  --platform "$PLATFORM" --device "$DEVICE_ID" --metro-port "$CONDUCTOR_PORT" --prewarm \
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
  after a full app restart (starts with `clearState` for disposable simulators).
- `appearance-persistence-warm.yaml` verifies dark-theme persistence across a full `stopApp`
  restart without `clearState` on an already-prepared warm session.
- Run `chat-mock-stream.yaml` by its explicit file path with Metro started using
  `EXPO_PUBLIC_DEV_MOCK_PROVIDER=1` (and optionally `EXPO_PUBLIC_DEV_MOCK_STRICT=1` to fail closed
  against accidental real-provider calls). This cold first-run flow uses a fresh temporary
  installation, declines the privacy dialog shown for its seeded model, then sends a prompt and
  verifies the deterministic offline reply.
- `chat-mock-stream-warm.yaml` and `chat-mock-stream-cancel.yaml` run against an already-prepared
  warm dev-mock session without `clearState`: the warm flow checks fast echo round-trips, and the
  cancel flow uses `[mock:delay=250]` to verify live incremental streaming (`chat-composer-stop`)
  and mid-stream cancellation (`chat-message-stopped`).
- `sidebar-search-round-trip.yaml` starts from an open local chat in a compact Android window.
  It checks that closing search repeatedly returns to the drawer.

> Physical devices, preserved state & fast warm batches: Prefer warm-reuse flows that preserve
> realistic app state—reserve `clearState` for explicit first-run onboarding checks on disposable
> simulators, and diagnose/repair database conflicts rather than wiping data. Maestro CLI does not
> support local iOS physical USB targets (and on deep iOS RN trees incurs per-invocation JVM +
> XCTest startup overhead). Use
> `pnpm verify:device run --engine agent-device --flow .maestro/batches/chat-mock-stream-warm.json`
> (or `.maestro/batches/chat-mock-stream-cancel.json`) for fast warm verification across all four
> targets—including explicitly targeted physical iPhones (`--target-kind physical --device <UDID>`).
> On physical Android devices, `pnpm verify:device run` statically rejects any flow or subflow
> containing `clearState`, `clearKeychain`, or `uninstallApp`.
