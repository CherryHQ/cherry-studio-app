# Conversation import

`Backend.conversationImport` imports local DeepSeek, ChatGPT and Claude exports. The DeepSeek page
also accepts an export download link. Settings owns the picker, input, progress and navigation.
`ConversationImportRuntime` owns staged files, image preparation and database publication.
Only one operation or pending preview can hold the import lease. Composition checks that lease
before backup and cache cleanup, and drains accepted work before closing the database.

## Entry points

- `prepareFiles` borrows file URIs with optional sizes. Android returns provider URIs without
  copying the selection on the UI thread. The runtime streams each provider file once into
  private storage on a native worker. Cancellation waits for the current transfer to settle,
  then stops before parsing or copying the next file. Raw JSON stays in private storage for
  confirmation. Each ZIP extracts into a separate directory with generated filenames. The
  runtime releases its ZIP copy after any image pass. Settings removes any picker-owned copies
  after preparation. The session exposes a read-only summary, a single-use `commit` and an idempotent
  `dispose`. An idle preview keeps its staged files without a write transaction or managed images.
  Losing a confirmed conversation before commit aborts the write. The caller never sends editable
  rows back to the runtime.
- `importFromUrl` accepts only DeepSeek history. The shared URL parser extracts an HTTPS link
  without embedded credentials, rejects DeepSeek chat/share pages, checks SigV2 and SigV4 expiry
  and passes the signed URL unchanged to the native downloader. The downloader uses caller
  validation, a ten-minute timeout and cancellation. HTTP 429 allows up to two retries with
  abortable backoff. A valid `Retry-After` up to 60 seconds is honored in full, longer waits
  yield a rate-limit error. The link is checked again before waiting and retrying. A successful
  download goes straight through preparation and publication without a second confirmation.

## Formats and ownership

The ZIP directory locates candidates. JSON fields decide the source. A ZIP with DeepSeek sessions
still goes through source validation for aggregate histories outside its session directory.
Mixing recognized sources is rejected. Multiple files from one source can be selected together, including archives with
the same internal filenames. Within a batch the first occurrence of a stable conversation ID
is compared byte for byte with later copies, in chunks. Identical copies count as duplicates.
A different payload excludes the conflicting copies. Entries without stable IDs stay separate.
No cross-import identity is kept.

- DeepSeek uses `chat_sessions/<id>.json` with an optional top-level folder and index timestamps.
  An unreadable index is optional. Legacy `conversations.json` may contain `messages` or `mapping`
  with `message.role`. Numeric IDs, tree repair, interrupted answers, source URLs and error
  details remain specific to DeepSeek. A truly empty session can accompany populated v3 sessions.
  The format follows the [DeepSeek importer](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/experimental/deepseek-chat-import/src/format.ts)
  and [history format](https://github.com/deepseek-ai/chat-demo/blob/main/src/services/chat/history/README.md).
- ChatGPT exports use `mapping`, `message.author.role`, `content.parts` and `current_node`. Empty
  roots, hidden instructions and external tool nodes are skipped. Numbered files such as
  `conversations-000.json` are read alongside other history shards.
- Claude uses `chat_messages`, sender and message UUIDs. Explicit parents, including roots,
  determine the tree when present. Otherwise the exported order links consecutive messages.
  Content blocks take precedence over duplicate flat text. `current_leaf_message_uuid` selects
  the branch. Download manifests are never fetched by the importer.

ChatGPT and Claude parent chains are resolved iteratively. A hidden selected node resolves to
its nearest visible ancestor. Unresolvable selections fall back to the last retained message.
Only unbranched same-role continuations can be combined. Cycles and duplicate message identifiers
reject that conversation. External tools are never executed. Missing original files and unsupported
blocks have separate counts. ChatGPT and Claude attachments are represented by their available
names. DeepSeek images use `importManagedFile` when `is_image` and an extracted reference agree.
Legacy DeepSeek archives are revisited for referenced files only after format detection. Image
media type uses a bounded header read with extension fallback. Messages reference only successfully
managed files, using their canonical names and media types.

## Resource limits and recovery

The shared ZIP reader checks entry bounds, expanded sizes and CRC. Each ZIP is limited to 1 GiB
compressed and expanded, with at most 65,535 entries. Aggregate exports extract history files
only. The batch also bounds retained entries, conversation ranges and metadata. The reader checks
available disk space while staging. Independent damaged entries and unreadable shards are counted
separately from rejected conversations.

`jsonRecords` scans UTF-8 in 64 KiB windows, including delimiters and escapes split across reads.
It indexes top-level array elements or a single conversation by byte range. Aggregate files do
not have a whole-file JSON decode. Each record is limited to 8 MiB. DeepSeek v3 retains its
32 MiB single-document limit. Excessive nesting, structural token count or message part count is
rejected before publication. Oversized records count as skipped. Parsing a single bounded record
is synchronous. File scanning, preparation and writes periodically yield and check cancellation.

The writer generates local IDs and remaps parents, turns, replies and the active node. Historical
timestamps are kept when available. Search text follows the transcript index rules. Every successful
import creates a new Agent named after its source using ordinary model inheritance. The importer
never provisions accounts, replays tool calls or fabricates model snapshots or signatures.
It prepares images before a single database transaction, then converts and inserts up to 40
messages at a time. Other writes can wait for the whole transaction. At least one message must
survive. Cancellation before commit or a database failure rolls back the entire batch.
After commit or rollback, the database service asks SQLite to truncate the write-ahead log
before releasing the write queue. If another connection holds the log open, the service retries
once after the next write. Cleanup cannot change the transaction result. The full transaction
still needs disk space while it runs. Success publishes the Agent and session changes.
Unreferenced images and staging are cleaned up on a
best-effort basis. Process death has no resume mechanism. Committed data is independent of the
original exports. Cache cleanup recognizes current and legacy staging directories.

Each import records one summary with its source, outcome and elapsed milliseconds. File imports
include preparation and writing time, excluding the wait for confirmation. Preparing a preview
alone records no success. Skip counts stay in the preview and result. Links, filenames, paths,
titles, conversation content and raw exception text are excluded.
