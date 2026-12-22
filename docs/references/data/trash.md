# Trash

The trash retains user-deleted library files, folders, local Agent Sessions, and local Agents for
30 days. It is opened from Settings (`/settings/trash`) or the file library's More menu (`/trash`),
which present Recently deleted as compact rows with category filter chips (All, Conversations,
Agents, Files) beneath one notice with the retention period and total trashed file size. Tapping a
row opens Restore and Permanently delete; the header menu offers Empty trash. Trash image thumbnails
resolve only the matching deletion timestamp; ordinary file reads, attachments, Session reads,
search, and Agent execution treat trashed items as unavailable until restoration. Remote desktop
Sessions remain immediate server-owned deletion outside mobile trash.

## Data And Operations

There is no duplicate trash table. `file_folder.deletedAt`, `library_file.deletedAt`,
`file_entry.deletedAt`, `agent_session.deletedAt`, and `agent.deletedAt` (with `agent.purgedAt IS
NULL`) own recoverable membership. `trashedWith` groups folder descendants, file versions, and
active Sessions trashed together with their Agent. `TrashService` projects root items into one
cursor stream, ordered by deletion time and `kind:id`, with optional category filtering (`all`,
`session`, `agent`, `files`). File thumbnails use the logical file's current version; folders
display a folder icon; Sessions display a conversation icon with their owning Agent's name; Agents
display their avatar and grouped Session count.

- `TrashRuntime` owns file/folder trashing (`FileModule.moveToTrash`, folder `DELETE`, and library
  Agent tools), Agent trashing (`DELETE /agents/:id`), restore, permanent removal, empty, and
  expiry sweeps. Local Session deletion (`DurableAgentHost.deleteSession`) aborts active turns,
  drains settlement and usage, retires Pi working copies, promotes active direct child forks to
  independent roots, and marks `agent_session.deletedAt` (advancing `runtimeRevision`). Trashing an
  Agent quiesces all of its active Sessions through the Agent Host, then atomically marks the Agent
  and its active Sessions with one shared `deletedAt` and `trashedWith = agent.id`.
- Normal file reads, Agent attachment/edit paths, previews, Session lists/reads, transcript reads,
  search, and Agent runtime execution treat trashed records as unavailable. Built-in library trash
  tools (`library_list_trash`, `library_restore_item`) remain scoped to `file` and `folder` only.
- Restoring a file or folder clears the deletion mark, keeping entry ids and content/preview
  revisions. Restoring a Session clears its deletion mark, detaches its fork lineage if the former
  parent is no longer active, and—if its owning Agent is also in trash—restores that Agent while
  detaching the Agent's other grouped Sessions into independent trash items so none are lost.
  Restoring an Agent restores the Agent and all Sessions grouped under `trashedWith = agent.id`,
  preserving internal fork trees within the restored group.
- Emptying the whole trash requires confirmation; one failure does not stop other items from being
  emptied.
- Permanent file removal commits the group's metadata removal atomically, then reuses
  `deleteInternalEntryFiles` to unlink bytes and previews best-effort. Permanent Session removal
  hard-deletes the Session (cascading messages, parts, tool outputs, and FTS entries) without
  trashing independent library files, and garbage-collects a retired tombstone Agent once its last
  Session is removed. Permanent Agent removal hard-deletes only the Sessions grouped with that Agent
  (`trashedWith = agent.id` and matching `deletedAt`); if any independently trashed or historical
  Session still references the Agent, the Agent is retired with `purgedAt` and removed (along with
  its managed avatar) once the last referencing Session is purged. When a local Agent row is
  physically deleted, `agent.local_seeded` is recorded in `app_state` (and `agent.initial_retired`
  when it was the earliest local Agent) so startup does not recreate the initial Agent and cloud
  sign-in does not re-target another user Agent. Pre-upgrade soft-deleted Agents are backfilled with
  `purgedAt` so their surviving historical Sessions remain readable and are excluded from trash
  sweeps.
- Local conversations with an active reply (running, awaiting approval, or awaiting input)—and
  Agents owning them—are blocked from deletion at the UI layer with a reminder to stop or wait for
  the reply to finish first.
- Cancelling imports or discarding temporary edits remains immediate hard cleanup, outside the trash.

## Lifetime And Backup

`TrashRuntime` captures its host's database, serializes restore/delete/empty/sweep operations, and
joins pending work on stop. It sweeps once on startup and on foreground entry. Only items whose
`deletedAt` is strictly older than 30 days qualify for permanent removal. Permanent removal rechecks
the captured deletion time inside the write transaction so restoring an item wins over stale cleanup.
There is no timer, scheduled job, or background-task registration.

The backup mutation gate blocks trash mutations, and backup admission considers pending trash work.
Backups already include the full Cherry database and every referenced library blob and avatar,
including trashed records with their original deletion time. Backup validation enforces coherent
`trashedWith` and `purgedAt` invariants. After a backup restore and restart, the startup sweep
removes expired items. Cache thumbnails are derived and are regenerated as needed.

Trashing a logical file includes every version. Trashing a folder includes its active subtree and
those files' versions as one item; separately trashed subtrees stay independent. Old versions are
never trashed individually. Restore reactivates the group, retaining content revision keys;
when the former parent is unavailable, the restored root moves to the library root with a collision
suffix if needed. Permanent folder deletion clears Session bindings. Trashing or permanently
deleting a Session leaves its workspace folder and library files intact.
