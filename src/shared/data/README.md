# Data

Mobile-owned data entities, preferences, DTO schemas, pagination shapes, and data errors shared by
the mobile frontend and backend. This layer is independent of Cherry Desktop and follows one rule —
mobile persists what mobile reads. A desktop schema, field, or route with no mobile consumer is a
deliberate omission, not a gap.

## Scope

- `types`: entity and value types. App code imports every entity from this directory.
  Some files re-export [transitional declarations](../../../packages/universal/src/data/README.md).
  Keeping one declaration per schema lets its owner change without duplicating validation or
  changing application imports.
- `api`: endpoint DTO schemas, pagination shapes, data errors, and `ApiClient` — the
  platform-neutral resource interface shared by frontend endpoint hooks and the backend in-process
  `DataApiService` implementation.
- `preference`: DB-backed preference value types, defaults, and the separate `PreferenceClient`
  interface. The preference schema is hand-maintained and holds only the keys mobile reads.
- `cache`: cache schemas and pure cache-key helpers; concrete cache implementations remain with
  their runtime owner.
- `presets`: seed catalog data for web search providers.
- `managedPolicy.ts`: what the user may change in the active profile — edition capabilities and
  the policy of organization-delivered resources — enforced by data services and read by screens.

Database tables, Drizzle row types, and migrations are not shared contracts; they stay under
`src/backend/data/db`. Workflow-only contracts live in `src/shared/contracts`.
