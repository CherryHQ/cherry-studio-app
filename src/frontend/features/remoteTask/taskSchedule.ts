import type { Translate, LocaleFormat } from '@/frontend/i18n';
import type { RemoteTaskTrigger } from '@/shared/contracts/remoteAgent';

/** Common calendar rules are readable; other valid cron rules retain their configured expression. */
export function taskSchedule(
  trigger: RemoteTaskTrigger,
  format: LocaleFormat,
  t: Translate,
): string {
  if (trigger.kind === 'once') {
    if (!Number.isFinite(new Date(trigger.at).getTime())) return t('remoteTasks.schedule.once');
    return format.date(trigger.at, { dateStyle: 'medium', timeStyle: 'short' });
  }
  if (trigger.kind === 'interval') {
    const units = [
      [86_400_000, 'remoteTasks.schedule.unit.day'],
      [3_600_000, 'remoteTasks.schedule.unit.hour'],
      [60_000, 'remoteTasks.schedule.unit.minute'],
    ] as const;
    const [divisor, unit] =
      units.find(([divisor]) => trigger.ms % divisor === 0) ??
      ([1000, 'remoteTasks.schedule.unit.second'] as const);
    const value = format.number(trigger.ms / divisor, {
      maximumFractionDigits: 3,
    });
    const interval = t(unit, { value });
    return t('remoteTasks.schedule.interval', { interval });
  }
  const fields = trigger.expr.trim().split(/\s+/);
  const [minute, hour, day, month, weekday] = fields;
  let schedule = t('remoteTasks.schedule.cron', { expression: trigger.expr });
  if (
    fields.length === 5 &&
    /^\d+$/.test(minute!) &&
    /^\d+$/.test(hour!) &&
    Number(minute) < 60 &&
    Number(hour) < 24 &&
    day === '*' &&
    month === '*'
  ) {
    const time = format.date(Date.UTC(2023, 0, 1, Number(hour), Number(minute)), {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: 'UTC',
    });
    if (weekday === '*') schedule = t('remoteTasks.schedule.daily', { time });
    else if (/^[0-7]$/.test(weekday!)) {
      const day = format.date(Date.UTC(2023, 0, 1 + (Number(weekday) % 7)), {
        weekday: 'long',
        timeZone: 'UTC',
      });
      schedule = t('remoteTasks.schedule.weekly', { day, time });
    }
  }
  return trigger.timezone
    ? t('remoteTasks.schedule.zoned', { schedule, timezone: trigger.timezone })
    : schedule;
}
