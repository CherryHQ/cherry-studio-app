# Remote scheduled tasks

This page owns the desktop scheduled-task catalog. The Remote sidebar opens it for the current
desktop connection. Task rows display status, schedule, and next run time, and expand into paginated
linked conversations and recent runs; selecting a conversation or reported run navigates to the
existing desktop conversation for follow-ups. Returning preserves expansion and selection.

## Public interface

- `RemoteTaskListScreen` is exported from `index.tsx` for the scheduled-tasks route.

## Ownership

- `RemoteTaskBoundary` retains the desktop conversation source and handles an unavailable pairing.
- Task hooks consume the source's separate `tasks` query interface and own query refresh;
  collapsed or unfocused groups do not poll. The shared source still owns connection demand.
- `taskSchedule` formats supported trigger metadata. Common daily and weekly cron rules get a
  localized label; other expressions remain visible without guessing their meaning.
- `taskRunSummary` formats task status badges, next-run subtitles, and run summary/fallback rows.
- Backend `RemoteTaskCatalog` owns task metadata, task-run reads, and task-session reads; task
  conversations remain visible in ordinary remote conversation catalogs. Task writes and desktop
  execution stay outside this page.
