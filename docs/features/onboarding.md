# Onboarding

First-run setup guiding a fresh installation from welcome (with inline privacy consent) to account
sign-in, BYOK provider setup, or skipping directly into the main chat composer.

## User Entry

- Fresh installation (or cleared simulator app state) launches directly into welcome
  (`testID:onboarding-welcome`, privacy checkbox `testID:onboarding-analytics`, privacy link
  `testID:onboarding-privacy-link`, start button `testID:onboarding-start`).
- Tapping **Get started** transitions to the login step (`testID:onboarding-account`):
  - Cloud sign-in: `testID:onboarding-sign-in`
  - BYOK provider setup: `testID:onboarding-use-own-provider`
  - Private deployment login: `testID:onboarding-private-login`, address input
    `testID:account-private-address`, continue `testID:onboarding-private-continue`, SSO
    `testID:onboarding-sso` (when supported), password sign-in `testID:onboarding-sign-in`,
    change server `testID:account-private-change-server`
  - Skip setup: `testID:onboarding-skip`
- Privacy consent is persisted when the user commits any action on the login step (sign-in, BYOK,
  private deployment inspection, or skip).

## Verification Driver

- Deterministic Maestro flow (fresh install path, using shared `.maestro/flows/_skip-onboarding.yaml`):
  - `.maestro/flows/onboarding-skip.yaml`
  - Run via `pnpm verify:device run --flow .maestro/flows/onboarding-skip.yaml --platform ios --device <UDID> --dev-client-url "<DEV_CLIENT_URL>"`
- Interactive fallback: `agent-device` on a temporary device only when diagnosing a new screen
  (prefer Maestro flows for repeated verification to minimize agent token usage).

## Observable Acceptance

- Welcome screen renders `testID:onboarding-welcome` without Expo dev-client launcher blocking it
  (pass `disableOnboarding=1` on fresh dev-client URLs).
- Completing or skipping onboarding lands on chat with `testID:chat-composer` and
  `testID:chat-composer-send` visible and interactive.
- Completing sign-in or skipping onboarding advances cleanly without looping back, and full app
  relaunch opens directly into chat.

## Known Pitfalls

- `pnpm verify:features` validates every `id:` selector inside `.maestro/flows/*.yaml` in PR CI;
  whenever onboarding steps change, update `.maestro/flows/_skip-onboarding.yaml` in the same PR.
- `.maestro/flows/onboarding-skip.yaml` executes `clearState`; run it on a temporary workspace
  device so shared resident-device configuration is preserved.
- Persistence of `app.onboarding.status = completed` must be verified after a full app relaunch,
  not Fast Refresh.
