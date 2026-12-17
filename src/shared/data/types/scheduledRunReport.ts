import * as z from 'zod';

import type { ScheduledRunReportData } from './uiParts';

/** Safe presentation metadata for a Desktop scheduled-task report delivery; report prose stays private. */
export const ScheduledRunReportDataSchema: z.ZodType<ScheduledRunReportData> = z.strictObject({
  taskId: z.string().min(1),
  taskName: z.string().min(1).optional(),
  runId: z.string().min(1),
  firedAt: z.iso.datetime(),
  failed: z.boolean().optional(),
});

/**
 * Returns the scheduled-run report marker when a user message carries only that delivery marker
 * (no user text or attachments), so chat rows, share selection, and export treat it as a marker.
 */
export function getScheduledRunReportOnlyPart<TPart extends { type: string }>(
  role: string,
  parts: readonly TPart[] | undefined,
): Extract<TPart, { type: 'data-scheduled-run-report' }> | undefined {
  if (role !== 'user' || !parts?.length) return undefined;
  let report: Extract<TPart, { type: 'data-scheduled-run-report' }> | undefined;
  for (const part of parts) {
    if (part.type === 'data-scheduled-run-report') {
      report ??= part as Extract<TPart, { type: 'data-scheduled-run-report' }>;
    } else if (part.type !== 'step-start') {
      return undefined;
    }
  }
  return report;
}
