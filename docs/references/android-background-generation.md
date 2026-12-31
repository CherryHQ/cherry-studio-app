# Android Background Generation

Android continues user-started chat and image generation with
[`react-native-background-actions`](https://github.com/Rapsssito/react-native-background-actions)
and reuses per-destination numeric notification identities through SystemIntegration.
[`expo-notifications`](https://docs.expo.dev/versions/latest/sdk/notifications/) only requests
notification permission; SystemIntegration posts every Android task notice.
The app owns task counting, content, cancellation, and route selection. A scoped
[`react-native-background-actions` patch](../../patches/react-native-background-actions@4.1.0.patch)
adds native admission, identity reuse, and protection reporting to the library's existing service. The library still owns Headless
JS and wake locks; SystemIntegration adds only a non-exported receiver for explicit notification
decisions, without another execution service. Opening a task's destination retires its notices
through the backend's visible-task subscription, so no screen listens for presented notifications.

## Ownership And Behavior

`KeepAliveCoordinator` selects `AndroidBackgroundActivityRuntime`. Local chat and painting acquire
leases through this facade during preparation, execution, questions, approvals, persistence and
final delivery. **Continue tasks in the background** controls whether that demand runs one shared
`dataSync` foreground service. The device-local preference `app.android_background_service.enabled`
defaults to on. Turning it off stops the service without cancelling work or disabling notifications.
Turning it back on while the app is visible can protect existing demand. The last release stops
the service. Android may suspend or terminate work without protection.

Turning off **Task notifications** suppresses permission prompts, removes task and connection notices,
and preserves execution demand. A running service first moves to a silent generic notice without a
task title, preview, actions or destination link. Only notifications marked with the task owner are
swept, including results from earlier processes. Cold startup normally keeps finished results.

Android remote Agent connections additionally hold user-started connection demand through
`RemoteConnectionNotificationRuntime`. Each PC has an ordinary, silent ongoing connection notice
with a **Disconnect** action; the first connection anchors the same foreground service, while
session cards remain separate Live Updates. Connection and task notices form one flat list without
notification groups. Each task notice's header line marks where it runs, **Computer** for a PC
session or **Phone** for local work; its title already names the task. Leaving the page or finishing a task does not release
the connection. Configuration import, pairing checks, and endpoint checks do not create this demand.

Disconnect closes only the phone's transport, cancels its redials and withdraws its live task
surfaces. It never sends a desktop execution-cancel request or removes pairing/grants. The local
disconnect intent survives process replacement; foreground entry and discovery do not override it.
The remote conversation status offers **Reconnect**, which resumes the paired connection and creates
a new notification action token. Stale tokens cannot disconnect the replacement connection. All
system actions share one native inbox subscription before being dispatched to their owning runtime.
Platform service expiry also disconnects remote transports. The connection notice does not extend
the documented `dataSync` time limit and does not enable indefinite background execution on iOS.

The PC name is the connection notice's only identity anchor: it is the title, and the connection
status sits in the header line with no timestamp. Cherry notifications use the darkened
notification brand red (`#C74444`, see DESIGN.md) for the system small-icon badge, which keeps the
mark white. The large-icon content slot is not used to repeat the app logo.
Android still renders the status-bar and Live Update chip's small icon as a monochrome mask;
OEM island presentation remains system-owned.
The card shows **Running** while that PC has an observed unfinished session, including
one awaiting a decision. Once its last session settles or retires, the card returns to the current
connection state. Idle history, local tasks, and another PC's sessions do not affect it. These
aggregate status transitions are silent and retain the connection's existing disconnect token.

`react-native-background-actions` owns Headless JS and its partial wake lock. Its native patch
admits a service while visible, retains foreground status across visibility transitions, and
reports actual protection and unexpected destruction with the admitted generation identity.
Content updates run on the existing service's main thread, preserve that identity, and cannot
revive a stopped task or start another Headless JS task. Expected stops and stale generations do
not interrupt successors. `START_NOT_STICKY` prevents replay after process death.

Each destination has a persistent numeric notification ID supplied by SystemIntegration. The
same ID is used for ongoing content, approval, and a terminal result. One active destination
anchors the service's required notification; the remaining destinations retain separate cards.
Finishing an anchor moves service identity to a survivor without restarting execution. Moving a
finished result requires leaving foreground first, which Android 12+ does not allow a hidden app
to re-enter, so while hidden the result keeps anchoring the service until foreground entry or
teardown. With no survivor, terminal teardown detaches the result instead of deleting it.
Preparation without a known destination temporarily uses the service's generic notification. The
service and SystemIntegration name their shared channel with the same localized label, never with
task content.

SystemIntegration builds notifications with the same IDs because Expo's scheduled-notification
identifiers do not expose the service's numeric Android identity. This is a notification bridge,
not another service or execution owner. Progress is silent. Disabled categories withdraw the task
card, including when it previously anchored the service. Enabled decisions and failures can alert
once per phase. **Reply completed** controls chat only. Painting results follow **Task notifications**
and **Notification sound**, and both task types respect **Task failed**. Completions respect
event-time visibility. **Notification sound** mutes delivery
on the results channel while keeping the notification and its controls. Foreground attention uses
the existing toast event when the task is not visible. Metadata changes update
content without repeating an alert. Delivery failure logs once and does not retain the lease.

The focused foreground destination retires terminal results, including those left by a previous
process. It leaves ongoing cards intact. A drawer-covered screen and other conversations do not
acknowledge them. A new round replaces the predecessor's card; delayed old handles cannot dismiss
or overwrite the new card. The shared surface rules live in
[Background Activity Presentation](./background-activity-presentation.md).

Desktop Agent execution uses the same phone-side presentation and protection ports. An unfinished
observation holds desktop connection demand after its screen unmounts and while the app is hidden.
Uncertain commands hand protection to session observation when their existing receipt recovery
confirms admission. Revocation of phone protection retires the phone surface without sending a
cancel or reissuing the desktop's paid request. Desktop checkpoints remain execution authority.
If the desktop stays unreachable for one minute while the app is hidden, the connection manager
ends that background demand and stops reconnecting; the phone releases protection and retires its
surface the same way. Foreground entry reconnects and resumes observation.

Protection is best effort when service admission fails or is attempted while hidden. Android can
accept a service start and later deny the Headless JS wake lock. In that case the service releases
its notification and reports a failed start for the same task. Work continues and foreground entry
retries protection. A real service revocation interrupts local domain work:
chat retains partial content and persists `INTERRUPTED`; painting persists `JOB_INTERRUPTED` without
an automatic retry. Serial painting jobs retain their dispatcher lease across successor handoff.
Cold startup clears orphaned ongoing cards and reconciles interrupted work without replaying it.

The public execution status distinguishes disabled, starting, active (native foreground proof),
limited, interrupted and idle. It is independent of notification permission and power settings.
The settings screen reports battery optimization and power-saving status and links to system
settings. First-use guidance is remembered. Vendor restrictions require manual confirmation.

## Shared Lifecycle

Both presenters retain an existing execution lease through final delivery. iOS creates its Live
Activity during foreground preparation and retains it across visibility changes; its finite UIKit
execution window is reported as limited. The iOS background-actions module remains excluded from autolinking.
Notification permission and presentation preferences never authorize or cancel model work.

`RemoteAgentRuntime` declares its reply runtime dependency, allowing the lifecycle graph to bring
protection into the startup gate before a desktop route can recover active execution. Reverse
teardown drains remote and local consumers before their protection owners.

## Android Limits

The service uses `dataSync` for active request/response transfer, image transfer, and related local
result processing. This maps the feature to Android's documented fetching/cloud-transfer category;
Google Play review still determines whether a distribution is accepted. See
[foreground service types](https://developer.android.com/develop/background-work/services/fgs/service-types#data-sync).

A new service starts only while the application is visible. Native foreground admission occurs
immediately and remains active across AndroidX `ProcessLifecycleOwner` visibility changes. Native
content updates use the existing instance, retain notification IDs, and never restart execution.

There are no timer-triggered background restarts, direct battery-exemption requests, boot restarts,
exact alarms, or full-screen intents. Android 16+ cards request standard promoted Live Updates.
Android's ongoing notifications may be
dismissed or hidden by system policy; the service is not a guarantee against force-stop or vendor
process termination. Settings guidance asks the user to adjust restrictions explicitly.

Android 15+ limits `dataSync` background execution to six hours; bringing the app to the foreground
resets its budget. The adapter interrupts work one minute before that boundary, drains normal
cancellation for at most 30 seconds, and stops the library service. More background jobs are
interrupted until the app returns to the foreground. This timer is an application cutoff. If
native `onTimeout` fires first, the patched service synchronously exits foreground mode (detaching
a finished result or removing an ongoing anchor), unregisters lifecycle observation and blocks
re-promotion or queued starts before `onDestroy`, stops itself unconditionally, and reports
`"timeout"` on destruction so the adapter enforces the same background execution-limit cutoff while
JavaScript remains alive. A refused foreground promotion does not stop it: the service logs it and stays a
started service, so a short task can still finish; Android stops that service once the application
is idle in the background, and only that destruction interrupts the work. Neither path restarts
paid requests. Whole-process termination still requires reconciliation at the next process start.
See [Android service timeouts](https://developer.android.com/develop/background-work/services/fgs/timeout).

With task notifications enabled, permission is requested in context after the service admission
decision, including when protection is disabled or admission failed. A queued prompt rechecks the
setting and active work. A return to the foreground with live work can retry a deferred request.
A native request error permits a later attempt. A user's denial prevents repeated prompts
within the runtime. Denial does not prevent the foreground service, but Android hides its notification
from the ordinary drawer.
See [notification permission behavior](https://developer.android.com/develop/ui/compose/notifications/notification-permission).

The app declares `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC`, `WAKE_LOCK`, and
`POST_NOTIFICATIONS`. [The Expo config plugin](../../plugins/withAndroidBackgroundGeneration/index.js)
only declares the existing library service as `dataSync`; Expo Notifications supplies the icon.
The native patch explicitly depends on the same AndroidX lifecycle-process version as Expo
Notifications, rather than relying on that dependency being transitively available.
Unused boot-receiver permission is blocked. Before Play distribution, complete its
[foreground-service declaration](https://support.google.com/googleplay/android-developer/answer/13392821).

## Why This Combination

Assessment date: 2026-10-01. The priority is a small application adapter over maintained open-source
execution and Expo capabilities, with no application-owned Java/Kotlin service lifecycle.
Expo Notifications uses `~58.1.12`, matching Expo 58.1.5's
`bundledNativeModules.json`. The maintained background-service patch belongs to
`react-native-background-actions`; notification integration retains the same ownership.

| Option | Decision |
| --- | --- |
| `react-native-background-actions` + SystemIntegration + Expo notifications | Selected. Background actions owns the service and wake lock; SystemIntegration shares notification IDs with it; Expo retains permission and legacy response handling. |
| `react-native-notify-kit` alone | Rejected for this integration. Its foreground-service Headless JS path does not hold a task-lifetime wake lock. Our prior approach also required three native corrections and a private timeout event mapping; all are removed. |
| `expo-notifications` alone | Does not provide a long-running foreground execution service. |
| `expo-background-task` / WorkManager | Useful for deferrable persistent work; does not directly preserve the in-progress interactive JS stream. |
| Custom native execution service | Not selected. Notification bridging does not require a second service or app-owned wake-lock lifecycle. |
| `expo-keep-awake` | Prevents screen sleep; it is not a background CPU wake-lock mechanism. |

The app still needs its own domain cancellation and concurrent-task counting. Those are business
rules, not capabilities an execution or notification library can infer. The Android background
cutoff remains explicit; Android destruction uses the patched `stopped` event, separately from the
library's iOS-only `expiration` event.

## Verification And Development Client

The Android native update adds owner-scoped cleanup of old results and keeps muted alerts on the
results channel. Earlier clients can still mute via the silent progress channel and retire known
notices. Full cleanup across processes requires the updated native client.

These native dependencies, the patch, and config plugins require a rebuilt development client. Metro reloads
and EAS Updates cannot add native modules. Use [Local EAS Builds](../guides/local-builds.md) when a
build is authorized. Compatibility with Cherry's Expo 58 / React Native 0.88 and device behavior
must be verified in that client; source review and lint do not establish runtime compatibility.

Regression suites describe concurrent leases, foreground-only admission, permission denial,
background-budget reset/cancellation, approval cleanup, single completion delivery, and awaiting
painting notification delivery before task completion. Additional cases cover foreground event
delivery races, cold-start navigation, task-versus-draft route
identity, and legacy task URLs. Library lifecycle coverage exercises stopped-event ordering and
stale generation rejection, unprotected continuation after failed or hidden admission,
interruption persistence, and notification submission without retries or presentation waits. Installed-source guards protect both native patches against dependency upgrades; they do not prove
Android runtime behavior. Device acceptance should cover foreground/background service transitions,
notification-shade interaction, rapid return and exit, screen lock, concurrent chat/painting, denied
notification permission, completion/approval taps from a cold app, and system termination without
replaying paid requests. Follow
[Testing And CI](../guides/testing-and-ci.md) and the active task's authorization before running checks.
