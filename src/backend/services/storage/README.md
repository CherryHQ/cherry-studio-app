# Local Storage Service

`createStorageModule` implements `Backend.storage` (`StorageModule`), providing asynchronous,
cancellable 6-category storage inspection and lease-safe One-Tap Clear Cache.

- `storagePathGuard.ts` normalizes `file://` URIs, rejects path traversal and non-`file://` schemes,
  enforces strict child-of-cache containment, and checks active download URI overlaps.
- `storageFileSystem.ts` wraps `expo-file-system` behind `StorageFileSystem` and walks directory
  trees non-blockingly (`yieldToRuntime`, `AbortSignal`, cycle/depth bounds, symlink non-traversal).
- `tempCacheTargets.ts` holds the explicit allowlist of rebuildable `Paths.cache` directories and
  root entries with their active lease kinds.
- `storageProviders.ts` defines extensible hooks for Mini Apps (M1) and Built-in Browser (M3),
  gracefully reporting `0 B` when absent.
- `createStorageModule.ts` composes inspection, serialized lease-safe cleanup, and `VoiceModel`
  delegation.

See [Local Storage Management & Safe Cleanup](../../../../docs/references/data/storage-management.md).
