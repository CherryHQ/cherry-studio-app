# Scheduled Task Result Conversations

Remote has a separate **Scheduled tasks** destination for the selected desktop. Each task is a
parent row showing its Agent and schedule. Expanding it lists the task's conversations, and selecting
one opens the existing desktop conversation for follow-up messages. Returning preserves the list's expansion and selection.
Creation, editing, task controls and run-history management remain on desktop.

Desktop [PR #24299](https://github.com/CherryHQ/cherry-studio/pull/24299) provides
`agent.tasks.list` and task-scoped `agent.sessions.list({ taskId })`. Mobile consumes task IDs,
names, Agent IDs and trigger metadata, then pages conversation summaries only for expanded groups.
Daily and weekly cron rules, intervals and one-time triggers have localized labels; other cron
expressions retain their configured expression and timezone. Membership comes from the task-scoped
catalog, including all cursor pages, rather than titles or retained run records.

`RemoteTaskCatalog` owns task metadata projection, task-session reads, membership validation and
association caching. It is composed into the existing Agent scope, whose frontend-facing `tasks`
capability is read-only and retires with its caller. Frontend task queries are separate from the
conversation catalog; the shared source still owns authorization, connection demand, cursor scope
and cancellation. No separate task runtime or connection is created.

The chat route confirms task membership before it mounts the remote chat and its composer.
Follow-ups use the same Session and the desktop's current send permission. A busy Session can
accept another message once the desktop reports it idle. The header keeps the task's Agent fixed.
History, live results, attachments, approvals, command recovery and sharing use the ordinary remote
chat components. Sending a follow-up changes the conversation history and preserves the task schedule.

Task conversations are excluded from ordinary Remote catalogs using the same authoritative task
association. The backend caches this association for 30 seconds within one authorized source; an
unknown Session forces a new lookup, and reconnect clears it. Ordinary pagination skips pages
containing only task conversations. Older desktops without the Task catalog keep ordinary Session
browsing; the separate task page explains that an update is required.

Desktop-created Sessions have no catalog notification. Visible remote task and conversation lists
refresh every 15 seconds while foregrounded, and refresh when reopened or reconnected. Collapsed
groups, unfocused task pages and a closed sidebar stop their respective polling. Local catalogs
retain their event-driven behavior.

Mobile consumes the Task-list contracts and Session task filter directly from the published
`@cherrystudio/remote-protocol@0.10.0` package through `agentMethods`; no local schema supplement is
needed. The frontend-facing task capability remains limited to task lists and conversation reads;
task details, run history and mutations are not exposed.

The desktop owns execution, persistence and visibility. Mobile never substitutes a generated result
or bypasses desktop authorization. Mock-desktop device previews establish mobile presentation;
they do not establish execution by the actual desktop scheduler.
