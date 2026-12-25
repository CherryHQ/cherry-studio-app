# Local Storage Service

`createStorageModule` implements the inspection and cleanup methods of `Backend.storage`.

- `tempCacheTargets.ts` lists eligible cache names, entry types and work that blocks cleanup.
- `storagePathGuard.ts` checks local file URIs, containment and active download paths.
- `storageFileSystem.ts` lists raw names asynchronously, sizes files in bounded batches and
  delegates individual cache file removal to the [private storage module](../../../../modules/backup-storage/README.md).
- [`index.ts`](./index.ts) measures the active profile and selected cache locations, serializes
  cleanup, rechecks active work and reports successful deletions, skips and failures.

See [Local Storage Management](../../../../docs/references/data/storage-management.md).
