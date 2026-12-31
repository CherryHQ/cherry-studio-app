# Backend Capabilities

This directory is the mobile counterpart of Cherry Desktop's `src/main/services`. It owns
backend-facing product workflows, platform capabilities, and third-party services that do not
belong to AI or entity persistence.

The correspondence is by responsibility, not by file. Desktop process boundaries place some
equivalent workflows in DataApi handlers, Main AI modules, or renderer owners. Mobile keeps those
rules here when they belong behind the in-process Data API or workflow seam. The directory name is
an alignment and ownership bucket; it does not require every mobile-owned type to use a `Service`
suffix.

## Ownership

Each service has one directory entry. Use the root for its primary workflow and a named
sub-entry for an independently consumed capability. A registry belongs to the capability that
dispatches it. In particular:

- `webSearch/providers/registry` binds every provider ID to a driver, including local fetch and
  the Jina mirror strategy. Protocol modules stay in the web search package.
- `jobs/definitions` describes payloads. `jobs/registry` binds each declared type to one
  handler. `jobs/runtime` schedules and recovers persisted work.
- `modelSetup` coordinates initial model selection using `models` and `providers`.
- `serviceSetup` checks the active local approval and current profile before handing private input to
  the provider, plugin or MCP workflow. Recovery reads those saved configurations. A tool decision
  carries no credentials and confers no permission to change defaults or Agent bindings.
- `file` exposes the managed file workflow. Storage, readers, text extraction, metadata,
  attachments, imports, preview and editing each own separate operations.

- `diagnostics` owns metadata-only bundle inspection, archive creation, system saving and upload.
  It receives request snapshots through a constructor interface; process logging persists only
  warning/error summaries. See [Diagnostics](diagnostics/README.md).
- `models`, `paintings`, `mcp`, `providers`, and `profile` expose mobile workflow
  factories named `createXxxModule()`. Their modules retain only orchestration that earns a
  frontend workflow contract; resource CRUD remains in Data API handlers.
- `webSearch` retains the desktop-aligned `WebSearchService`. Device permissions are adapted by
  `DevicePermissions`, which directly implements the shared `PermissionsModule` contract;
  avatar storage remains a set of domain functions.
- `file` owns the Expo managed-file storage adapter, the validated `fileContent` port over it,
  native local-file hashing (`fileHash`), and file maintenance orchestration. File-entry and
  reference persistence remain in `src/backend/data/services`.
- [`notifications`](./notifications) pulls published mobile announcements and account events.
  `CloudRuntime` owns the signed session and current entitlements. The notification runtime
  coalesces foreground requests and drops results from superseded accounts or audiences.
  [NotificationRecordService](../data/services/notificationRecord) stores each feed,
  its local read receipts and the account cursor in the profile's backend cache.
- `jobs` owns durable job orchestration. `JobHandlerRegistry` is the composition assembly service:
  it imports domain handlers and their dependencies, then exposes one frozen registry to the
  feature-agnostic `JobRuntime`. The runtime itself depends only on the database, that registry,
  and the `KeepAliveSource` capability; it must not import paintings or background activity
  implementations directly.
- `keepAlive` owns the reference-counted `KeepAliveCoordinator`: official continued processing for
  foreground user work on iOS 26+, finite UIKit time and consented audio fallback, and a foreground service on Android. Each consumer decides when to
  acquire and how to handle expiry. Questions and approvals retain execution leases; the last
  consumer's release stops shared protection immediately on both platforms. Local Agent execution owns stable
  Session leases independently of reply presentation. `backgroundActivity` owns the feature-agnostic
  `BackgroundActivityManager` session driver and the presenter seam over iOS Live Activities.
  Domain meaning stays with the consumers: `backgroundReply` is chat's adapter (turn state
  machine, content and icon derivation), and the painting job handler drives its own session.
  CherryUI owns the fixed platform layout and visual policy; feature modules only register that
  renderer with their typed activity name. Feature props contracts sit in
  `src/shared/backgroundActivity`, and bootstrap/runtime configures the host-scoped activity
  environment before lifecycle services initialize.
- `jobs`, `keepAlive`, and `backgroundActivity` stay in `backend/services`: they are backend
  workflow and platform capabilities. They do not belong in `backend/core`, whose lifecycle and
  resource primitives remain independent of persistence, Expo modules, and product domains.
- `src/backend/data/services` remains reserved for entity persistence and data-specific
  transformations.
- `desktopConnections` owns pairing, device-only credentials, and one-way incremental imports.
  `DesktopConnectionRuntime` implements the shared workflow contract directly, serializes
  credential operations, and cancels/drains requests before its host's database closes.
  Bootstrap injects a persistence service bound to that same database; list/detail reads remain
  in Data API. Pairing uses a temporary [DesktopSession](./desktopConnections/DesktopSession.ts).
  After pairing, [DesktopConnectionManager](./desktopConnections/DesktopConnectionManager.ts)
  shares the desktop connection across configuration sync and remote conversations.
  See [Remote Access](../../../docs/references/remote-access/README.md).
- `ssh` owns native SSH command admission, host identity trust, device-only credentials, temporary
  conversation target selection and cleanup. Profile reads remain in Data API. See
  [SSH connections](../../../docs/references/ssh.md) for boundaries and limits.
- `analytics` owns anonymous product reporting through `@cherrystudio/analytics-client`. Its client
  exists only while data collection is consented under the current privacy policy, so revoking
  consent destroys it along with anything queued. It keeps the desktop-aligned client identity in
  `app.user.id`, which a desktop pairing replaces. Local usage facts stay in
  `src/backend/data/services/aiUsageRecord`. Analytics watches committed session changes and
  invocations. It reads the transcript and immutable usage ledger through `analyticsHistory`
  to recover missed notifications. Chat never waits for analytics or writes delivery state.
  Only the first successful top-level local text reply qualifies for the empty `activated` event.
  The profile cache keeps the activation state, the last processed usage ID and up to 1,000
  pending calls. Restore retains this device's queue and skips the imported ledger. Consent or
  identity changes invalidate the previous queue. Delayed calls use their original completion
  time to exclude calls from before the current opt-in.
  The mobile HTTP bridge enables SDK retries on network errors and timeouts. Launch, foreground
  and background transitions wake pending delivery. Events expire after 35 days. A lost response
  can cause redelivery, so activation reports should deduplicate by channel and client ID.
- `jsSandbox` adapts the native `modules/js-sandbox` runtime: run ids, concurrency slots,
  cancellation through the caller's `AbortSignal`, and outcome validation. `run` serves bounded
  computations such as local page extraction, whose callers own their limits; `startBridge` is the
  message channel the Agent's Code Mode drives.
- `src/backend/ai` remains reserved for the Pi Agent Host, non-conversation AI SDK generation,
  provider adaptation, and MCP connection behavior.
- [`http`](./http/README.md) owns non-streaming HTTP(S) request/response infrastructure for external services. It
  exposes an app-owned `HttpClient` contract over one shared Axios transport. Each client carries
  an immutable route whose base URL, defaults, and interceptors are selected only for that client's
  requests. The module does not own device discovery, authentication protocols, retries, response
  schemas, or frontend cache state. Local entity access remains in Data API and `src/backend/data`;
  Pi, AI provider, MCP, and remote Agent streaming transports remain separate.

Workflow module factories accept narrow dependency objects. Bootstrap configures host-scoped
environment inputs, while the application service registry assembles lifecycle services.
`PaintingsModule` atomically creates receipts and enqueues work owned by the host-scoped
`JobRuntime`.

Direct desktop counterparts keep their `Service` names and public methods. Mobile additions use
`Module`, `Runtime`, `Session`, `Client`, `Adapter`, or `Manager` according to ownership; do not add
parallel `Backend`, `Service`, and `Impl` wrappers for one capability.
