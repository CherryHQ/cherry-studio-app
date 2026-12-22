# Cherry Studio Mobile

Cherry Mobile is Cherry Studio's Expo and React Native client.

Use `pnpm@12.2.1`. This repository has no root application build script. Run the complete
repository type check with `pnpm typecheck`.

Project architecture and conventions govern how reusable skills apply here. Generic examples do
not replace the custom development client, Uniwind styling, CherryUI ownership, public module
boundaries, or project naming and motion contracts. Keep personal agent preferences in user-level
configuration, not in repository rules.

- Before using a project skill, read [Project Skills](.agents/skills/README.md) for repository usage
  rules and required dependencies. Keep upstream skill files unchanged.
- Before installing, adding, patching, or rebuilding dependencies, read
  [Dependencies](docs/guides/development.md#dependencies). Run one `pnpm install` at a time per
  checkout, wait for hook-started installs to finish, and never run `pnpm rebuild`.
- When naming or renaming files, directories, identifiers, or documentation, read
  [Naming Conventions](docs/references/naming-conventions.md).
- When adding, moving, or exposing modules, read
  [Code Organization](docs/references/code-organization.md). Before writing a helper, parser,
  transport adapter, store, or component, check
  [Shared Building Blocks](docs/references/shared-building-blocks.md). For data, network, and AI
  calls, choose the owner in [Request Routing](docs/references/architecture-overview.md#request-routing).
- When adding, changing, removing, or running tests, read
  [Testing And CI](docs/guides/testing-and-ci.md). For local PR work, run targeted tests
  (`pnpm test:changed` or explicit test file paths) plus `pnpm check:changed` instead of full
  `pnpm test`.
- When changing user-visible copy, translations, or supported languages, read
  [Internationalization](docs/guides/internationalization.md). The coding AI must directly
  translate new or changed copy into every supported locale in the same change, using the feature
  context and glossary. `pnpm i18n:sync` scaffolds resources; `pnpm i18n:check` and CI only validate
  them. Do not add an automatic translation workflow or translation service. The shared language
  resolver owns locale selection for UI and Agent behavior.
- Before creating commits, splitting work, or opening a pull request, read
  [Git Workflow](docs/guides/git-workflow.md).
- Before preparing or publishing a release, follow [Native Releases](docs/guides/cloud-releases.md).
- Before creating installation packages or changing build configuration, read
  [Local EAS Builds](docs/guides/local-builds.md). Use `pnpm build:local` for local EAS packaging;
  it defaults to development. Sentry reporting and build-time uploads are production-only.
- When building or changing product UI, read
  [UI Development](docs/guides/ui-development.md) and [Design Spec](DESIGN.md). The project motion
  contract determines whether and how an interaction moves; generic skill guidance does not make
  animation mandatory.
- Find public CherryUI exports, import paths, and enforcement rules in [UI Capabilities](docs/references/ui-capabilities.md).
- When changing animations, keyboard/drawer interactions, list rendering, navigation keep-alive, or
  `modules/liquid-material`, follow [Performance Guardrails](docs/references/performance-guardrails.md).
- Before preparing or running agent-driven application acceptance, read
  [Parallel Device Testing](docs/guides/parallel-device-testing.md) and the user-perspective
  [Feature Map](docs/features/README.md) for the self-test preparation standard, verified `testID`
  controls, and `pnpm verify:device` workflow. Preparation marked as design is not implemented
  tooling and does not expand the active task's authorization.

## Trust Environment And Evidence

- **Encode lessons in structure first.** When fixing a repeated failure or workaround, prefer
  eliminating the error class via API/types/boundaries, then adding a deterministic check (Oxlint,
  contract test, or script) and removing existing bad examples, and only add prose to `AGENTS.md`
  or docs for judgment calls that cannot be encoded. Do not use comments or Markdown to excuse a
  workaround; `TODO` / `FIXME` comments must reference a GitHub issue (`TODO(#123)`).
- **Evidence defines completion.** Passing typecheck or lint does not prove runtime behavior.
  Reproduce bugs before fixing, re-verify with the same steps after fixing, and report exact
  commands, key outputs, and artifact paths. When a required check or device run cannot execute,
  report `inconclusive` with the concrete blocker instead of claiming success.
- **Independent verification for high-risk changes.** Do not treat the implementation turn alone as
  the final judge for architecture boundaries, database migrations, navigation stacks, permissions,
  or streaming/tool state machines; rely on CI gates, regression tests, or an independent
  verification pass before merging.
