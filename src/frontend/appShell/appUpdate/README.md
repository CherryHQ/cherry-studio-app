# Application Updates

`AppUpdateProvider` checks the published `mobile.minSupportedVersion` once per cold launch,
after the startup cover and privacy disclosure. All installed distributions use the same numeric
minimum. A missing key clears the last valid value. If the request fails, the app uses the last
valid minimum saved for this installation. With no known minimum, startup continues normally.

An installed native version below the minimum opens the existing update dialog automatically in
mandatory mode, which cannot be dismissed back into the app.
The `requiredUpdate` sub-entry exposes that confirmed decision to startup measurement and feature
guides.
Tapping update looks up the current release and starts the usual store or APK flow. Returning from
the store keeps the same dialog and target available. Android offers an exit action. On iOS the
user can leave the app through the system. A published change to the minimum takes effect on the
next cold launch. Publish a higher minimum after all channels have distributed the update.

## Optional Cold-Start Offer

When the minimum-version check passes (`null`), `AppUpdateProvider` waits for startup idle
(`useAfterStartupIdle(300)`) before mounting `AppUpdateObserver` so optional update checks stay
off the cold-start critical path and never re-render the provider when nothing is shown. Once the
user is in an admitted main screen (excluding onboarding, login/auth callbacks, share overlays,
and pending enterprise session restoration) and the app is active, the observer performs one silent
asynchronous channel check, waits for any active overlay to close, and opens the cancelable update
dialog when a newer release is available and no transfer is active.

Each optional release dialog presentation (automatic or manual) records `app_update.last_reminder`
in frontend persist cache so the same release is auto-prompted at most once every 24 hours. Once
this launch settles—or if the app backgrounds after entering the main UI—the observer unmounts for
the remainder of the process so foreground resumes never prompt. Failed, up-to-date, or unavailable
automatic checks stay silent.

## Dialog

The centered dialog shows the version, the installed version, and one next step: download (APK) or
open the selected app store; then progress with cancel or continue in background, installation, or
retry. Failed APK transfers distinguish incompatible packages from download or checksum verification
failures and offer a browser download fallback alongside retry. Closing it never stops
a transfer, and reopening it from About shows the transfer's current state. A retry fetches the
latest release, so a replaced or withdrawn package is not downloaded again. Installation explains
that active tasks are interrupted; Android's install-source permission is requested from an alert
when installation requires authorization.

Once a release is selected, the dialog loads its release notes. Notes are cached for six hours per release and language, and for App Store releases per
storefront URL as well. Missing notes omit the region. Dialog children use a portal, so provider hooks
remain outside it. GitCode-backed notes are Markdown; vendor notes are plain text. A second trigger
cannot replace an open prompt.

## Entry

About keeps its single row with an optional `NEW` badge. `AppUpdateProvider` synchronizes backend
check results into the shared query cache so About and Notification Center stay aligned.
Notification Center renders discovered releases via the `appUpdate`-owned feed source and opens
the same dialog through `useAppUpdateAction` (`testID:notification-app-update`) while the release
remains actionable; upgraded or superseded records stay in history without unread highlight or an
update action. A tap rechecks the current storefront on iOS. On Android, a recorded release or an
active transfer reopens without a request. Repeated taps share one check, and up-to-date,
unavailable or failed checks are reported with a toast.
Domestic store releases use the same dialog and a generic "Go to app store" action. Query-source
selection and store routing remain in the backend; there is no store chooser or domestic-specific
cache policy. Store-open failures use the existing translated failure toast.

Backend failures map to translated copy; raw diagnostic errors stay out of UI. All supported locales
own the `appUpdate.*` catalog entries.

See the [backend contract](../../../backend/services/appUpdate/README.md) for sources, installation,
lifecycle and native limitations.
