import { z } from 'zod';

// Match /api/events' character limits before persisting an unsendable entry.
function eventText(maxLength: number) {
  return z
    .string()
    .refine(
      (value) =>
        value.trim() !== '' && !value.includes('\0') && Array.from(value).length <= maxLength,
    );
}

export const PendingUsageSchema = z.object({
  occurredAt: z.int().positive(),
  data: z.object({
    provider: eventText(50),
    model: eventText(100),
    input_tokens: z.int32().nonnegative(),
    output_tokens: z.int32().nonnegative(),
    source: z.enum(['agent', 'chat']).default('chat'),
  }),
});

export const AnalyticsDeliveryStateSchema = z.object({
  clientId: z.string(),
  policyVersion: z.string(),
  // Null until the first read of the committed consent and identity timestamps.
  revision: z.string().nullable(),
  storageId: z.string(),
  since: z.int().nonnegative(),
  activation: z.union([z.enum(['unverified', 'eligible', 'closed']), z.int().positive()]),
  lastUsageId: z.string().nullable(),
  // Only needed when local calls commit before the restored ledger can be read.
  restore: z
    .object({
      storageId: z.string(),
      since: z.int().nonnegative(),
      firstRequestId: z.string(),
    })
    .optional(),
  pending: z.array(z.unknown()).transform((rows) =>
    rows.flatMap((row) => {
      const parsed = PendingUsageSchema.safeParse(row);
      return parsed.success ? [parsed.data] : [];
    }),
  ),
});

export type AnalyticsDeliveryState = z.output<typeof AnalyticsDeliveryStateSchema>;
