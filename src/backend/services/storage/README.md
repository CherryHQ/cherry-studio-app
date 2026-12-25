# Local Storage Service

`createStorageModule` implements storage inspection, cleanup and private card snapshots for `Backend.storage`.

- `tempCacheTargets.ts` lists eligible cache names, entry types and work that blocks cleanup.
- `storagePathGuard.ts` checks local file URIs, containment and active download paths.
- `storageFileSystem.ts` lists raw names asynchronously, sizes files in bounded batches and
  delegates individual cache file removal to the [private storage module](../../../../modules/backup-storage/README.md).
- [`index.ts`](./index.ts) measures the active profile and selected cache locations, serializes
  cleanup, rechecks active work and reports successful deletions, skips and failures.
- [`cardTextSnapshots.ts`](./cardTextSnapshots.ts) saves explicitly selected card text under a
  profile-scoped device key and returns a reference to the editor. Draft removal supplies that
  reference for deletion. Inspecting disk usage and clearing temporary files never read text.

See [Local Storage Management](../../../../docs/references/data/storage-management.md).
