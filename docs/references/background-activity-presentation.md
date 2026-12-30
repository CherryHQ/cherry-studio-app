# Background Activity Presentation

The shared activity manager owns task surfaces and their retirement. Local execution owns one
stable `KeepAliveCoordinator` lease from user submission through persistence and final delivery;
presentation never acquires or transfers it. Presentation preferences, notification permission,
and app visibility do not determine execution lifetime. Waiting for input preserves the conversation
and its execution lease until completion, cancellation, or platform revocation. Stored history and
an idle chat page do not begin a new protection period.

## One Destination, One Surface

A local conversation is identified by its session URL; a desktop conversation includes both the
connection and session IDs. Painting keeps its existing task URL. The URL contract lives in
[`taskLink.ts`](../../src/shared/backgroundActivity/taskLink.ts).

Each destination owns one logical slot. A new round takes over its predecessor; approval and
terminal content update that slot. Concurrent destinations may each show one card. Navigation to
an ongoing task does not dismiss its execution notification or cancel its work.

| Presenter requirement | iOS Live Activity | Android notification |
| --- | --- | --- |
| `presentWhile` | `always` | `always` |
| `requiresForegroundStart` | `true` | `false` for the surface; service admission still requires foreground |
| `requiresPredecessorRetirement` | `true`: await deletion of the ended native identity before a new card | Not required: numeric identity is reused |
| `shouldHoldLeaseUntilDelivery` | `true` | `true` |

A Cherry Live Activity can be created during foreground preparation and retained across app visibility
changes. If work is first observed while hidden, its card waits for foreground admission. The
manager checks native identity before updates and retirement: a card removed by the person or the
system stays dismissed for that round. Removal does not cancel execution. ActivityKit remains a
presentation mechanism, not an execution guarantee.

On iOS, **Settings → Notifications & background activity → Dynamic Island & Live Activities** controls Cherry's fallback Live
Activities on the Dynamic Island and Lock Screen. A new system long-task request reserves the
matching task destination before presentation starts. While admission is pending, Cherry waits.
On admission, iOS supplies progress and cancellation and Cherry retires its fallback cards across
tasks. While a request is pending, only its destination is reserved. After the final system card
retires, eligible tasks can show their current content on the next foreground opportunity if the
preference is on. With only Cherry fallback activities, iOS chooses which one occupies the Dynamic
Island. Turning the preference off retires Cherry cards while
iOS continues managing admitted tasks. The persisted key remains `chat.background_reply.enabled`.
Task notifications and their sound have separate controls on both platforms. Android retains the
required foreground-service notification while background protection is active.

## Execution And Attention

`DurableAgentHost` acquires a Session's lease before preparing a user-started turn. Administrative
commands such as forking, editing a saved reply, and steering existing work use admission locking
without requesting a new system task. Manual context compaction holds a Session execution lease
through compaction and checkpoint persistence, and skips background reply preparation. A turn's
lease covers all of its parallel answers and survives asynchronous presentation admission. Real
execution tracks whether all answers have settled. Model/tool work, approvals, and questions all
retain the same lease.
Answering continues under that lease without consulting a streamed message's waiting label.
Terminal content appears immediately; persistence and awaitable final delivery settle before the
execution owner releases its lease. If settlement and its retry fail, the result remains in Pi for
reconciliation, while the Host clears that turn's preparation and retires its surface or hands it to
a still-running sibling. If an in-flight settlement persists during suspension, the Host awaits
terminal delivery for the background reply still owned by that turn before closing the runtime.
The lease releases when the Session has no remaining work. Delayed presentation checks the current
lane and turn after asynchronous reads and can start a card only for an active turn in the current
runtime generation.

Both platforms retain shared execution protection while any consumer holds a lease, including
while awaiting input. There is no inactivity countdown. The last release stops protection
immediately. Long model/tool requests do not lose protection because output or screen interaction
stops. Platform limits and revocation still apply.

Android uses persistent numeric notification IDs shared between its existing foreground service
and the SystemIntegration notification bridge. One conversation anchors the service notification;
other conversations have their own cards. The anchor moves without restarting execution. See
[Android Background Generation](./android-background-generation.md).

The native service owns foreground admission and anchor identity; SystemIntegration owns notification
content. Same-anchor text and visibility updates must not repost the service's plain fallback over a
Live Update. Moving the anchor reuses the destination's existing card; settling an anchor updates its
ongoing state before detachment. This prevents streaming text from repeatedly demoting and promoting
the same island.

iOS completion delivery checks permission and current generation, retires its settled Live Activity,
then posts a deterministic completion notice for that destination. Local execution awaits this
replacement. At delivery time, a system task or a remaining Cherry progress activity makes
completion and decision notices passive. They remain in Notification Center with their actions,
keeping the Dynamic Island as the only Cherry surface over the Home Screen or another app.
When the area is free, an eligible notification can show its usual banner.
Remote sessions retain their existing delivery lease. A superseded round cannot retire
or post over its successor.

Local and observed desktop sessions distinguish waiting for approval from waiting for an answer.
The compact Live Activity replaces its timer with the translated waiting label and attention icon.
Each request carries its approval, tool-call, or remote interaction identity: title/preview updates
stay silent, while consecutive requests each receive an alert even without an intermediate running
phase. Both waiting states retain their pending decisions and execution leases.

On iOS, enabled decision reminders can raise a local notification independently of Live Activities
and completion alerts. A user-started round can request permission once when at least one notification
category is enabled. With all categories off, the first-use background audio prompt can appear
without waiting for notification permission. Turning off **Approvals and questions** removes
delivered decision reminders and their actions while keeping other results and pending requests.
Foreground decisions use the in-app attention channel. The currently visible session suppresses
that message. Background alerts contain
the session title and a translated waiting label; actionable single questions also include their prompt.
The ongoing Live Activity remains available. Resolving or retiring a request clears its alert;
generation checks suppress obsolete queued delivery. Tapping the alert opens the exact local or
desktop session, where the existing approval and question controls handle the decision. Opening a
decision notice never approves a tool or releases execution protection.

Both platforms check the master switch and category before delivery. An enabled failure or decision
reminder can alert while the app is hidden and uses the in-app attention channel while the app is
open. An enabled completion can alert only when the round ended unseen in the background.
Cancellations stay silent.

Android updates its existing ongoing task notification and alerts once per pending request. On
Android 16 and newer, an unfinished user-started task requests standard Live Update promotion with
its current status as the status-chip text. Completed messages and standalone alerts remain ordinary
notifications. The system owns promotion and user dismissal; a foreground-service notification alone
does not establish that the task was promoted. Compatible OEMs may render the standard Live Update
on their island surface. This does not implement Xiaomi's separate proprietary focus-notification
protocol or imply that all Android devices expose the same surface. See Android's
[Live Update guidance](https://developer.android.com/develop/ui/views/notifications/live-update).

### Direct Decisions

Pending approvals expose Allow and Deny. A single question with single selection exposes up to two
option buttons; Android's system reply field also offers all option labels and accepts free text.
On Android 16 and later, a separate ordinary notification hosts text reply while the promoted status
card retains its buttons. Promoted Live Updates must hide RemoteInput actions under
[Android 16 CDD 3.8.3.1/H-0-5](https://source.android.com/docs/compatibility/16/android-16-cdd#2_2_3_software).
The reply notice is silent and retires when the request resolves, changes, or its task is dismissed.
iOS notifications offer a text reply action. iOS Live Activities expose the option or approval
buttons on their expanded and Lock Screen layouts; text entry remains a notification interaction.
Live Activity buttons share equal width and stay neutral; only Allow uses the `primary` green.
Multi-question, multiple-selection, and text-change review forms retain the in-app interaction.

The live reply owns an opaque token for the exact request and generation. Native controls carry
only that token and an action identifier, and never replay model work. The backend resolves through
the existing local Host or desktop interaction command, checks that the request is still current,
and ignores duplicate, replaced, retired, or already-resolved requests. Action delivery does not
require a visible chat screen. Android uses a non-exported notification-action receiver and a
bounded native inbox; iOS uses notification response callbacks and Expo's Live Activity intent
events. These local actions require the owning runtime to remain available; they do not add remote
push delivery or durable execution after process death. OEM island rendering of notification
buttons still requires device acceptance; notification actions alone do not prove parity.

Simple question text appears on actionable cards so a person can answer it. Tool arguments remain
available in the app's approval detail view. Android retains private Lock Screen visibility, and
iOS labels retain privacy-sensitive presentation. System notification preview settings also apply.

The interaction follows the separation between progress and decisions in
[Claude Code Remote Control](https://code.claude.com/docs/en/remote-control#mobile-push-notifications):
keep progress glanceable and draw attention when approval or an answer is required.
[OpenAI's notification controls](https://learn.chatgpt.com/docs/notifications) similarly distinguish
turn-completion alerts from permission and question notifications.
These are locally delivered alerts while the Mobile process can receive events. APNs/FCM device
registration and a desktop/server push sender are not implemented; after iOS suspends Mobile,
remote events cannot refresh its card or trigger an alert until execution resumes. A Live Activity
does not itself grant execution time. Reliable suspended-app delivery requires that
separate end-to-end push transport.

## Settled Surfaces

Cancellation retires a card immediately. When the phone stops protecting a desktop conversation,
such as after a minute of hidden unreachability, its card retires silently: the desktop still owns
execution, so no terminal state or notice appears, and foreground recovery restores tracking. A
completed or failed card remains available until the person opens its destination or a new round
replaces it. A destination already visible when the
round settles retires its result immediately. Merely opening the app does not acknowledge other
conversations. Drawer-covered screens do not acknowledge results.

Settled Live Activities have a 30-minute dismissal date. The shared manager retains their handles
for the same window. Android terminal notices remain dismissable by persistent destination identity
across process restarts. Cold startup clears orphaned ongoing surfaces without replaying paid work.
An ended Live Activity cannot be enumerated after restart; its dismissal date retires it.

## Brand Artwork

Brand artwork derives from the existing `assets/icon-light.png` and `assets/icon-dark.png`.
iOS stages 32 × 32 PNG derivatives of both: Lock Screen banners follow the system surface's appearance,
while every Dynamic Island size uses the dark artwork on its black background. Images retain
full-color rendering; action/status colors must not recolor the logo. Generate these derivatives
with `pnpm exec tsx scripts/generateBackgroundActivityLogos.ts` after updating the source artwork.
The generator only downsamples, preserving the original colors and transparency. ExpoUI loads
the PNG as `UIImage(data:)` at scale 1; a SwiftUI frame does not reduce its underlying bitmap.
The 32px asset covers the largest logo slot and fits within the smallest Live Activity presentation.
Do not embed the 1024px launcher originals: oversized images can prevent a Live Activity from
starting. See [Apple's image constraints](https://developer.apple.com/documentation/activitykit/displaying-live-data-with-live-activities).

Android uses the darkened notification brand red (`#C74444`) for the system small-icon badge:
Android tints the mask black on accents above 0.179 relative luminance, which includes `brand`
`#FF5757`. The large-icon content slot is not
used to repeat the app logo, following [Android's notification anatomy guidance](https://developer.android.com/develop/ui/compose/notifications#notification-anatomy).
Standard Android status chips render their small icon as a system-controlled monochrome mask;
Xiaomi's proprietary full-color island integration is not implemented.

## Privacy And Payloads

Reply previews, titles, assistant attribution, and painting prompts use SwiftUI `privacySensitive`.
Android notifications use private lock-screen visibility. Actual redaction follows system settings.

The Live Activity presenter bounds every start, update, and end to 3 KB of measured UTF-8 content,
reserving 1 KB of ActivityKit's 4 KB allowance for native encoding. Text is shortened at Unicode
code-point boundaries. Identifiers and state are not truncated; invalid final metadata still ends
the card. This does not change stored task content.

## Capability And Settings

**Settings → Notifications & background activity → Task notifications** controls local task alerts,
including cross-session attention and Android task and connection cards. Turning it off suppresses
automatic permission prompts and removes delivered task notices. The sound, completion, decision and
failure switches retain their values. Muting sound keeps delivery and actions available. Passive iOS
notices explicitly omit sound. System permission and channel settings still apply. iOS Live Activities
and system progress remain controlled separately.

The frontend consumes the coordinator's public execution status rather than inferring protection
from a visible card. Android reports active only after native foreground-service proof. Denied
admission is limited; revocation is interrupted. iOS always reports limited: the system can revoke
execution even when native admission succeeds. It retains finite UIKit time for admission and fallback.
The existing first-use background guidance offers a short audio disclosure and Enable action.
Only confirmation or turning on **Background audio** stores `app.background_audio.consent: true`.
Turning it off stops the silent loop for active work and future tasks. This choice is independent of
notification sounds and spoken playback. Restoring a backup keeps the target device's decision.

On iOS 26 and later, **Settings → Notifications & background activity → Continue tasks in the background** controls
system-managed processing for explicitly started local conversations and immediate painting jobs.
The device-local preference `app.ios_continued_processing.enabled` defaults to on and stays on the
target device when restoring a backup. Once Cherry saves the disabled setting, it cancels pending
system requests and ends active system tasks. Unfinished work can use any remaining finite UIKit
time or consented audio. Turning it back on applies to new foreground submissions.

When enabled, these submissions request `BGContinuedProcessingTask` with progress milestones.
The native launch callback confirms admission. Native expiry does not distinguish system
revocation from system-UI cancellation. The
Agent Host suspends without aborting unfinished turns and resumes them on foreground return;
explicit in-app stop remains terminal. Jobs retain their interruption policy. Questions and
approvals retain the conversation lease until settlement. Restored or automatically retried work
uses the existing finite UIKit allowance and consented audio fallback. The Dynamic Island & Live Activities
preference independently governs fallback presentation.

Real speech/capture takes priority over the loop; capture still stops on background entry. Finite
expiry alone does not interrupt work while audio protects it. Audio failure uses the remaining
finite allowance; when neither mechanism protects background work, each held consumer is interrupted
once and audio cannot restart that work in the same background stay. The last consumer's release
immediately stops finite/audio protection.
Foreground return allows a fresh finite window only while execution demand remains. Late native
events cannot affect replacement owners. Suspension may delay JavaScript cleanup; cold startup reconciles
unfinished work. This does not promise a fixed duration or automatic replay.
System low-power, battery-optimization, Live Activity, and notification settings are separate facts.
Manufacturer-specific autostart/background restrictions require manual confirmation.

Continued processing displays system-owned progress and cancellation controls, independent of the
app's optional task cards. No mechanism promises survival of force-stop or process death.

## Acceptance

When device verification is authorized, cover foreground admission and continued background/locked
execution; immediate lock after send; questions and approvals; concurrent conversations; one slot
across repeated rounds; completion while hidden versus already visible; notification permission
denial; disabled presentation; user-dismissed cards; process restart; power restrictions; and long
multilingual payloads. Native acceptance must also confirm retirement of an ended Live Activity before its replacement,
including completion-notice handoff. Native delivery and OS behavior require a rebuilt client; lint
and source guards are insufficient.

On an iPhone 17 Pro simulator running iOS 26.5, one chat completed over Settings while a second
chat and a painting continued. The left capture shows the previous completion banner below the
island. The right capture shows the same event after passive delivery. The simulator exercised
Cherry fallback activities; system long-task admission requires a physical device.

![Settings during a chat completion, before and after keeping the Dynamic Island as the only top surface](../../.github/images/background-activity/ios-completion-dynamic-island.png)

The following examples show an Android connection notice and a notice list (expanded from
Android's own app bundle) from an Android 16 emulator, and an iOS single-question Live Activity on
the simulator Lock Screen, all from a local presentation fixture. The fixtures validate native layout
and action delivery, not a live desktop transport or suspended-app remote push.

![Android connection notice with Disconnect](../../.github/images/background-activity/android-connection-notice.png)
![Android notice list marking phone and computer tasks](../../.github/images/background-activity/android-notice-list.png)
![iOS single-question card with neutral option buttons](../../.github/images/background-activity/ios-question-card.png)
