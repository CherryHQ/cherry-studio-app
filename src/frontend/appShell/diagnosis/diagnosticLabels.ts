import type { TextKey } from '@/frontend/i18n';
import type { DiagnosticCheck, DiagnosticIssue } from '@/shared/contracts/diagnosticSession';
import type { ProviderConfigurationIssue } from '@/shared/contracts/providers';

export const issueKeys: Record<DiagnosticIssue, TextKey> = {
  data: 'diagnosis.issue.data',
  runtime: 'diagnosis.issue.runtime',
  not_initialized: 'diagnosis.issue.not_initialized',
  missing_model: 'diagnosis.issue.missing_model',
  configuration: 'diagnosis.issue.configuration',
  network: 'diagnosis.issue.network',
  timeout: 'diagnosis.issue.timeout',
  unavailable: 'diagnosis.issue.unavailable',
  remote: 'diagnosis.issue.remote',
};
export const checkKeys: Record<DiagnosticCheck['id'], TextKey> = {
  data: 'diagnosis.check.data',
  runtime: 'diagnosis.check.runtime',
  model: 'diagnosis.check.model',
  endpoint: 'diagnosis.check.endpoint',
};

export const configurationIssueKeys = {
  'missing-oauth': 'settings.provider.setup.issues.missing-oauth',
  'missing-api-key': 'diagnosis.missingApiKey',
  'disabled-api-keys': 'settings.provider.setup.issues.disabled-api-keys',
  'invalid-service-account': 'settings.provider.setup.issues.invalid-service-account',
  'invalid-endpoint': 'settings.provider.setup.issues.invalid-endpoint',
  'unsupported-auth': 'settings.provider.setup.issues.unsupported-auth',
  'disabled-provider': 'settings.provider.status.disabled',
} as const satisfies Record<ProviderConfigurationIssue | 'disabled-provider', string>;
export const statusKeys: Record<DiagnosticCheck['status'], TextKey> = {
  pass: 'diagnosis.status.pass',
  warn: 'diagnosis.status.warn',
  fail: 'diagnosis.status.fail',
  skipped: 'diagnosis.status.skipped',
  error: 'diagnosis.status.error',
  pending: 'diagnosis.status.pending',
};
export const factKeys: Record<string, TextKey> = {
  httpStatus: 'diagnosis.fact.httpStatus',
  latencyMs: 'diagnosis.fact.latencyMs',
  enabledCount: 'diagnosis.fact.enabledCount',
  connectedCount: 'diagnosis.fact.connectedCount',
  missingCount: 'diagnosis.fact.missingCount',
  freeBytes: 'diagnosis.fact.freeBytes',
};
