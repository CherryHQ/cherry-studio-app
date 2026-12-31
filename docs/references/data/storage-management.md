# Local Storage Management

The [Data settings section](../../../src/frontend/features/settings/data/LocalStorageSection/index.tsx)
reads [`Backend.storage`](../../../src/shared/contracts/storage/index.ts) on entry, on return from
another screen and after cleanup. Its total covers the categories below. It excludes unmeasured
app and operating system data. A failed directory read during inspection offers a retry.

## What the overview measures

The [storage service](../../../src/backend/services/storage/README.md) resolves durable paths
through the active profile's `profileRoot()`, `storageDirectory()` and `databaseDirectory()`.
The cache paths below are relative to `Paths.cache`. Inspection never modifies files.

| Category | Measured locations | Action |
| --- | --- | --- |
| Conversations | Active `cherry.db`, `cherry.db-wal` and `cherry.db-shm`, user/Agent/Provider avatars, profile chat backgrounds, `RemoteAgentAvatars`, `FilePreviewImages` and `FilePreview` | Read only |
| Files | Active store's `Data/Files` and installed `Data/Skills`, plus `RemoteAttachments` and `SshPreviews` | Read only |
| Voice Models | Native voice model root including SenseVoiceSmall, mili-tts voices, shared pronunciation files and the chibi-tts and KittenTTS 2 Pico packages | Manage in Settings → Voice → Offline models |
| Mini Apps | Active store's `Data/MiniApps` when present | Read only |
| Browser Data | `AgentBrowserCache` when present | Read only |
| Temporary Cache | Rebuildable Agent working storage and [allowlisted cache entries](../../../src/backend/services/storage/tempCacheTargets.ts) | Confirm Clear Cache |

The optional directories are measured directly. Browser cookies and credentials are outside
both scans and cleanup. The updater owns `app-updates/update.apk` and can retain a ready-to-install
state after its download ends. The entire updater directory stays outside the measured categories.

[StorageBreakdownBar](../../../packages/ui/src/components/storage-breakdown-bar/index.tsx)
uses CherryUI's semantic chart colors in both themes. The feature supplies localized labels,
sizes and an accessible total. Only positive values receive a segment.

## Inspection and cleanup

The [filesystem adapter](../../../src/backend/services/storage/storageFileSystem.ts) asynchronously
lists raw child names. It checks entry types before requesting file sizes because Expo's legacy
metadata request recursively sizes directories. It reads up to 16 file sizes per batch, yields
between batches and checks cancellation. The traversal bounds depth and rejects unsafe path
components, known symbolic links and canonical path mismatches. Expo's JavaScript metadata alone
cannot identify every symbolic link during measurement.

[Bootstrap](../../../src/bootstrap/composition/workflows/index.ts) supplies the active work probes.
Cleanup is serialized. A second concurrent cleanup returns a busy error.

- The Agent host controls suspension, discard and reopening of the rebuildable Pi working copy.
  Backup, a frozen storage gate or pending Agent work prevent this operation. The active Cherry
  database and its sidecars are never cleanup targets.
- Cache cleanup matches root names and types against the allowlist and checks active work again
  for each entry. SSH staging is protected through file handoff. File imports protect picker
  sources and `mcp-<UUID>` files. Conversation imports protect picker copies and staged previews
  through commit or disposal. The current diagnostic run and active downloads are preserved.
- Remote attachment downloads use their own partial files. Their directory, SSH previews and
  remote avatars stay read only because consumers can retain paths outside a download's lifetime.
- A listing failure leaves the affected subtree intact. Other verified siblings can still be
  cleaned. Directories remain in place, including those that appeared empty at enumeration time.
- The [native storage module](../../../modules/backup-storage/README.md) checks the relative path
  and file type before non-recursive removal. Clients without this operation preserve files.
  Neither platform uses Expo's recursive delete for this sweep.

The result adds the sizes of files successfully removed to the positive net reduction of the
Agent working copy after reopening. Files that disappear independently contribute nothing.
`skippedBusyEntries` counts blocked targets, `skippedLeases` identifies the work using them,
`failedEntries` counts failed operations and
`skippedBoundaryViolations` tracks rejected paths or traversal limits. The screen reports
incomplete cleanup even when other files were removed or busy items were skipped.
