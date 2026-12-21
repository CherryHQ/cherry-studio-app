import * as z from 'zod';

import type { HttpErrorDecoder } from '@/backend/services/http';
import { diagnosticIdentifier } from '@/shared/utils/diagnosticIdentifier';
import { readProviderErrorDiagnostics } from '@/shared/utils/providerDiagnostics';

const gatewayCodeSchema = z.enum([
  'ACCOUNT_CLOSED',
  'ACCOUNT_DISABLED',
  'ENTITLEMENT_INACTIVE',
  'CONCURRENCY_LIMITED',
  'QUOTA_EXHAUSTED',
  'UPSTREAM_UNAVAILABLE',
  'CLOUD_SERVICE_UNAVAILABLE',
  'AUTH_REQUIRED',
  'SESSION_EXPIRED',
  'REAUTH_REQUIRED',
  'REQUEST_REPLAYED',
  'AMD_ACTIVATION_REQUIRED',
  'AMD_CREDENTIAL_INVALID',
  'AMD_ACCESS_DENIED',
  'MODEL_UNAVAILABLE',
  'RATE_LIMITED',
]);
const gatewayErrorSchema = z.object({
  code: gatewayCodeSchema.optional().catch(undefined),
  error: z.object({ code: gatewayCodeSchema.optional() }).optional().catch(undefined),
});

export function readCloudGatewayCode(body: unknown) {
  const data = gatewayErrorSchema.safeParse(body);
  if (!data.success) return undefined;
  return data.data.error?.code ?? data.data.code;
}

const controlPlaneFields = {
  code: z.string().optional().catch(undefined),
  request_id: z.string().optional().catch(undefined),
  reason: z.string().optional().catch(undefined),
  purchase_id: z.string().optional().catch(undefined),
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
  return {
    code,
    requestId,
    message: `Cloud request failed (${status})`,
    ...(reason || purchaseId
      ? { details: { ...(reason && { reason }), ...(purchaseId && { purchase_id: purchaseId }) } }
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
