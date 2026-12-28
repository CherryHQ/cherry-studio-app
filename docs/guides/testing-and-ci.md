# Testing And CI

This guide defines the focused development loop, test-value rules, local pull request gates, and
the remote CI boundary.

Coding agents preparing application acceptance must also read
[Parallel Device Testing](./parallel-device-testing.md) for configuration preparation,
development-client reuse, and Conductor device isolation. That standard does not expand the user's
active authorization for checks, builds, device actions, or external calls. Preparation capabilities
marked as design must not be reported as implemented.

## Test The Owned Behavior

- Put a test at the lowest layer that owns the behavior. Prefer pure functions and hooks over
  reasserting the same behavior through a screen.
- A test must fail when its protected behavior regresses and remain stable across unrelated
  implementation changes.
- Do not write tests whose only claim is that a wrapper forwards props, a component renders without
  throwing, or an implementation collaborator was called.
- A mock interaction is valid when the interaction itself is the observable contract, such as a
  transaction boundary, request shape, callback order, cancellation, subscription, or cleanup.
- Do not add screen-level render suites. Exercise screen workflows on a device with `agent-device`;
  test their pure logic and hooks directly.
- Always cover database schemas and migrations, serialized contracts, upstream patch guards, and a
  regression that reproduces a bug being fixed.
- Remove a test only when it protects no behavior. If a valuable test is slow, change how it runs.

## Focused Development Loop

Format and lint only the files being changed:

```bash
pnpm exec oxfmt --no-error-on-unmatched-pattern <files...>
pnpm exec oxlint <files...>
```

Run `pnpm lint:types` to catch unhandled promises outside tests. The
[typed rules](../../oxlint.typed.config.mts) also check promise misuse and redundant awaits in
selected paths. This opt-in check uses `tsrs`. The regular typecheck still runs `tsc`.

For repeated local runs, `pnpm check:changed --cache` lets Vite Task reuse successful app typechecks
and translation checks. pnpm fetches the pinned runner on demand. Remote caching stays off.

Run every fixed suite that protects the changed behavior, including relevant suites whose files were
not edited:

```bash
pnpm test:app -- path/to/file.test.ts --runInBand
pnpm --filter @cherrystudio/ai-runtime test src/path/to/file.test.ts
```

Set `AI_AGENT=1` for compact Oxlint and Vitest output if your agent is not detected automatically.
Jest runs app tests. Mobile covers adapters to the published AI and remote packages, which run
their own suites upstream.

Run only the specialized contract checks triggered by the change. Examples include
`pnpm docs:check-links`, `pnpm skills:check`, `pnpm design:check`, and database migration checks.

For translation or language changes, use `pnpm i18n:check` as described in
[Internationalization](./internationalization.md). PR CI runs the same read-only check;
`pnpm i18n:sync` is an explicit resource-editing step, not a test or translation service.

### Platform Component Families

Tests mirror the ownership boundary described in
[UI Components](../references/ui-components.md#component-family-anatomy):

- Shared public-component tests mock the extensionless private adapter and assert behavior owned by
  the shared shell.
- Adapter tests import the explicit `.ios` or `.android` file so the test does not depend on Jest's
  active platform resolution.
- Fallback tests load the exact extensionless file, including its source extension when necessary,
  so an iOS-default resolver cannot silently substitute the iOS adapter.
- Fallback assertions may use a dedicated `*-control.test.tsx` file or remain beside the shell test
  while a family is small, but they load the fallback explicitly and stay grouped by their owner.
- Provider SDKs are mocked only in adapter or fallback tests. Assertions target the shared contract
  mapping, not provider implementation details.

An app suite can render a real CherryUI composite while replacing its native children. The
[Jest adapter map](../../packages/ui/jest-adapters.cjs) is private to Jest. Keep each replacement
local to the suite. For example, `jest.mock('@test/cherry-ui/button', () =>
jest.requireActual('@test/cherry-ui').forward('Button'))` lets the composite use the same
button double as the app. The getter waits until the public mock has finished initializing.
Update the map when moving an adapter. Product imports still go through public entry points.

Run `pnpm ui:check-boundaries` when changing CherryUI exports, direct provider imports, or a private
platform adapter family.

## Before Requesting Review

Run applicable targeted unit tests covering the changed code and affected consumers using
`pnpm test:changed` or explicit file paths such as
`pnpm test:app -- path/to/file.test.ts --runInBand` and
`pnpm --filter @cherrystudio/ai-runtime test src/path/to/file.test.ts`. Run the incremental static
and typecheck gate matching PR CI:

```bash
pnpm check:changed
```

The [planner](../../scripts/changedChecks.ts) includes committed, staged, unstaged and untracked
changes against `main`. `pnpm check:changed` uses `--no-tests`. Preview the ordinary PR selection
with `pnpm check:plan --contracts-only`.

- Translation keys, UI boundaries and theme checks scan affected sources. Relevant deletions,
  shared configuration, catalogs, public entry points and rule changes select full checks for
  the affected scope. Running a check without file arguments checks its entire scope.
- [Migration checks](../../scripts/checkMigrations.ts) protect released signatures, journal order
  and bundle mappings. Both local test selection and ordinary PRs also compare the migrated
  database with Drizzle after migration or table definition changes. Run the affected upgrade
  and restore tests for database behavior.
- [Organization checks](../../scripts/checks/organization/index.ts) keep path aliases and the
  universal package inventory aligned. They also check module entries and static value cycles.
  `pnpm architecture` lists owners and validates registries. Oxlint checks component names,
  module imports, table types and lazy loads.

Reserve full local runs for explicit requests. Native fixtures require separate execution as
described [below](#remote-coverage-and-local-exceptions).

### Inspect Test Selection

Use `pnpm check:plan --json` to see the targets for the current diff and
`pnpm test:changed --dry-run` to preview the commands. For app tests, distinguish the two
inputs to Jest in [the planner](../../scripts/changedChecks.ts).

- `tests.app.relatedTargets` lists files whose imports Jest follows back to tests. For example,
  the [Storybook message suite](../../.rnstorybook/stories/messages/__tests__/messageFixtures.test.ts)
  imports `messageFixtures.ts`. Append `--listTests` to the printed Jest command to see the
  resolved suites without running them.
- `tests.app.explicitTests` covers dependencies outside that graph. The
  [composer contrast](../../packages/ui/src/components/composer/__tests__/composer.test.tsx)
  and [foundation variables](../../packages/ui/stories/foundations/__tests__/tokens.test.ts)
  suites read `native.css` directly. Android [billing lifecycle](../../modules/store-billing/__tests__/playLifecycleSafety.test.ts)
  and [offer selection](../../modules/store-billing/__tests__/playOfferSelection.test.ts)
  read `StoreBillingModule.kt`. Keep these inputs in `NON_IMPORT_APP_RULES` when moving files.
  A change to the CherryUI adapter map selects suites that use its private aliases.

If an expected suite is missing, run it by path and add a
[planner regression case](../../scripts/__tests__/changedChecks.test.ts).
A successful command with `--passWithNoTests` alone cannot confirm coverage.

### After Changing Dependencies

Adding or removing a package makes pnpm rewrite the whole peer graph, which duplicates packages that
were previously shared. Two copies of `expo` is enough to break Jest on its own: the copy `jest-expo`
initializes defines `globalThis.expo`, so the other copy dials a non-existent dev server from
`Expo.fx`, and the native-module mocks in `jest.setup.ts` stop matching the paths suites resolve.

Collapse the duplicates before pushing, then rerun the gates:

```bash
pnpm dedupe
```

This is not a one-time cleanup — every dependency change re-splits the graph, so it belongs to the
same commit as the change itself.

## Pull Request CI

[PR CI](../../.github/workflows/pr-ci.yml) runs on non-draft PRs targeting `main` when they open,
receive new commits, reopen, or are marked ready for review. By default, it uses
`scripts/changedChecks.ts` with `--contracts-only` to run scoped typechecks, incremental lint and
format checks, triggered specialized checks and the affected contract suites. The planner and
test worker use the same flag. Changes to lint rules, the check planner, Agent runtime contracts,
database schemas, migrations or dependency patches select explicit test paths. For example, a
change to the `@legendapp/list` patch checks both patch integrity and whether dragging cancels
automatic scrolling. The Android background notification suite runs when the background actions
patch, native receiver, notification bridge, system integration manifest or app notification
runtime changes. Dependency and Jest configuration changes
select the bounded contract set. Unrelated changes skip the test job. If Git cannot establish
the comparison base, the existing full-plan fallback applies.

The `lint` job installs project dependencies when the plan calls for Node-based checks. Markdown
changes and file deletions select `docs:check-links` and require this install. A plan limited to
`actionlint` skips project dependency installation.

For a full PR run, add `ci:full` before the next qualifying PR event. For a manual full run,
dispatch `pr-ci.yml` with `mode: full` on the ref you want to validate.

A new push cancels the PR's previous run.
[Cancel closed PR CI](../../.github/workflows/ci-cancel-closed-pr.yml) cancels unfinished PR CI runs
when a same-repository PR closes. The `CI` job succeeds only when planning succeeds and every planned `test`,
`typecheck`, and `lint` job reports success without unexpected skips; use `CI` as the required check
on `main`.

Full test coverage runs automatically outside ordinary PRs:

- [Release](../../.github/workflows/release.yml) calls `pr-ci.yml` with `mode: full` on every
  `v*.*.*` tag before building.
- [Nightly Full CI](../../.github/workflows/nightly-ci.yml) runs `pr-ci.yml` with `mode: full`
  every day at `17 18 * * *` UTC (02:17 Beijing time) and supports manual `workflow_dispatch`.

### Remote Coverage And Local Exceptions

- Root `pnpm test` runs the `ai-runtime` package suite, then root Jest.
- Provider registry schemas and catalog generation are tested upstream in the published package.
  Root Jest covers Mobile registry loading, compatibility projections, and consumed behavior.
- `scripts/__tests__/` suites are enabled in both `pnpm test:changed` and remote full CI runs
  (nightly, release tags, `ci:full`, and manual `workflow_dispatch`).
  `scripts/__tests__/patchReapplication.test.ts` checks each installed copy of every registered
  patch's package version, including peer variants in hashed `.pnpm` directories. The
  [patch authoring guide](./development.md#dependencies) keeps the rule that at least one hunk per
  patched file must stop matching after application.
- `scripts/__tests__/enrichedMarkdownInputMeasurement.test.ts` guards the iOS input measurement
  patch; its native `.mm` regression requires an explicitly selected simulator as described in
  [Development](./development.md#enriched-markdown-patch).
- `skills:check` checks public skill entry points, whitelist files, and Claude symlinks.
  `docs:check-links` checks relative file links in project docs, the
  [Project Skills usage rules](../../.agents/skills/README.md), and public skill Markdown, including
  linked skill prerequisites. One exact optional upstream reference is exempted as documented in
  those usage rules; other missing links fail.
- In root Markdown and `docs/`, `docs:check-links` also checks concrete JavaScript and TypeScript
  paths in backticks under `src/app`, `src/backend`, `src/bootstrap`, `src/frontend` and `src/shared`.
  Use a placeholder like `src/frontend/<page>.tsx` for examples. Link to package sources with a
  relative Markdown link to make the package root explicit.

The check skips Markdown anchors, remote URLs and dependencies mentioned only as plain text.
Declare required local skill dependencies as Markdown links in the project usage rules without
editing upstream skill files.

A PR is merge-ready only after its remote checks pass.
