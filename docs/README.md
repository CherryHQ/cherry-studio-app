# Cherry Studio Mobile Documentation

This directory is the entry point for project-owned documentation.

## Guides

Guides are task-oriented procedures for changing or extending the application.

| Document | Description |
| --- | --- |
| [Development](./guides/development.md) | Set up the environment, run the development client, and find validation and packaging guides |
| [Extending Cherry Mobile](./guides/extending.md) | Add resource endpoints, workflows, persistence, backend behavior, and UI |
| [Git Workflow](./guides/git-workflow.md) | Commits, stacked PRs, review readiness, and case-only renames |
| [Internationalization](./guides/internationalization.md) | Supported languages, shared resolution, translation resources, and PR checks |
| [GitHub Plugin Authorization](./guides/github-plugin-authorization.md) | Publisher OAuth App configuration, in-app browser authorization, token renewal, and acceptance prerequisites |
| [Local EAS Builds](./guides/local-builds.md) | Local installation packages, Sentry environment variables, and build profiles |
| [Native Releases](./guides/cloud-releases.md) | Workstation preparation, Mac Studio delivery, store submission and release completion |
| [Application Updates](./guides/app-updates.md) | EAS incremental code/asset updates, distribution channels, staged rollout, and rollback |
| [Parallel Device Testing](./guides/parallel-device-testing.md) | Agent self-test preparation design, shared resident and temporary devices, development-client reuse, and cleanup |
| [Feature Map](./features/README.md) | User-perspective verification sitemap with verified `testID` controls, drivers, acceptance criteria, and pitfalls |
| [Testing And CI](./guides/testing-and-ci.md) | Focused checks, test value, local PR gates, and remote CI |
| [UI Development](./guides/ui-development.md) | CherryUI ownership and reusable React component composition |

## References

References describe the current architecture, terminology, constraints, and measured behavior.
They are the source of truth for how the repository works today.

### Architecture And Conventions

| Document | Description |
| --- | --- |
| [Architecture Overview](./references/architecture-overview.md) | Runtime model, source ownership, dependency boundaries, and frontend/backend interfaces |
| [Request Routing](./references/architecture-overview.md#request-routing) | Choose an entry point for data, settings, workflows, HTTP, AI, downloads, jobs or remote sessions |
| [Code Organization](./references/code-organization.md) | Module placement, domain promotion, layer ownership, public surfaces, and retiring superseded code |
| [Shared Building Blocks](./references/shared-building-blocks.md) | Index of capabilities that already have one owner, to check before writing a helper |
| [Domain Language](./references/domain-language.md) | Shared product and architecture terminology |
| [Naming Conventions](./references/naming-conventions.md) | File, directory, identifier, and documentation naming rules |
| [Runtime Ownership](./references/runtime-ownership.md) | Bootstrap, app runtimes, caller-owned sessions, cleanup, and post-ready work |
| [Universal Package](./references/universal-package.md) | `@cherrystudio/universal` consumers, ownership and imports |
| [Navigation And Insets](./references/navigation-and-insets.md) | Router structure, native gestures, sheets, safe areas, and edge-to-edge layout |
| [Interaction And Gesture Arbitration](./references/interaction-and-gesture-arbitration.md) | Target contract for tap, long press, scroll, app-defined pan, and native text selection (`Status: design`) |
| [Splash Screen And Startup Animation](./references/splash-screen-and-startup-animation.md) | Native launch surface, readiness gate, and onboarding boundaries |
| [UI Components](./references/ui-components.md) | Interaction component ownership and platform enhancement rules |
| [UI Capabilities](./references/ui-capabilities.md) | Public CherryUI exports, import paths, and enforcement rules |
| [Expo UI Bottom Sheet Navigation](./references/expo-ui-bottom-sheet-navigation.md) | Sheet page transitions, physical stacking, and platform constraints |
| [Design Spec](../DESIGN.md) | Visual and motion decisions: token sourcing, contrast, type scale, hierarchy, interaction motion, and literal-colour exemptions |

### Product Systems

| Document | Description |
| --- | --- |
| [Enterprise Edition](./references/enterprise.md) | Cloud/private accounts, data profiles, organization-owned resources, synchronization, and backup rules |
| [Feature Guide System](./references/feature-guide-design.md) | Decoupled in-app feature guide and formal-release cross-version upgrade engine using unified spotlight and non-blocking popover modes (implemented; typecheck, unit tests, and device verification pending) |
| [Agent Architecture](./references/agent/README.md) | Implemented Agent Host, Pi Runtime, persistence, tools, and current boundaries |
| [Office Tools Design](./references/agent/office-tools-design.md) | DOCX/XLSX/PPTX generation, bounded editing, preview selections and QuickJS/Pi Durable integration; acceptance pending |
| [Built-In MCP Integrations](./references/agent/built-in-mcp-design.md) | As-built GitHub, Amap and Feishu cloud MCP connectors, GitHub and Feishu browser authorization, the plugin registry and the six-platform scope |
| [Built-In MCP Roadmap](./references/agent/built-in-mcp-roadmap.md) | Future multi-account, HTTP reuse, direct-API transport and instruction resources. See [Built-In MCP Integrations](./references/agent/built-in-mcp-design.md) and the [module contract](../src/backend/services/builtInMcp/README.md) for current behavior. |
| [AI Provider Integration](./references/ai/provider-integration.md) | Pi Agent provider resolution and non-conversation AI SDK generation |
| [Backend AI Target Architecture](./references/ai/target-architecture.md) | Local AI execution and the desktop conversation boundary |
| [Desktop AI Package Reuse](./references/ai/desktop-package-reuse.md) | Published AI packages, provider admission, Pi boundaries, and image-runtime reuse |
| [Provider Serving Boundaries](./references/ai/provider-serving-boundaries.md) | Shared Provider connection facts and capability-specific language and image execution boundaries |
| [Background Activity Presentation](./references/background-activity-presentation.md) | Live Activity and notification presentation windows, settled-surface retirement, and per-destination limits |
| [Chat Streaming And Rendering](./references/chat/streaming-and-rendering.md) | Agent Session streaming, message windows, persistence, and rendering boundaries |
| [Chat Input Interaction](./references/chat/input-interaction.md) | Scoped keyboard and selection rules that preserve existing composer design and animations; native acceptance pending |
| [Data Layer](./references/data/README.md) | Data API, preferences, caches, SQLite ownership, and service composition |
| [File Model](./references/data/file-model.md) | Sandbox file ownership, immutability, references, lifecycle, and user-triggered deletion |
| [File Preview And Viewer](./references/file-preview-and-viewer.md) | File kinds, open policy, in-app viewing and export; native acceptance pending |
| [Document Export](./references/document-export.md) | Unified sharing, Markdown/HTML and paged images, temporary artifacts, explicit saving, and pending device acceptance |
| [AI Content Metadata](./references/ai-content-labeling-design.md) | Implicit labels at generation/edit time, source inheritance, format coverage, upstream identity coverage, and pending native acceptance |
| [HTML Conversion](./references/html-conversion.md) | HTML to PNG and image-based PPTX, native capture, streaming output, implementation selection and pending acceptance |
| [Job Runtime](./references/job-runtime.md) | Durable job ledger, dispatch, cancellation, recovery, and painting generation |
| [Lifecycle](./references/lifecycle/README.md) | Service host, startup phases, teardown, and resource-scope coordination |
| [Storage Engine](./references/data/storage-engine.md) | Current SQLite engine, workarounds, and migration criteria |
| [Remote Access](./references/remote-access/README.md) | Pairing, configuration sync, and Agent access over the desktop's encrypted channel |
| [Voice Input And Speech](./references/voice.md) | Dictation and read-aloud engines, AI voice models, and audio attachment transcription |
| [Web Search](./references/web-search.md) | External search providers and provider-native web search |
| [DeepSeek Services](./references/deepseek-services.md) | Shared model credentials, built-in file tool settings, cloud voice and native web tools; acceptance pending |

## Documentation Governance

- Put task-oriented procedures under `docs/guides`.
- Put current technical facts, rules, and constraints under `docs/references`.
- A reference may describe a design that is not yet built, but only when it carries a
  `Status:` line naming its state (`design`, `as-built`, `Phase N landed`) and it does not
  overwrite the current-state description of anything it will replace. Current-state references
  change in the same PR as the code, never ahead of it — a reference that describes an intended
  future as if it were present is the one failure mode this rule exists to prevent. Promote a
  design document to current-state prose as each phase lands, and record superseded decisions as
  explicit deviations rather than silent edits.
- Keep module-specific `README.md` files beside the code they describe and link to these documents
  for repository-wide rules.
- Do not add ADR or TODO directories. Git history preserves superseded decisions; unfinished work
  belongs in the project issue tracker rather than current-state documentation.
- Update references in the same change as the behavior or structure they describe.
- Write project documentation in English and keep relative Markdown links valid.
