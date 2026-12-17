import type { TFunction } from 'i18next';

import type {
  RemoteTaskRunView,
  RemoteTaskStatus,
  RemoteTaskView,
} from '@/shared/contracts/remoteAgent';

export type TaskBadgeTone = 'neutral' | 'positive' | 'warning';

export type TaskRunPresentation = {
  title: string;
  description?: string;
  badgeLabel: string;
  badgeTone: TaskBadgeTone;
  timestamp?: string;
};

export function formatTaskTimestamp(
  dates: Intl.DateTimeFormat,
  value: string | null | undefined,
): string | undefined {
  if (!value) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? dates.format(new Date(parsed)) : undefined;
}

export function taskStatusBadge(
  status: RemoteTaskStatus,
  t: TFunction,
): { label: string; tone: TaskBadgeTone } | undefined {
  switch (status) {
    case 'active':
      return undefined;
    case 'paused':
      return { label: t('remoteTasks.status.paused'), tone: 'neutral' };
    case 'completed':
      return { label: t('remoteTasks.status.completed'), tone: 'positive' };
    case 'missed':
      return { label: t('remoteTasks.status.missed'), tone: 'warning' };
  }
}

export function formatTaskSubtitle(
  task: Pick<RemoteTaskView, 'status' | 'nextRunAt'>,
  agentName: string,
  schedule: string,
  dates: Intl.DateTimeFormat,
  t: TFunction,
): string {
  const nextRun = task.status === 'active' ? formatTaskTimestamp(dates, task.nextRunAt) : undefined;
  return nextRun
    ? t('remoteTasks.subtitleWithNextRun', { agent: agentName, schedule, nextRun })
    : t('remoteTasks.subtitle', { agent: agentName, schedule });
}

export function taskRunPresentation(
  run: RemoteTaskRunView,
  dates: Intl.DateTimeFormat,
  t: TFunction,
): TaskRunPresentation {
  const badge = taskRunBadge(run, t);
  const summary = run.summary?.trim() || undefined;
  const failure = run.status === 'failed' ? run.failureMessage?.trim() || undefined : undefined;
  const unavailable = run.resultUnavailable ? t('remoteTasks.runFallback.unavailable') : undefined;

  let title: string;
  let description: string | undefined;

  if (summary) {
    title = summary;
    description = failure ?? unavailable;
  } else if (failure) {
    title = failure;
    description = unavailable;
  } else if (run.status === 'completed' && !run.resultSessionId && !run.resultUnavailable) {
    title = t('remoteTasks.runFallback.noReport');
  } else if (unavailable) {
    title = unavailable;
  } else {
    title = badge.label;
  }

  return {
    title,
    ...(description ? { description } : {}),
    badgeLabel: badge.label,
    badgeTone: badge.tone,
    timestamp: formatTaskTimestamp(dates, run.startedAt ?? run.scheduledAt),
  };
}

function taskRunBadge(
  run: Pick<RemoteTaskRunView, 'status' | 'cancelRequested'>,
  t: TFunction,
): { label: string; tone: TaskBadgeTone } {
  switch (run.status) {
    case 'queued':
      return {
        label: t(
          run.cancelRequested ? 'remoteTasks.runStatus.cancelling' : 'remoteTasks.runStatus.queued',
        ),
        tone: 'neutral',
      };
    case 'running':
      return {
        label: t(
          run.cancelRequested
            ? 'remoteTasks.runStatus.cancelling'
            : 'remoteTasks.runStatus.running',
        ),
        tone: 'neutral',
      };
    case 'completed':
      return { label: t('remoteTasks.runStatus.completed'), tone: 'positive' };
    case 'skipped':
      return { label: t('remoteTasks.runStatus.skipped'), tone: 'neutral' };
    case 'failed':
      return { label: t('remoteTasks.runStatus.failed'), tone: 'warning' };
    case 'cancelled':
      return { label: t('remoteTasks.runStatus.cancelled'), tone: 'neutral' };
  }
}
