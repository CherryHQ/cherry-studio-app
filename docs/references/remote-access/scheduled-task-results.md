# Scheduled Task Result Conversations

Remote has a separate **Scheduled tasks** destination for the selected desktop. Each task is a
parent row showing its Agent, schedule, status, and next run time when active. Expanding it lists
both linked conversations and recent runs (with status, summary or failure details, and links to
the conversation that received a report), and selecting a conversation or reported run opens the
existing desktop conversation for follow-up messages. Returning preserves the list's expansion and
selection. Creation, editing, task controls and run-process inspection remain on desktop.

Desktop provides `agent.tasks.list`, `agent.tasks.runs.list`, and task-scoped
`agent.sessions.list({ taskId })`. Mobile consumes task IDs, names, Agent IDs, statuses, next-run
timestamps, trigger metadata, run summaries/outcomes, and linked conversation summaries, then pages
conversations and runs only for expanded groups. Daily and weekly cron rules, intervals and one-time
triggers have localized labels; other cron expressions retain their configured expression and
timezone.

`RemoteTaskCatalog` owns task metadata projection, task-run reads, and task-session reads. It is
composed into the existing Agent scope, whose frontend-facing `tasks` capability is read-only and
retires with its caller. Frontend task queries are separate from the conversation catalog; the
shared source still owns authorization, connection demand, cursor scope and cancellation. No
separate task runtime or connection is created.

Bound task conversations, report conversations, and historical per-run conversations remain visible
in ordinary Remote conversation catalogs alongside the Agent's other conversations, matching desktop
background-run behavior. Opening a conversation from the scheduled-task page uses the ordinary
desktop session opener (`openSession`) with the task's Agent fixed in the header. Follow-ups use the
same Session and the desktop's current send permission. History, live results, attachments,
approvals, command recovery and sharing use the ordinary remote chat components.

Desktop report delivery messages (`data-scheduled-run-report`) are projected as safe presentation
markers containing only task/run metadata; internal report prose written for the receiving Agent is
stripped at the remote presentation boundary and never displayed. In chat transcripts they render as
a single-line marker without user-bubble actions, appear in the turn directory by task name, and are
excluded from bulk chat export selection.

Older desktops without the Task catalog keep ordinary Session browsing; the separate task page
explains that an update is required. Older desktops that expose `agent.tasks.list` without
`agent.tasks.runs.list` degrade gracefully by showing linked conversations without failing the
expanded task group.

Desktop-created Sessions and runs have no catalog notification. Visible remote task, run, and
conversation lists refresh every 15 seconds while foregrounded, and refresh when reopened or
reconnected. Collapsed groups, unfocused task pages and a closed sidebar stop their respective
polling. Local catalogs retain their event-driven behavior.

Mobile uses `agentMethods` from the [shared protocol package](./README.md#shared-packages)
for Task lists, run history, and the Session task filter. Task prompt editing and mutations remain
on desktop.

The desktop owns execution, persistence and visibility. Mobile never substitutes a generated result
or bypasses desktop authorization. Mock-desktop device previews establish mobile presentation;
they do not establish execution by the actual desktop scheduler.
