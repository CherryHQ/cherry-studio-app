# Diagnostics

## On-demand diagnosis

Error Details → Diagnose this problem opens a shared full-height sheet and checks application
data reads, the existing task-runtime storage, related configuration and endpoint reachability.
It binds the producing model and incident metadata;
it never substitutes the current default for a missing incident model. Desktop and Team incidents
remain explicitly remote: phone checks do not claim to diagnose remote execution.

`createDiagnosticsModule` extends `Backend.diagnostics` with a caller-owned `DiagnosticSession`.
The sheet disposes it on exit; bootstrap cancels and joins every remaining session before stopping
the host. Nothing is stored in ordinary Agent conversations or diagnostic history. Checks have a
30-second deadline; AI self-check has 60 seconds, at most eight tool-call attempts and nine model
requests, 8 KiB per tool result,
and bounded model output. Reports expire after five minutes, and paid work or a new probe refuses
changed target configuration. User cancellation reaches the model and tool callbacks. Individual
checks run independently with eight-second bounds; a failed configuration read does not prevent
data and runtime checks. Uninitialized runtime storage is skipped, and normal task waits are not
failures. Data reads inspect the schema, one application row and the incident's local Session/Agent
association; they do not perform an exhaustive integrity scan or repair.

Configuration revalidation and diagnostic-model reads also release their wait on cancellation or
timeout. Late storage/credential reads cannot publish a target or admit an AI run. Actual admitted
AI execution and usage delivery are still joined before host resources stop.
The isolated runtime also releases a stalled model-registration preflight on cancellation;
late configuration reads only finish populating its discarded in-memory model catalog.

Configuration checks use the same resolved model connection as the endpoint probe, including
per-model and gateway routing. Provider authentication checks keep their shared owner. An invalid
model endpoint excludes that model from diagnostic selection; provider-wide authentication or
disablement excludes the provider. Setup checks that do not supply a resolved connection retain
their default-endpoint behavior.
For Vertex, the probe address uses the same project/location URL resolver as model serving, including
empty defaults and regional Google hosts. The original connection remains the input to configuration
validation, so deriving the address cannot hide a malformed override or project mismatch.

Connection checks probe the resolved service origin without credentials, reject redirects, cap response
bodies and treat an HTTP response as evidence of reachability rather than successful authentication.
Automatic checks require a captured incident context and do not list remote models or send a
generation request. The explicit AI diagnosis uses the chosen diagnostic model; there is no
separate conversation-probe or context-free system-check path.

AI self-check uses an independently selected tool-capable text model and the
[internal diagnostic Agent](../../ai/agent/diagnostics/README.md), injected by bootstrap through the
pure `DiagnosticAgent` interface. The service supplies scoped `DiagnosticFactReader` callbacks;
it does not assemble prompts, tool names/descriptions, model events, or answer parsing. The Agent's
bundled definition owns its deadline and execution limits. The session enforces that declared deadline
across configuration revalidation, model lookup and AI execution, keeping the same total time bound.
The Agent receives the projected failure, check results and credential-free configuration summary
(classifying endpoints as default, custom, missing or invalid without disclosing custom hostnames).
Four fixed-target read tools expose configuration, recent metadata logs, origin reachability and
cached plugin states. They cannot select arbitrary URLs/files, read credentials or chat text, invoke
plugins, reconnect them, modify settings, or mount normal Agent tools. Technical log reads inspect
at most two 32 KiB tails and return at most twelve allowlisted warnings or errors from the last
24 hours that fit within the 8 KiB tool result budget. The reader checks profile ownership before removing `environment` from each AI result.
The UI presents the one-shot cause, tool evidence and suggested next steps; it offers no chat input.

The probe counts all model-issued tool calls before validation, including unknown tools and invalid
arguments. A response that would exceed the budget executes no tools. Execution and request-entry
guards enforce the decision independently of Pi's observational hooks; ordinary model checks omit
the optional budgets. Native model/tool looping remains Pi-owned.

`diagnosticSession` owns the shared schemas for initial AI context and the four typed tool results.
Fact readers bind their result type to their evidence kind; the Agent validates the closed result
before returning it to the model or UI. Oversized results have an explicit `result_limit` state.
The existing log projector remains the only owner of its metadata fact allowlist; the shared log
contract validates its bounded envelope. UI formats typed facts and serializes only for the raw-data
view, without maintaining a second parser or private schemas.

Feedback can attach the structured check statuses and whether AI finished. This attachment has
closed identifiers and numeric facts; AI-generated text, endpoint names and tool output are not
included in that upload field. The existing context switch controls both incident and check summary.
The user's description and separately selected screenshot retain their existing consent rules.

`DiagnosticBundleService` owns archive creation, submission, cancellation and cleanup. Frontend
callers use `Backend.diagnostics`. Collection reads selected plugin configuration columns through `backend/data/services/diagnosticPluginState.ts`; it does not read chat tables or
resolve credentials, refresh tokens, connect plugins or make discovery requests.

## Feedback flow

Settings → About → Feedback opens a form with required feature, problem type and description.
Shaking captures the visible page and its available metadata before opening the same form.
Chat and image-generation failure details offer a direct report action. These entries
preselect their feature and problem type; users can change either and turn off the linked context.
The existing upload API receives the choices as a fixed text header followed by the user description.
Their combined length is at most 4096 UTF-8 bytes after newline normalization. The user reviews the
attached-data notice and submits; the same page shows progress, success or a failure. There is no
range selector or file-save step.

Submission uses the last 24 hours with logs and traces included. The description draft survives
failure and returning to the form; leaving the form discards it. Submission blocks navigation
back until the operation settles. Retrying from the form creates a fresh archive.

`uploadBundle` takes `DiagnosticReportInput`, which carries the description, optional form choices,
linked context and selected screenshot ID; the backend validates all fields. The 24-hour range and
the log/trace selection remain service constants. `feedback.txt` contains the same normalized text
as the upload's description field. The manifest's `feedback` also retains the choices as fixed enum
values; `incident` contains app-authored metadata separately from the user description.

Linked context records capture time, feature, entry and available source-local correlation IDs.
Chat reports retain local versus desktop execution, available Session/Agent/execution/turn/message IDs, the message's
creation time and captured model. Painting reports retain painting/job IDs and a recorded failure
time when available. Failure projection keeps bounded codes, classified reason, HTTP status,
and model/provider. When the provider names its error code, type or a recognized request parameter,
the linked incident also includes `providerCode`, `providerType` or `parameter`. The matching
model trace uses `error.provider.code`, `error.provider.type` and `error.provider.param`. These
fields can also be recovered from a saved failure's structured response when reporting it later.
The projection excludes raw messages, response bodies, names,
URLs, route parameters and credentials. A message creation time is not a failure time; a capture
time is not a failure time. Desktop incidents identify a remote execution but this archive still
contains only the phone's diagnostic sources. Older incidents may predate the retained 24-hour
window. Retries retain the original incident while collecting a fresh archive.

Desktop's current Doctor dialog owns checks, local export, and report submission. Its report flow
also has a report URL, server processing status, and local submission history. Mobile implements
the feedback-and-bundle flow, shows the acknowledgement's tracking ID, and provides status lookup
and local submission history through About → Feedback history. Desktop reference:
`CherryHQ/cherry-studio` main commit `0ca0ebaffc`, `src/renderer/components/doctor/DoctorDialog.tsx` and
`src/renderer/components/feedback/DiagnosticUploadPanel.tsx`.

## Feedback history and status

The frontend's existing MMKV-backed `CacheService` persist tier owns
`diagnostics.feedback_history`; no SQLite table or migration is added. Only accepted submissions
create records, containing the report ID, user description, local submission time and last known
processing status. Status checks also retain the server update time and local check time. History
is device-local, starts with submissions made by this flow, and is cleared with the app's persisted
UI cache. It does not retain diagnostic ZIPs. A history-write exception cannot change an accepted
upload into a failed submission.

About → Feedback history lists receipts newest first, 20 per page. Each row shows a one-line
description preview, submission time and processing status. The detail page keeps the preview
to one line; tapping it opens the full original description and last-check time in a scrollable
bottom sheet, leaving the status page more room. Its visible records use
`GET /diagnostics/:id/status` on entry and manual refresh, with a one-minute query freshness window,
no retries and no background polling. The public lookup needs no signing credential. The adapter
validates the matching UUID, documented processing states and timestamps; reads are cancellable,
reject redirects and cap the body at 64 KiB. Transport logs use a redacted path because a tracking
ID is a status-view capability. Network/service errors preserve cached status. A 404 marks the
receipt unavailable without deleting it; a later successful lookup can recover that receipt.

Selecting a record, or View progress after upload, opens an app-owned WebView of the public status
page. The app language is sent in `Accept-Language`; the server owns its Chinese/English page,
processing reply and associated Issue/PR links. The report page and anchors remain embedded;
associated HTTPS GitHub links use the existing in-app browser. Unsupported destinations are
blocked. Page loading/failure/retry and native report-ID copy actions remain usable independently
of the cached status. Completing a web load refreshes that report's cached state. Route identity
and a stable WebView source prevent status writes from reloading the page.

## Collected data

- Warning/error summaries: timestamp, module, fixed message templates and allowlisted error facts.
  Arbitrary messages, stacks, causes and nested payloads are excluded before writing to disk.
- Event context: native app version/build, JavaScript manifest version, platform and available OTA
  runtime/update/channel identifiers. Logs capture this `environment` before buffering or repetition
  aggregation. A request trace captures it once at initiation; every child and terminal revision keeps
  that context even if a community account changes while the request is running.
  `profileId`, `profileKind`, `profileSubjectId`, `deploymentId`, `organizationId` and
  `profileIssuerHash` describe the selected data owner, including when its session is rejected.
  `accountStatus` distinguishes unknown, restoring, signed-out, signed-in and sign-in-required states;
  `accountSubjectId` and `accountIssuerHash` describe only the admitted account. Community accounts
  share the local data profile but retain their own account identifiers. Private user IDs are scoped
  by deployment; cloud user IDs are scoped by the SHA-256 hash of the issuer, with organization and
  deployment identifiers for enterprise data. Issuer URLs, service addresses, display names, phone
  numbers, email addresses and credentials are not read into this context. Unknown identity at early
  boot stays unknown. IDs are technical metadata, not a claim of anonymity.
- Startup metadata: JS entry, bootstrap, host/service phases, database open/configuration/migrations/
  seeding, theme/i18n, default Agent and skill initialization, first-content readiness,
  and native splash dismissal. Stages retain starts, terminal outcomes and monotonic
  durations; service phase promotions retain the service, requiring service and old/new phases.
  Every event carries `startupStartedAt`, identifying the JS launch by wall time, and `elapsedMs`
  since JS entry; the JS entry event alone carries `jsEntryStartMs`, its monotonic clock reading. Available React Native startup/runtime/bundle-entry milestones
  are sampled from `performance.rnStartupTiming`, relative to `performance.timeOrigin`. Missing
  native milestones remain absent; JS events alone do not measure the OS's entire launch interval.
  No preference values, database paths, translated names or route parameters are recorded.
- Model and MCP request metadata from the existing `TraceStorageService`: correlation identifiers,
  operation, timing, outcome, status/error codes and plugin authorization steps. Capture runs
  during ordinary use; there is no developer-mode setting or separate Agent event recorder.
- Durable Agent operation metadata: preparation/admission, recovery and background suspension,
  observation, queue membership/counts, changed turn states, capability execution, transcript and
  checkpoint writes. Pi failure summaries include automatic retry attempts, failed/blocked tasks,
  interrupted tools, extension reports and asynchronous usage delivery failures. Only existing
  observers/inspection/report callbacks supply these facts; the engine database and full event
  payloads are not diagnostic sources. See [AI Diagnostic Tracing](../../ai/observability/README.md).
  Archives retain model failure stage/category/retryability and fixed tool business outcomes, so
  returned errors, partial failures and requests for user choice remain distinguishable.
  Archives also retain the product's closed failure reason, explicit automatic/user retry scope,
  model limits, request output budgets, serialized output caps, transcript token estimates and
  observed compaction lifecycle facts. Estimates are labeled by source and are not exact provider
  counts. Product reasons remain separate from classifications based only on provider codes/status.
- System summary: app/build/runtime version, device model, OS and locale. No device name or unique
  hardware identifier is read. Coarse storage summary records bucketed available disk space,
  database/WAL file size buckets (`cherry.db`, `cherry.db-wal`, `pi-agent.db`, `pi-agent.db-wal`,
  read directly via file metadata without opening SQLite) and whether `storageMutationGate` is
  frozen. Runtime log storage counters (`logStorage: { scope: 'runtime', writeFailures, droppedRecords }`)
  emit a `log_records_lost` warning whenever records were dropped or failed to persist. Optional
  read-only `networkRouting` (cached egress region and catalog edition, never triggering network I/O)
  and `cloud` summaries (phase, account issue, active cooldown flag, auto-policy loaded flag, read
  only if `CloudRuntime` was already initialized) are included when available. Plugin configuration
  includes server/plugin identifiers, enabled state, authorization method and disabled-tool count;
  no names, accounts, endpoints or credentials.

Chat text, checkpoints, tool arguments/results, request/response bodies, headers, credentials,
raw Agent events and native crash reports are not diagnostic sources. The old text-rule scan is
removed because it depended on those raw messages. Native crash reporting remains owned by the
existing [Sentry integration](../../../frontend/appShell/observability/README.md).

## Storage and collection

The process-owned logger and JS exception/rejection observer are installed before router imports.
They preserve React Native's existing handlers and persist projected warning/error metadata plus
allowlisted lifecycle `info` events (`Startup`, `ConversationImport`, `Office`,
`PiDurableObserver`, `DurableAgentHost`, `IosBackgroundExecution`, and `LiveActivityPresenter`).
Other info logs remain excluded. Lifecycle events
use the same local retention and submission path; they do not add an external reporting channel.
Logs live under `Diagnostics/logs-v1`, rotate at 1 MiB and retain at most 7 days / 20 MiB.
The files are shared across the installation. Feedback collection and each AI log read pin the
data profile selected at startup (`getActiveProfile().id`) when collection begins. Both readers
require an exact match with the event's revalidated `environment.profileId`. Accounts sharing the
local profile can still appear in the same archive. Neither reader assigns missing identity to
the local profile or uses the submitting account to infer ownership. Feedback applies the same
scope during inspection, byte budgeting and staging. Other profiles' records and otherwise valid
records with missing or invalid context contribute no bytes and no `malformed_lines` warning.

Bootstrap supplies the in-memory identity/version reader through
`backend/utils/diagnosticContext`; common diagnostics and tracing code never import enterprise
implementation or restore credentials. The `diagnosticRecording` leaf is the public early-boot entry,
and `appUpdate/runningUpdate` supplies the optional native update identity without loading update services.
Pre-profile startup events (such as `startup.react_native.milestones`, `startup.javascript`, and early
`sentry.*` warnings) stay in a bounded 64-record in-memory buffer until `selectActiveProfile()` calls
`setDiagnosticProfile(profile)`, at which point they receive the confirmed profile context while
retaining their original timestamps (fatal exceptions bypass buffering and flush immediately).
Lifecycle events retain separate records without repetition aggregation, preserving retry timings.
They share a bounded 64 KiB buffer and append together after 100 ms, before crossing a UTC day or
the buffer limit, or on explicit flush. [Database startup](../../data/db/DbService.ts) records
stage starts and outcomes in the same batch queue. Synchronous work can delay the timer, so a
missing start record after an abrupt exit does not rule out entry into that stage. Warning/error
writes drain preceding startup events in the same append, so fatal exceptions remain synchronous.
File inspection and history pruning start with the first flush, outside the ordinary startup
logging call path.
The first matching error is written immediately. Within a 30-second window, repeated records with
matching level/module/template and stable error/context facts are summarized. Generic fallback
messages (`Application error` / `Application warning`) without any distinguishing fact (such as
`operation`, `code`, `reasonCode`, or structured `error.*` / `http.status_code`) are written
individually instead of merged across unrelated failures.
Identity, account state and version changes always split groups. Request/turn/message
ids, elapsed time, token totals and cumulative storage counters do not split a group; summaries omit
those per-occurrence values. `repetition.count` counts **additional** occurrences, with their first
and last timestamps; add the separately written first record when counting the complete burst.
At most 64 groups are retained in memory, and pending counts are written before a group is evicted.
Fatal exceptions bypass aggregation. Summaries flush on a timer, backgrounding, writer replacement,
and submission; these flushes also drain pending startup events. An abrupt process exit can lose
pending startup events and repeat counts, but not the already written first error occurrence.
Collection limits are upper bounds, not a guarantee of seven days of history.

Request traces retain at most 7 days / 20 MiB / 512 files **across the installation**, under each
data profile's `Runtime/trace/v1`. Retention scans local and all UUID profile directories, including
inactive profiles, and favors the newest files. This gives retained ordinary logs and traces a
combined 40 MiB budget, excluding temporary bundle/snapshot copies. Flushes append to
the current file, rotating at 1 MiB or a UTC day boundary instead of creating a file per request
boundary. The 512-file guard remains for legacy files and exceptional histories. Submission flushes
and copies stable trace snapshots, then releases them on success, failure or cancellation.
Collection projects every record again through an explicit field allowlist and filters by the last
24 hours. A terminal span uses its end timestamp; a running span uses its start.
Captured identity/version context is validated again, never filled from the current account.
Trace snapshots come from the active profile's storage. They do not require a per-event
`profileId`, so historical traces without context remain eligible and unattributed.
New budget/count fields must remain nonnegative finite numbers; product reasons, retry scopes,
estimate sources and serialized cap field names are validated again during export.
The 50 MiB source budget favors representation of both sources, then recent files. The manifest
reports unreadable/malformed/changed sources, size omissions and trace storage loss counters.

The ZIP contains `diagnostics.json` (schema version 2), `feedback.txt`, and optional `logs/` and
`traces/` metadata files.
The legacy chat and crash envelopes remain fixed empty and the scan status remains `skipped` for
schema compatibility. Their presence does not enable collection. Plugin configuration is capped
at 200 connections, with truncation reported. The manifest declares `privacy.capture: metadata`
for collected diagnostics.
`privacy.containsUnredactedData` is true because the user-authored feedback is included verbatim
(after trimming and newline normalization); `feedback` identifies its file and user origin.
The optional `submissionContext` records identity/version context and its capture time when bundle
preparation starts. It identifies the submitting session, not the owner of every historical event.
Technical identifiers can still be private; the form describes the scope before submission.

## Upload

`CherryDiagnosticUploadClient` uses the
[diagnostic upload API](https://github.com/CherryInternal/cherry-studio-ops/blob/main/services/api/docs/API.md#上传诊断包):
`POST https://api.cherry-ai.com/diagnostics`, with no query parameters and exactly the
`description` and `file` multipart fields. The native transport owns the multipart body,
boundary, and matching Content-Type. The ZIP is streamed from disk rather than loaded into JS memory.

Mobile sends one `X-Diagnostics-Source: app` header to classify uploads. It is not a multipart field
and is excluded from the unchanged v2 signature. Both existing native transports forward this
header map, so the source addition requires no native rebuild or extra environment variable.
Deploy the source-aware API first; older service instances ignore this header and classify uploads
as `desktop`. An `invalid_diagnostic_source` rejection maps to submission rejection.

Availability requires the native module's `isUploadConfigured` capability and a provisioned
signing credential. Missing credentials or an older development client return `not_configured`
before collecting data or generating a ZIP. Before uploading, the adapter checks the ZIP's
positive integer size and 100 MiB limit, then hashes the final ZIP and normalized description.
The description remains limited to 4096 UTF-8 bytes; the existing 50 MiB source budget is separate
from the server's archive limit.

Each attempt generates a lowercase UUID v4 Request ID and Unix-second timestamp after hashing.
The v2 signature covers ten newline-separated fields, including the empty query line, ZIP size,
ZIP SHA-256 and description SHA-256, with no trailing newline. Native signing keeps the credential
out of JS, and the transport rechecks the archive's signed size and digest before transfer.
Only a valid `201` acknowledgement with a UUID v4 ID and `pending` status is reported as uploaded.
Missing or malformed acknowledgements, transport errors and replay responses remain uncertain.
Known server errors map from `error.code` first, with HTTP status fallback; concurrency exhaustion
is temporary service unavailability, distinct from the IP frequency limit. Error response text,
request signatures and tracking IDs are not logged. Responses remain bounded to 64 KiB, and
redirects are not followed.

Each upload attempt owns its temporary directory under `Caches/Diagnostics/run-<runtime-id>/`.
The shared `backend/utils/diagnosticTemporaryFiles` owner allocates the parent once per JS runtime
for both bundles and trace snapshots. During PostReady initialization, the bundle service removes
previous runs and the legacy flat UUID/`trace-<uuid>` directories left by interrupted attempts, and
sweeps UUID-named `.png` files older than 24 hours under `Caches/FeedbackScreenshots`.
It preserves the current runtime's parent even if capture or upload overlaps startup cleanup, and
leaves unknown files/directories alone. Host replacement reuses the current parent. Cleanup failure
is logged without disabling feedback; a later initialization retries it.
Bundle preparation flushes the diagnostic log writer synchronously before locking the 24-hour
collection window (`scope.toMs`) and before asynchronous screenshot staging, so pending repetition
summaries stay inside the exported range.

## Recovery upload

`uploadRecoveryDiagnosticBundle` shares the metadata bundle builder without requiring `DbService`
or `TraceStorageService`, allowing `StartupFailureScreen` and `AppErrorBoundary` to offer an
explicit diagnostic log upload when startup or root rendering fails. Recovery bundles record the
`recovery_mode` warning, include only truly unattributed pre-profile boot logs (verifying the raw
`environment` object before projection so malformed or identity-bearing records from another
profile are never misclassified as unattributed, and never falling back to `local`) when no profile
has been selected yet, or the confirmed active profile's logs plus unattributed pre-profile logs
once profile selection succeeded (while strictly excluding other profiles), alongside coarse
storage/system summaries (read via pure `peekDatabaseDirectory()` with no boot-state mutations),
and upload through `CherryDiagnosticUploadClient` with temporary archive cleanup in `finally`.
Standard `DiagnosticBundleService.uploadBundle` and `uploadRecoveryDiagnosticBundle` share a single
process-wide upload lock returning `{ status: 'busy' }` on contention, and native cancellation
(`cancelOperations`) is guarded by active upload ownership so one path cannot abort another's
in-flight transfer. Synchronous failures occurring in `index.ts` before the React root mounts
(such as pre-React `selectActiveProfile()` crashes) occur outside React UI rendering and remain
covered by the early-boot JS exception/rejection observer, local log persistence, and Sentry rather
than the recovery screen.
A `finally` block removes the ZIP on success,
rejection, an uncertain result, an exception, or service cancellation. Preparation failures also
remove staged files. There is no retained ZIP, save-original action, or automatic retry. The form
retains its in-memory description and screenshot selection after a failed attempt; an uncertain
result warns about duplicate reports. `modules/diagnostics` supplies file identity, signing,
foreground upload and cancellation; the
archive hash comes from the file module's shared native hash.

## Build Configuration

The local Expo module, including the upload-configuration capability, requires rebuilding the custom
development client; an OTA JS update alone cannot add it. The module is discovered from Expo's
default `modules/` directory.

`plugins/withDiagnostics/index.js` provisions the same Cherry client credential from the build
environment variable `CHERRYAI_CLIENT_SECRET`, with `MAIN_VITE_CHERRYAI_CLIENT_SECRET` accepted
for Desktop build-environment parity. It places the value in native application resources, not
Expo's public `extra` configuration. The client ID, secret suffix, and signature field ordering
match the service's mobile signature helper; diagnostic uploads use its v2 field ordering.
No credential is checked into this repository.

## Verification scope

Test cases cover metadata projection, source budgeting/range filtering, snapshot cleanup, plugin
error facts, the v2 request/acknowledgement/error contract and upload lifecycle behavior.
Executing tests, type checks, native builds, device acceptance or a real submission requires
explicit user authorization. A schema-v2
manifest alone does not establish server acceptance of mobile metadata payloads.


## Screenshot attachments

Shake feedback may supply an optional UUID `screenshotId`. Preparation reads only the matching PNG
in the app-owned `FeedbackScreenshots` cache directory, rejects empty files or files above 8 MiB,
and copies it into the attempt directory before asynchronous source collection. The ZIP includes
`screenshot.png` and an explicit `screenshot` manifest entry. The screenshot is not redacted and
may show conversation content; the form previews it and discloses this separately from metadata
collection. Inclusion defaults to off for each report; deselecting or removing it omits the ID
entirely. No screenshot is taken during bundle preparation.
The existing multipart request and signature remain unchanged.
