# Data settings

The route groups local storage management, backup, and conversation import.

Local Storage shows the space measured by `Backend.storage.inspect()` with CherryUI
`StorageBreakdownBar`. Category rows are single-line read-only rows without navigation. The Mini Apps and Browser Data rows appear when their directories
exist. After confirmation, `Backend.storage.clearTempCache()` reports the space reclaimed, items
in use and failures. The section refreshes after cleanup and when the page regains focus.
See [Local Storage Management](../../../../../docs/references/data/storage-management.md).

Backup exposes local full export and replacement restore through `Backend.backup`, as well as manual cloud backup and phone-migration restore through `data/webdav` and `data/s3`. This page starts local exports, selects local archives, or opens the WebDAV / S3 configuration and backup list pages; the app-wide `BackupDialog` in `appShell/backup` shows capture, packing, upload, download, validation, and restore progress, the finished local export actions, and the restore preview confirmation.
The backend owns validation, cloud storage credentials in SecureStore, operation lifetime and storage transitions. The app bootstrap gate owns the global restart surface after durable staging.

The `data/deepseek`, `data/chatgpt` and `data/claude` routes share the conversation import page.
DeepSeek keeps the signed-link field, explicit clipboard paste, inline validation, export guide,
four download and import steps, cancellation and retry. A valid link starts the import directly.

All three routes can select local ZIP or JSON files together. The page displays detected source,
selected file count, available conversations and messages, and separate warnings before confirmation.
A mismatch requires switching to the detected source or selecting different files. A successful
import opens a new Agent on request. Picking a replacement or leaving the page releases the old
preview. Leaving also aborts pending work. On Android the page passes the original document URI
and optional size to the backend. On iOS it removes the picker's cache copies after preparation.
See [Conversation import](../../../../backend/services/conversationImport/README.md) for format
support, limits and transaction ownership.
