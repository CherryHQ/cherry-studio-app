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

  it('keeps status badges alongside distinct run summaries, failures, and fallbacks', () => {
    expect(
      taskRunPresentation(
        {
          id: 'r1',
          status: 'completed',
          scheduledAt: '2026-12-17T08:00:00.000Z',
          summary: null,
        },
        dates,
        t,
      ),
    ).toMatchObject({
      title: 'remoteTasks.runFallback.noReport',
      badge: { label: 'remoteTasks.runStatus.completed', tone: 'positive' },
    });

    expect(
      taskRunPresentation(
        {
          id: 'r2',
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
      badge: { label: 'remoteTasks.runStatus.failed', tone: 'warning' },
    });

    expect(
      taskRunPresentation(
        {
          id: 'r3',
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
  });

  it.each([
    ['queued', false, 'queued'],
    ['queued', true, 'cancelling'],
    ['running', false, 'running'],
    ['running', true, 'cancelling'],
    ['skipped', false, 'skipped'],
    ['cancelled', false, 'cancelled'],
    ['failed', false, 'failed'],
  ] as const)(
    'shows %s (cancel requested: %s) only once without a summary',
    (status, cancelRequested, label) => {
      const scheduledAt = '2026-12-17T08:00:00.000Z';
      const view = taskRunPresentation(
        { id: 'run', status, cancelRequested, scheduledAt },
        dates,
        t,
      );
      expect(view).toEqual({
        title: `remoteTasks.runStatus.${label}`,
        timestamp: dates.format(new Date(scheduledAt)),
      });
    },
  );

  it.each([null, ' remoteTasks.runStatus.completed '])(
    'shows completed only once for a linked run with summary %p',
    (summary) => {
      const view = taskRunPresentation(
        {
          id: 'run',
          status: 'completed',
          scheduledAt: '2026-12-17T08:00:00.000Z',
          resultSessionId: 'report',
          summary,
        },
        dates,
        t,
      );
      expect(view.title).toBe('remoteTasks.runStatus.completed');
      expect(view.badge).toBeUndefined();
    },
  );
});
