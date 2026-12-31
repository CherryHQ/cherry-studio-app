# Code Organization

This reference defines module placement, domain promotion, layer ownership, public surfaces, and
retiring superseded code.
Use [Naming Conventions](./naming-conventions.md) after choosing the owner and location.

## Choose The Narrowest Owner

Keep code with the page, layer, or package that owns its behavior. Promote it only when a new
independent consumer creates a broader owner.

| Code | Owner |
| --- | --- |
| Expo Router adapter | `src/app` |
| Route-bound UI and orchestration | `src/frontend/features/<page>` |
| Component family shared by independent pages | `src/frontend/components/<Family>` |
| App-wide header, navigation, and startup integration | `src/frontend/appShell` |
| Frontend query, preference, and cache infrastructure | `src/frontend/data` |
| Backend AI adaptation | `src/backend/ai` |
| Backend persistence and Data API implementation | `src/backend/data` |
| Backend workflow, platform, and external capability | `src/backend/services` |
| Mobile-native pure contract or helper used by frontend and backend | `src/shared` |
| Existing contracts required by the AI runtime package | [`packages/universal`](./universal-package.md) (frozen) |
| Reusable platform-neutral product interaction component | `packages/ui` |
| Web page bundled into the app and rendered in a WebView | `packages/<name>` with its own web toolchain |
| Global or generated declaration | `src/types` |

The repository and `src` top-level directory sets are closed by default. The current `src` roots are
`app`, `bootstrap`, `frontend`, `backend`, `shared`, and `types`. Add a new root only when no existing
owner can contain the capability without changing its meaning, and document its non-overlapping
scope in the PR.

## Build The Page Tree First

A page screen is the default owner of route-bound UI. Nest child page implementations beneath their
parent page instead of flattening them into domain-like siblings.

- Keep route-owned UI under its page until a second independent page consumes it. Multiple imports
  inside one page tree still have one owner.
- Put top-level pages under `src/frontend/features/<name>` and child pages beneath the owning parent,
  such as `src/frontend/features/settings/provider/detail`.
- Keep page-private components, hooks, context, utilities, and tests inside that page tree.
- Put a shared component family under `src/frontend/components/<Family>` only after a second
  independent page owner appears.
- Put each backend capability under `src/backend/services/<name>`.
- Keep one persistence service in `src/backend/data/services/<name>/index.ts`; keep a small helper in the nearest
  owning `utils` directory.
- App Shell modules may be app-wide with one direct consumer when they expose a stable boundary and
  document that ownership under `src/frontend/appShell`.

Page-specific UI remains with its page. A reusable interaction primitive belongs in CherryUI;
follow [UI Development](../guides/ui-development.md) before extracting or adding one.

## Respect Layer Ownership

Repeated bucket names express different owners:

| Path | Ownership |
| --- | --- |
| `src/frontend/data` | Frontend providers, endpoint query keys, data hooks, and UI cache state |
| `src/shared/data` | Mobile-owned entities, DTO schemas, preferences, cache schemas, and data errors |
| `packages/universal/src/data/types` | Transitional home of the entity types `packages/ai-runtime` still imports |
| `src/backend/data` | Backend cache, preferences, SQLite, migrations, and persistence services |
| `src/frontend/utils` | Pure helpers used by independent frontend domains |
| `src/backend/utils` | Pure helpers used by independent backend domains |
| `src/shared/utils` | Mobile-native pure helpers used by frontend and backend |
| `packages/universal/src/utils` | Model and URL helpers consumed by the AI runtime package |
| `src/frontend/types`, `src/backend/types` | Declarations owned by one layer |
| `src/types` | Global environment and generated declarations only |

A second consumer in another layer may justify promotion to `shared`; it does not justify a root
`src/utils` bucket or layer-specific declarations in `src/types`. Keep concrete backend services out
of frontend state. See [Architecture Overview](./architecture-overview.md) for dependency direction
and [Runtime Ownership](./runtime-ownership.md) for long-lived resources.

## Expose Deliberate Public Surfaces

Give an independently callable component, page, service, handler or registry its own directory
from its first file. The directory names the owner and its import path stays stable as it grows.

- Implement the named page or component in `index.tsx`. Compose private children from
  `components/<Child>/index.tsx`. Keep hooks, pure helpers, types and tests with their owner.
- Implement the primary class, factory, contract or registry in `index.ts`. Use an explicit named
  re-export list when several peers share one public surface. Avoid a second forwarding file for
  the primary implementation. Never pair two entries or shadow a directory with a sibling file.
- Register implementations at the owning extension point. Keep one authoritative keyed list,
  derive membership from it and validate coverage against the protocol. Preserve explicit ordering
  and deferred loading. Importing an entry must not start services or register side effects.
- Each level should express ownership, a collection or a required platform boundary. Remove
  repeated names and pass-through layers. Promote a child to its nearest shared owner when an
  independent caller needs it. File count and path length do not decide ownership.
- Import another module through its directory. Inside the module, import its children directly.
  Never route a dependency back through an ancestor entry, including a type-only dependency.
- A pure-logic sub-entry may be public when loading the UI root would pull in unrelated native
  dependencies. Declare it in the module README and keep private buckets inaccessible; for example,
  `ModelPicker/badges` exposes model badge rules without loading picker components.
- Private `components`, `hooks`, and `utils` buckets do not need barrels.
- Route files remain thin adapters to exact page boundaries.

When choosing between `Module`, `Runtime`, `Session`, `Client`, `Adapter`, or `Manager`, use
[Runtime Ownership](./runtime-ownership.md#role-names).

## Reuse And Retire

- Check [Shared Building Blocks](./shared-building-blocks.md) before adding a helper, parser,
  transport adapter, store, or component. Extend the listed owner instead of adding a second copy.
- A change that replaces an implementation removes the superseded one in the same change, including
  exports, branches, native functions, tests, documentation, and translation keys that only served
  it.
- Compatibility code is for data and formats that shipped in a release. Run
  `git tag --contains <commit>` on the commit that introduced the old shape; shapes that never
  reached a release tag are replaced without compatibility paths.

## Import Paths

- Use `@/frontend/...`, `@/backend/...`, `@/shared/...`, and `@/bootstrap/...` for imports across
  app modules, respecting the layer direction and public surfaces above.
- Use `@/assets/...` for repository-root assets, including JSON catalogs and static image
  `require()` calls. Do not traverse parent directories to reach these assets from app code,
  tests, or Storybook stories.
- Keep relative imports for leaf files within the same module or page tree and for local
  re-exports. Import workspace packages through their `@cherrystudio/...` public surfaces.
- Inside `packages/ui/src/`, use the package-internal `@ui/*` alias instead of multi-level parent
  relative imports (`../../...`). `@ui/*` is blocked outside `packages/ui/src/`.
- `tsconfig.json` owns app aliases; Expo reads these paths automatically. Keep Jest's
  `moduleNameMapper` in sync, with `@/assets/*` before the general `@/*` mapping.

## Automated dependency boundaries

[Oxlint](../../oxlint.config.mts) checks resolved dependencies and [inferred table types](./naming-conventions.md).
In application code, package sources, native bindings and scripts it also rejects conflicting
TypeScript entries and imports through the current or an ancestor entry. For example, the
[file collection](../../packages/ui/src/components/file-browser/file-collection/index.tsx) uses
its sibling [row](../../packages/ui/src/components/file-browser/row/index.tsx) directly. The
[boundary plugin](../../scripts/oxlint/plugins/cherry-boundaries.cjs) also checks that deferred
backend loads use the same module for their type and runtime value. Layer rules still apply.

Declare private surfaces and exceptions in the config. Keep the frontend data client public
through `@/frontend/data` and the ModelPicker badge entry independent of its full UI.
`backend/core/application/serviceRegistry/index.ts` may name service implementations.
`piModelResolver.ts` connects runtime-neutral requests to persisted configuration and native transport.
`PiProviderAccountAdapter.ts` connects Pi account flows to the app's account and OAuth dependencies.

[Cross-file checks](../../scripts/checks/organization/index.ts) compare Jest aliases with TypeScript
and enforce the [universal inventory](./universal-package.md). Run `pnpm architecture` to list
the current owners by directory and check registration. Each backend workflow key has a contract
directory. Each data resource group has the same name in the schema entry, handler directory and
lazy loader. A shared URL prefix can still dispatch to more than one group. The registry check
also matches literal `new Directory(Paths.cache, '…')` paths against storage policies. Reference
the registered name when adding a backend writer. Generated names have a separate lease policy.

The organization check rejects cycles in static value imports and named re-exports across the
app, CherryUI and AI runtime source trees. It follows relative imports and the `@/` and `@ui/`
aliases. It does not evaluate platform selection, package aliases, type-only edges, `require` or
dynamic imports.
The check runs on source changes, including deletions. Component lint also checks single named
implementations, directory spelling and duplicate entries. A private platform adapter can select
its own implementation through its directory entry. Parent components must keep the adapter private.
[Boundary fixtures](../../scripts/__tests__/architectureBoundaries.test.ts) run in targeted Jest
and full CI.

Enterprise implementation lives under `backend/services/enterprise`. Common backend modules cannot
import it; bootstrap and `serviceRegistry/index.ts` assemble it. See [Enterprise Edition](./enterprise.md).

### Request boundaries

When Oxlint reports a request boundary, start with [Request Routing](./architecture-overview.md#request-routing).

| Diagnostic | Fix |
| --- | --- |
| `cherry-boundaries/no-direct-http` in a route or frontend module | Use a resource hook or `useBackendModule`. Move external I/O to the backend workflow. |
| `no-direct-http` in shared, data or lifecycle core | Have the owning service fetch and validate the result, then pass it in. |
| `no-direct-http` in the Agent runtime | Use the injected transport. See the [Pi bindings](../../src/backend/ai/README.md#backend-ownership) for model and account requests. |
| `no-direct-http` in a service | Replace Axios, raw fetch or XMLHttpRequest with the [public HTTP client or SDK bridge](../guides/extending.md#add-an-external-request). Check [native response owners](../../src/backend/services/http/README.md#native-response-owners) for live protocols. |
| `cherry-boundaries/no-restricted-paths` for HTTP internals | Import the named exports from `@/backend/services/http`. |
| `no-restricted-paths` for a model SDK in services or data | Put execution behind [backend AI](../../src/backend/ai/README.md). Bootstrap supplies the operation to the workflow. Persistence receives the result. |

These checks cover source dependencies and direct global access. The domain still decides how
to validate an endpoint, handle cancellation, and recover after an uncertain outcome.
