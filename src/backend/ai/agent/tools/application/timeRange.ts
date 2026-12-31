import * as z from 'zod';

import { ApplicationToolError } from './tool';

export const rangeFields = {
  period: z
    .enum([
      'today',
      'yesterday',
      'this_week',
      'last_week',
      'this_month',
      'last_month',
      'this_year',
      'all',
    ])
    .optional(),
  from: z.iso
    .date()
    .optional()
    .describe('Local date, inclusive. Explicit dates only. Omit period.'),
  through: z.iso.date().optional().describe('Local date, inclusive.'),
};

type RangeInput = { period?: z.infer<typeof rangeFields.period>; from?: string; through?: string };

function localDay(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year!, month! - 1, day!);
}

/** Calendar arithmetic preserves local midnight across DST changes. Weeks start on Monday. */
export function timeRange(input: RangeInput, fallback: 'all' | 'this_month', now = new Date()) {
  let start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let end = new Date(now.getTime() + 1);
  if (input.from || input.through) {
    if (input.period)
      throw new ApplicationToolError('invalid_range', 'Choose either a period or explicit dates.');
    start = input.from ? localDay(input.from) : new Date(0);
    if (input.through) {
      end = localDay(input.through);
      end.setDate(end.getDate() + 1);
    }
  } else {
    switch (input.period ?? fallback) {
      case 'all':
        start = new Date(0);
        break;
      case 'yesterday':
        end = new Date(start);
        start.setDate(start.getDate() - 1);
        break;
      case 'this_week':
      case 'last_week':
        start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
        if (input.period === 'last_week') {
          end = new Date(start);
          start.setDate(start.getDate() - 7);
        }
        break;
      case 'this_month':
      case 'last_month':
        start.setDate(1);
        if (input.period === 'last_month') {
          end = new Date(start);
          start.setMonth(start.getMonth() - 1);
        }
        break;
      case 'this_year':
        start.setMonth(0, 1);
        break;
    }
  }
  const from = start.getTime();
  const before = Math.min(end.getTime(), now.getTime() + 1);
  if (from < 0 || from >= before)
    throw new ApplicationToolError('invalid_range', 'Specify a valid historical date range.');
  return {
    from,
    before,
    range: {
      from: start.toISOString(),
      through: new Date(before - 1).toISOString(),
      time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'local',
    },
  };
}
