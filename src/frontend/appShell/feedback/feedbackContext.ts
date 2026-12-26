import { NAV_ROUTE_MANIFEST, type NavRouteSpec } from '@/frontend/appShell/navigationShell/state';
import { AiFailureReasonSchema } from '@/shared/contracts/aiFailure';
import type {
  DiagnosticFeedbackContext,
  DiagnosticFeedbackFeature,
} from '@/shared/contracts/diagnostics';
import {
  diagnosticErrorCode,
  diagnosticIdentifier,
  diagnosticModelIdentifier,
} from '@/shared/utils/diagnosticIdentifier';
import { readProviderErrorDiagnostics } from '@/shared/utils/providerDiagnostics';

export type FeedbackContextInput = Omit<DiagnosticFeedbackContext, 'entry' | 'capturedAt'>;

export function feedbackTimestamp(value: string | null | undefined): string | undefined {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
}

const NON_TAB_FEATURE_ROUTES: readonly [string, DiagnosticFeedbackFeature][] = [
  ['/settings/provider', 'providers'],
  ['/settings/model', 'providers'],
  ['/settings/device-connections', 'desktop'],
  ['/settings/data', 'backup'],
  ['/files', 'files'],
  ['/share', 'files'],
  ['/mermaid-diagram', 'chat'],
  ['/edit-reply', 'chat'],
];

const MANIFEST_FEATURE_ROUTES: readonly [string, DiagnosticFeedbackFeature][] = (
  Object.values(NAV_ROUTE_MANIFEST) as readonly NavRouteSpec[]
).flatMap((spec) =>
  spec.feedbackFeature
    ? spec.pathPrefixes
        .filter((prefix) => prefix !== '/')
        .map((prefix): [string, DiagnosticFeedbackFeature] => [prefix, spec.feedbackFeature!])
    : [],
);

const FEATURE_ROUTES: readonly [string, DiagnosticFeedbackFeature][] = [
  ...NON_TAB_FEATURE_ROUTES,
  ...MANIFEST_FEATURE_ROUTES,
];

export function feedbackFeatureForRoute(pathname: string): DiagnosticFeedbackFeature {
  if (pathname === '/') return 'chat';
  return (
    FEATURE_ROUTES.find(
      ([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    )?.[1] ?? 'other'
  );
}

/** Project failure facts only, even when the caller holds a complete provider error. */
export function feedbackFailureContext(data: {
  code?: unknown;
  message?: unknown;
  reasonCode?: unknown;
  context?: unknown;
  source?: unknown;
}): Pick<DiagnosticFeedbackContext, 'error' | 'providerId' | 'modelId'> {
  const context = record(data.context);
  const source = record(data.source);
  const reason = AiFailureReasonSchema.safeParse(data.reasonCode);
  const status = context?.statusCode;
  return {
    providerId: diagnosticIdentifier(context?.providerId),
    modelId: diagnosticModelIdentifier(context?.modelId),
    error: {
      code: diagnosticErrorCode(data.code),
      sourceCode: diagnosticErrorCode(source?.code),
      ...readProviderErrorDiagnostics(
        context?.responseBody,
        source?.layer === 'provider' ? data.message : undefined,
        context?.providerError,
      ),
      reason: reason.success ? reason.data : undefined,
      statusCode:
        typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599
          ? status
          : undefined,
    },
  };
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
