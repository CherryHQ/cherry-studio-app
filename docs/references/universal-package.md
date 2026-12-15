# Universal Package

[`@cherrystudio/universal`](../../packages/universal/package.json) is a private workspace package.
It began as a subset of Cherry Desktop's shared code. Mobile now maintains the remaining modules
for [AI runtime](../../packages/ai-runtime/README.md) consumers. Workspace packages cannot import
the app, so these declarations stay outside `src` while the runtime needs them.

## Remaining Scope

| Runtime use | Modules |
| --- | --- |
| Provider configuration, model catalogs and usage capture | [Transitional data types](../../packages/universal/src/data/README.md) |
| Reasoning budgets and effort selection | [Reasoning](../../packages/universal/src/ai/reasoning.ts) and [effort options](../../packages/universal/src/types/aiSdk.ts) |
| Image transport failures | [Painting errors](../../packages/universal/src/ai/paintingGenerateError.ts) |
| Model identification, endpoint selection and provider addresses | [Model helpers](../../packages/universal/src/utils/model.ts) and [URL helpers](../../packages/universal/src/utils/url.ts) |

## Ownership And Imports

The [code organization contract](../../scripts/__tests__/codeOrganizationContracts.test.ts)
requires the production `.ts` and `.tsx` paths to match `frozenUniversalFiles` exactly.
Remove the file and its allowlist entry together. A stale entry fails the same check as an
unexpected file. Place new code
with its [narrowest owner](./code-organization.md#choose-the-narrowest-owner). For provider
adaptation, follow [Desktop package reuse](./ai/desktop-package-reuse.md).

- App data consumers use `@/shared/data/types/<name>`. That directory owns mobile schemas
  and re-exports the remaining shared declarations. Keep one declaration for each stored shape.
- App and runtime consumers import other modules through `@cherrystudio/universal/<path>`.
  The `@shared/*` alias is internal to the package. Keep the package independent of app,
  React, React Native and Expo imports.
- [Package exports](../../packages/universal/package.json) point directly to TypeScript source.
  The [app paths](../../tsconfig.json), [runtime paths](../../packages/ai-runtime/tsconfig.json)
  and [Jest mapping](../../jest.config.js) resolve the same modules.
