import type { TFunction } from 'i18next';

import { formatTaskSubtitle, taskRunPresentation, taskStatusBadge } from '../taskRunSummary';

const t = ((key: string, params?: Record<string, string>) =>
  params ? `${key}:${JSON.stringify(params)}` : key) as unknown as TFunction;

const dates = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
});

describe('taskRunSummary', () => {
  it('shows status badges only for non-active task states', () => {
    expect(taskStatusBadge('active', t)).toBeUndefined();
    expect(taskStatusBadge('paused', t)).toEqual({
      label: 'remoteTasks.status.paused',
      tone: 'neutral',
    });
    expect(taskStatusBadge('completed', t)).toEqual({
      label: 'remoteTasks.status.completed',
      tone: 'positive',
    });
    expect(taskStatusBadge('missed', t)).toEqual({
      label: 'remoteTasks.status.missed',
      tone: 'warning',
    });
  });

  it('includes nextRunAt in active task subtitles only when valid', () => {
    expect(
      formatTaskSubtitle(
        { status: 'active', nextRunAt: '2026-12-18T09:30:00.000Z' },
        'Ops',
        'Daily at 09:30',
        dates,
        t,
      ),
    ).toContain('remoteTasks.subtitleWithNextRun:');
    expect(
      formatTaskSubtitle(
        { status: 'paused', nextRunAt: '2026-12-18T09:30:00.000Z' },
        'Ops',
        'Daily at 09:30',
        dates,
        t,
      ),
    ).toContain('remoteTasks.subtitle:');
    expect(
      formatTaskSubtitle(
        { status: 'active', nextRunAt: 'invalid' },
        'Ops',
        'Daily at 09:30',
        dates,
        t,
      ),
    ).toContain('remoteTasks.subtitle:');
  });

  it('formats completed runs without a report, failed runs, unavailable conversations, and cancelling runs', () => {
    expect(
      taskRunPresentation(
        {
          id: 'r1',
          taskId: 't1',
          status: 'completed',
          scheduledAt: '2026-12-17T08:00:00.000Z',
          summary: null,
        },
        dates,
        t,
      ),
    ).toMatchObject({
      title: 'remoteTasks.runFallback.noReport',
      badgeLabel: 'remoteTasks.runStatus.completed',
      badgeTone: 'positive',
    });

    expect(
      taskRunPresentation(
        {
          id: 'r2',
          taskId: 't1',
          status: 'failed',
          scheduledAt: '2026-12-17T08:00:00.000Z',
          summary: 'Checked inbox',
          failureMessage: 'API timeout',
        },
        dates,
        t,
      ),
    ).toMatchObject({
      title: 'Checked inbox',
      description: 'API timeout',
      badgeLabel: 'remoteTasks.runStatus.failed',
      badgeTone: 'warning',
    });

    expect(
      taskRunPresentation(
        {
          id: 'r3',
          taskId: 't1',
          status: 'completed',
          scheduledAt: '2026-12-17T08:00:00.000Z',
          summary: 'Daily digest sent',
          resultUnavailable: true,
        },
        dates,
        t,
      ),
    ).toMatchObject({
      title: 'Daily digest sent',
      description: 'remoteTasks.runFallback.unavailable',
    });

    expect(
      taskRunPresentation(
        {
          id: 'r4',
          taskId: 't1',
          status: 'running',
          cancelRequested: true,
          scheduledAt: '2026-12-17T08:00:00.000Z',
        },
        dates,
        t,
      ),
    ).toMatchObject({
      title: 'remoteTasks.runStatus.cancelling',
      badgeLabel: 'remoteTasks.runStatus.cancelling',
      badgeTone: 'neutral',
    });
  });
});
