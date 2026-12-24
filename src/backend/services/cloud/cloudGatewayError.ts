import * as z from 'zod';

import type { HttpErrorDecoder } from '@/backend/services/http';
import { diagnosticIdentifier } from '@/shared/utils/diagnosticIdentifier';
import { readProviderErrorDiagnostics } from '@/shared/utils/providerDiagnostics';

export { readCloudGatewayCode } from '@/shared/contracts/cloud';

const controlPlaneFields = {
  code: z.string().optional().catch(undefined),
  request_id: z.string().optional().catch(undefined),
  reason: z.string().optional().catch(undefined),
  purchase_id: z.string().optional().catch(undefined),
  pending_purchase: z
    .object({
      id: z.string().optional().catch(undefined),
      method: z.string().optional().catch(undefined),
    })
    .optional()
    .catch(undefined),
};
const controlPlaneErrorSchema = z.object({
  ...controlPlaneFields,
  error: z.object(controlPlaneFields).optional().catch(undefined),
});

function readBillingErrorDetail(value: string | undefined): string | undefined {
  const identifier = diagnosticIdentifier(value);
  return identifier && /^[\w.-]+$/.test(identifier) ? identifier : undefined;
}

export const decodeCloudControlPlaneError: HttpErrorDecoder = ({ data, headers, status }) => {
  const body = controlPlaneErrorSchema.safeParse(data);
  const fields = body.success ? body.data : undefined;
  const code =
    diagnosticIdentifier(headers['cherry-error-code']?.trim()) ??
    diagnosticIdentifier(fields?.error?.code ?? fields?.code);
  const requestId = diagnosticIdentifier(
    headers['x-request-id'] ??
      headers['request-id'] ??
      fields?.request_id ??
      fields?.error?.request_id,
  );
  const reason = readBillingErrorDetail(fields?.reason ?? fields?.error?.reason);
  const purchaseId = readBillingErrorDetail(fields?.purchase_id ?? fields?.error?.purchase_id);
  const rawPending = fields?.pending_purchase ?? fields?.error?.pending_purchase;
  const pendingId = readBillingErrorDetail(rawPending?.id);
  const pendingMethod = readBillingErrorDetail(rawPending?.method);
  const pendingPurchase =
    pendingId && pendingMethod ? { id: pendingId, method: pendingMethod } : undefined;
  return {
    code,
    requestId,
    message: `Cloud request failed (${status})`,
    ...(reason || purchaseId || pendingPurchase
      ? {
          details: {
            ...(reason && { reason }),
            ...(purchaseId && { purchase_id: purchaseId }),
            ...(pendingPurchase && { pending_purchase: pendingPurchase }),
          },
        }
      : {}),
  };
};

const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 30_000;
export const MAX_RATE_LIMIT_COOLDOWN_MS = 15 * 60_000;

export function cloudRetryDeadline(
  retryAfter: string | null | undefined,
  now: number,
  maxCooldownMs = MAX_RATE_LIMIT_COOLDOWN_MS,
): number {
  const fallback = now + DEFAULT_RATE_LIMIT_COOLDOWN_MS;
  const value = retryAfter?.trim();
  if (!value) return fallback;
  const isSeconds = /^\d+$/.test(value);
  // Date.parse also accepts malformed delta-seconds such as "-1" as calendar dates.
  if (!isSeconds && Number.isFinite(Number(value))) return fallback;
  const deadline = isSeconds ? now + Number(value) * 1000 : Date.parse(value);
  return Number.isFinite(deadline)
    ? Math.min(Math.max(deadline, now), now + maxCooldownMs)
    : fallback;
}

export function readCloudUpstreamErrorBody(body: unknown): string | undefined {
  const { providerCode, providerType, parameter } = readProviderErrorDiagnostics(body);
  if (!providerCode && !providerType && !parameter) return undefined;
  return JSON.stringify({
    error: {
      ...(providerCode ? { code: providerCode } : {}),
      ...(providerType ? { type: providerType } : {}),
      ...(parameter ? { param: parameter } : {}),
    },
  });
}

export class CloudGatewayRequestError extends Error {
  readonly retryable = false;

  constructor(
    readonly statusCode: number,
    readonly code: string,
    readonly gatewayRequestId?: string,
    readonly body?: string,
    readonly isUpstreamRateLimit = false,
  ) {
    super(`Cloud request failed (${statusCode}) ${code}`);
    this.name = 'CloudGatewayRequestError';
  }
}

export function cloudSessionIssue(status: number | undefined, code: string | undefined) {
  if (status !== 401) return undefined;
  return isTerminalCloudAccountCode(code)
    ? ('account_disabled' as const)
    : ('reauth_required' as const);
}

export function isTerminalCloudAccountCode(
  code: string | undefined,
): code is 'ACCOUNT_CLOSED' | 'ACCOUNT_DISABLED' {
  return code === 'ACCOUNT_CLOSED' || code === 'ACCOUNT_DISABLED';
}
