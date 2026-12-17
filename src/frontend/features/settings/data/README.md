# Data settings

The route groups local storage management, backup, and conversation import.

Local Storage sits at the top of the screen and reads a 6-category breakdown asynchronously from
`Backend.storage.inspect()` (Conversations, Files, Voice Models, Mini Apps, Browser Data, and
Temporary Cache), visualized with CherryUI `StorageBreakdownBar`. Conversations link to Trash,
Files link to the File Library, downloaded offline voice models expose optional per-item deletion
delegating to `VoiceModel` (respecting active `VoiceRuntime` leases), and One-Tap Clear Cache
invokes `Backend.storage.clearTempCache()` to remove only rebuildable unleased temporary cache and
report the exact reclaimed bytes. See
[Local Storage Management](../../../../../docs/references/data/storage-management.md).

Backup exposes local full export and replacement restore through `Backend.backup`, as well as manual cloud backup and phone-migration restore through `data/webdav` and `data/s3`. This page starts local exports, selects local archives, or opens the WebDAV / S3 configuration and backup list pages; the app-wide `BackupDialog` in `appShell/backup` shows capture, packing, upload, download, validation, and restore progress, the finished local export actions, and the restore preview confirmation.
The backend owns validation, cloud storage credentials in SecureStore, operation lifetime and storage transitions. The app bootstrap gate owns the global restart surface after durable staging.

The `data/deepseek` child page shows only the export download link field. Submitting it with the
keyboard's Go action starts the import; progress appears only while work is active. The backend
validates and downloads the archive, creates a new `DeepSeek` Agent and
imports all conversations into it without a destination or model picker. The page owns its transient
input and progress; leaving it cancels pending work. The signed link is never persisted. Existing
data remains in place. See [DeepSeek import](../../../../backend/services/deepseekImport/README.md).
