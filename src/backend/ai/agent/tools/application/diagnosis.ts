import * as z from 'zod';

import type { AgentMessageView } from '@/shared/contracts/agent';
import { DiagnosticFeedbackContextSchema } from '@/shared/contracts/diagnostics';
import { parseUniqueModelId } from '@/shared/data/types/model';
import {
  diagnosticErrorCode,
  diagnosticIdentifier,
  diagnosticModelIdentifier,
} from '@/shared/utils/diagnosticIdentifier';

import { type ApplicationContext, appTool, identifier } from './tool';

const diagnosis = z.strictObject({
  message_id: identifier
    .optional()
    .describe('Exact failed assistant message in this chat. Omit for recent failures.'),
});

function incident(ctx: ApplicationContext, row: AgentMessageView) {
  const error = row.parts.findLast((part) => part.type === 'data-error')?.data;
  const failure = error?.failure;
  const model =
    row.inferenceSnapshot?.status === 'supported'
      ? row.inferenceSnapshot.snapshot.model
      : row.modelId
        ? parseUniqueModelId(row.modelId)
        : failure?.context;
  return DiagnosticFeedbackContextSchema.parse({
    entry: 'error',
    feature: 'chat',
    executionSource: 'local',
    capturedAt: new Date().toISOString(),
    sessionId: diagnosticIdentifier(ctx.sessionId),
    agentId: diagnosticIdentifier(ctx.agentId),
    turnId: diagnosticIdentifier(row.turnId),
    messageId: diagnosticIdentifier(row.id),
    messageCreatedAt: row.createdAt,
    providerId: diagnosticIdentifier(model?.providerId),
    modelId: diagnosticModelIdentifier(model?.modelId),
    error: error && {
      code: diagnosticErrorCode(error.code),
      sourceCode: diagnosticErrorCode(failure?.source.code),
      reason: failure?.reasonCode,
      statusCode: failure?.context?.statusCode,
    },
  });
}

async function recent(ctx: ApplicationContext, id?: string, signal?: AbortSignal) {
  const page = await ctx.services.messages.listByCursor(
    ctx.sessionId,
    {
      aroundMessageId: id,
      aroundMode: id ? 'exact' : undefined,
      limit: id ? 1 : 12,
      settledOnly: true,
      deferToolOutputs: true,
    },
    signal,
  );
  return page.items
    .filter((row) => row.role === 'assistant' && row.status === 'error' && (!id || id === row.id))
    .map((row) => incident(ctx, row));
}

export function createDiagnosticTools(ctx: ApplicationContext) {
  return [
    appTool(
      'diagnose_issue',
      'Check one actual failed local assistant response in this chat. Includes credential-free endpoint reachability. No AI self-check, repair or log upload.',
      diagnosis,
      async ({ message_id }, signal) => {
        const incidents = await recent(ctx, message_id, signal);
        const [context] = incidents;
        if (!context)
          return {
            status: 'requires_user_action',
            reason: 'no_visible_local_failure',
            action: 'Open the relevant error details to diagnose that incident.',
          };
        if (incidents.length > 1)
          return {
            status: 'choose',
            items: incidents.map((item) => ({
              message_id: item.messageId ?? null,
              at: item.messageCreatedAt ?? null,
              model: item.modelId ?? null,
            })),
          };
        signal.throwIfAborted();
        const session = ctx.services.diagnostics.createSession(context);
        const cancel = () => session.cancel();
        signal.addEventListener('abort', cancel, { once: true });
        try {
          const report = await session.check();
          signal.throwIfAborted();
          return {
            status: report.checks.some((item) => item.status === 'error') ? 'partial' : 'ok',
            incident: {
              message_id: context.messageId ?? null,
              occurred_at: context.messageCreatedAt ?? null,
              provider: context.providerId ?? null,
              model: context.modelId ?? null,
              reason: context.error?.reason ?? context.error?.code ?? null,
              original_http_status: context.error?.statusCode ?? null,
            },
            checked_at: report.checkedAt,
            configuration_issue: report.target?.configurationIssue ?? null,
            checks: report.checks.map((check) => ({
              id: check.id,
              status: check.status,
              issue: check.issue ?? null,
              facts: check.facts ?? {},
            })),
            authentication_tested: false,
          };
        } finally {
          signal.removeEventListener('abort', cancel);
          await session.dispose();
        }
      },
      {
        preview: async ({ message_id }) => ({
          session_id: ctx.sessionId,
          message_id: message_id ?? 'recent_failure',
          checks: ['data', 'runtime', 'model', 'credential_free_network_probe'],
          shared_with_model: 'sanitized_check_results',
        }),
      },
    ),
  ];
}
