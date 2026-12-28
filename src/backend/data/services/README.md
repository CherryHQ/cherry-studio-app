# Backend Data Services

Mobile data services migrated from the desktop `src/main/data/services` directory.

## Scope

- Keep service names, method names, ordering semantics, and service comments aligned with desktop
  unless mobile has a documented runtime compatibility reason to diverge.
- Ordinary entity services are module singletons. Resolve `application.get('DbService')` inside each
  call so a replacement host never inherits a closed connection. A lifecycle-owned workflow that
  must finish or cancel work on its original host may pass that host's service to its own instance.
- Desktop logger calls are omitted here unless mobile has an equivalent logging service.
- Mobile-only `SshProfileService` persists connection configuration in a dedicated MMKV store,
  separate from disposable caches. Credentials belong to `SshRuntime` and SecureStore.
- Keep the complete desktop business-service surface, including Agent, Knowledge, job, translate,
  mini-app, MCP, file, and painting persistence, even when mobile has no corresponding UI or
  execution runtime.

## Runtime

`src/bootstrap/composition/dataServices/index.ts` names the entity singletons and exposes the
current host's cache and preference services. `backendServices/index.ts` combines these with the
runtime dependencies. That concrete graph is private to bootstrap. Resource operations are exposed through
handlers in `src/backend/data/api`, while `src/bootstrap/composition/workflows/index.ts` exposes only
orchestration that qualifies for a frontend-visible `XxxModule` in `src/shared/contracts`.

The service layer supplies workflow decisions when it creates the entity services.
`providers/providerData.ts` waits for catalog seeding before listing providers.
`providers/modelData.ts` prepares the registry for execution, while list previews can use stored
labels. `agents/agentData.ts` checks Cloud availability before inheriting a saved default.
Resolve these dependencies on the active host at call time, or on the originating host for
a lifecycle-owned import. Do not look up workflow runtimes from the data layer.

## Database Access

Use `DbService.withReadDb` for standalone Drizzle queries and `withRead` for native async reads.
The app shares one SQLite connection. A direct query can see another operation's uncommitted
changes, including rows that will roll back. Keep related statements such as a message and its
parts inside one read callback. Release it before downloading data or awaiting a write.

Inside a read callback or `withWriteTx`, use the supplied database and pass it to helpers.
Re-entering the queue can make a writer and a reader wait for each other. Use `getSqlite()`
only for a native statement inside an existing read or transaction on the same service.
See [service resolution and host replacement](../../../../docs/references/lifecycle/lifecycle-overview.md).

## Mobile Search Reads

Session listing and content search use `db/readSqliteRows.ts` to execute bound SQL through Expo's
native async reader. The regular Drizzle Expo driver is synchronous even when its result is
awaited. Cancellation is cooperative: the current native statement may finish, but its result is
discarded and no subsequent candidate batch is issued.

Content search uses trigram LIKE candidates only for terms with at least three characters and no
SQL wildcard characters. Other terms are matched literally within chronological batches, backed
by the mobile `agent_session_message_created_id_idx` index. Each read returns at most 200 candidates;
short/literal-wildcard searches inspect at most 500 candidates per page, indexed searches 5,000.
Reaching that budget returns the last scanned position even if there are no matches. Only an
exhausted source drops its continuation. Batches advance by `(created_at, id)`, without OFFSET.

The index stores visible text, so indexed terms never scan the FTS table; visible-text filtering
preserves fenced and inline code. Snippets collapse lines and include the
earliest keyword instead of starting with a separate context-only or ellipsis line.
