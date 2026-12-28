import {
  aiFailureReasonSchema as AiFailureReasonSchema,
  aiFailureSnapshotSchema,
  type AiFailureReason,
  type ExecutionFailure,
} from '@cherrystudio/remote-protocol/failure';
import * as z from 'zod';

import {
  diagnosticProviderCode,
  diagnosticRequestParameter,
} from '@/shared/utils/providerDiagnostics';

export { AiFailureReasonSchema };
export type { AiFailureReason, ExecutionFailure };

export const AiRequestStageSchema = z.enum(['submit', 'poll', 'download']);

const ProviderCodeSchema = z.string().refine((value) => diagnosticProviderCode(value) === value);

export const ProviderErrorFactsSchema = z.object({
  code: ProviderCodeSchema.optional(),
  type: ProviderCodeSchema.optional(),
  param: z
    .string()
    .refine((value) => diagnosticRequestParameter(value) === value)
    .optional(),
});

export const AiFailureSnapshotSchema = aiFailureSnapshotSchema.extend({
  context: aiFailureSnapshotSchema.shape.context
    .unwrap()
    .extend({
      providerError: ProviderErrorFactsSchema.optional(),
      requestUrl: z.string().max(512).optional(),
      protocol: z.string().max(128).optional(),
      stage: AiRequestStageSchema.optional(),
      taskId: z.string().max(256).optional(),
    })
    .optional(),
});

export type AiFailureSnapshot = z.infer<typeof AiFailureSnapshotSchema>;

/** Credential-free diagnostic facts shared by request and execution adapters. */
export type AiFailureInput = {
  code: string;
  message: string;
  retryable: boolean;
  origin?: AiFailureSnapshot['source']['layer'];
  name?: string;
  context?: AiFailureSnapshot['context'];
};
/** Expected request failure carried across AI capability boundaries. */
export class AiRequestError extends Error {
  constructor(
    readonly detail: { message: string; retryable: boolean; failure: AiFailureSnapshot },
  ) {
    super(detail.message);
    this.name = 'AiRequestError';
  }
}
