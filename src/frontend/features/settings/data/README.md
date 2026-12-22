# Data settings

The route groups local storage management, backup, and conversation import.

Local Storage shows the space measured by `Backend.storage.inspect()` with CherryUI
`StorageBreakdownBar`. Conversations, Files and Voice Models open Trash, the File Library and
Voice settings respectively. The Mini Apps and Browser Data rows appear when their directories
exist. After confirmation, `Backend.storage.clearTempCache()` reports the space reclaimed, items
in use and failures. The section refreshes after cleanup and when the page regains focus.
See [Local Storage Management](../../../../../docs/references/data/storage-management.md).

Backup exposes local full export and replacement restore through `Backend.backup`, as well as manual cloud backup and phone-migration restore through `data/webdav` and `data/s3`. This page starts local exports, selects local archives, or opens the WebDAV / S3 configuration and backup list pages; the app-wide `BackupDialog` in `appShell/backup` shows capture, packing, upload, download, validation, and restore progress, the finished local export actions, and the restore preview confirmation.
The backend owns validation, cloud storage credentials in SecureStore, operation lifetime and storage transitions. The app bootstrap gate owns the global restart surface after durable staging.

The `data/deepseek` child page composes existing CherryUI primitives (`FormPage`, `CardContainer`,
`TextField`, `ProgressBar`, `Badge`, `ActivityDot`, `RecoveryNotice`, `Accordion`) with the
general-purpose `RingChart` to present an export link card with live validation, clear action, and
explicit clipboard paste, a collapsible three-step guide (auto-expanded for chat or share links),
and a sticky bottom action bar. Submitting with the button or keyboard's Go action starts the import
and displays a linear progress bar, a circular `RingChart`, and a four-step status list (with an
inline `RecoveryNotice` on failure). On success, the page links directly to the newly created
`DeepSeek` Agent. The backend validates and downloads the archive, creates a new `DeepSeek` Agent
and imports all conversations into it without a destination or model picker. The page owns its
transient input and progress; leaving it cancels pending work. The signed link is never persisted.
Existing data remains in place. See
[DeepSeek import](../../../../backend/services/deepseekImport/README.md).
