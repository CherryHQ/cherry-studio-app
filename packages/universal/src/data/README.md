# Transitional Data Types

Mobile owns the data contracts in [src/shared/data](../../../../src/shared/data/README.md).
App code imports entities through `@/shared/data/types/<name>`. The matching modules in that
directory re-export declarations that still live here.

Workspace packages cannot import app code. `packages/ai-runtime` uses the
[model](./types/model.ts), [provider](./types/provider.ts) and
[usage record](./types/aiUsageRecord.ts) contracts through individual
`@cherrystudio/universal/data/types/*` imports.

The message, UI part and MCP server contracts have only mobile consumers. They can move into
their existing app modules without changing callers.

Keep new mobile data contracts in `src/shared/data`.
