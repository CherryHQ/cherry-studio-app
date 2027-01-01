import { AgentSessionPartInvariantError } from '@/backend/data/services/utils/MessagePartBody';
import { BrowserRuntimeError } from '@/backend/services/browser/errors';
import { CloudGatewayRequestError } from '@/backend/services/cloud/cloudGatewayError';
import { ManagedTextError } from '@/backend/services/file/text';
import { HttpError } from '@/backend/services/http';
import { JobExecutionError } from '@/backend/services/jobs/JobExecutionError';
import { KeepAliveInterruptionError } from '@/backend/services/keepAlive/KeepAliveInterruptionError';
import { installDiagnosticContextReader } from '@/backend/utils/diagnosticContext';
import { sanitizeTraceAttributes, traceErrorAttributes } from '@/backend/utils/diagnosticTrace';
import { AgentProtocolError } from '@/shared/contracts/agent';
import { AiRequestError } from '@/shared/contracts/aiFailure';
import { DiagnosticLogsSchema } from '@/shared/contracts/diagnosticSession';
import { FileAttachmentError } from '@/shared/contracts/fileAttachment';
import { ModelPullError } from '@/shared/contracts/models';
import { PluginError } from '@/shared/contracts/plugins';
import { ProviderAccountError } from '@/shared/contracts/providerAccounts';
import { createLogRecord } from '@/shared/core/logger/LoggerService';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import type { TraceSpanRecord } from '@/shared/data/types/trace';
import { createAiFailure } from '@/shared/utils/createAiFailure';
import { summarizeResponsesRequestParameters } from '@/shared/utils/providerDiagnostics';

import { projectDiagnosticLog, projectDiagnosticTrace } from '../diagnosticMetadata';
import { projectDiagnosticLine } from '../sourceCollector';

const trace: TraceSpanRecord = {
  schemaVersion: 1,
  revision: 2,
  capture: 'metadata',
  processId: 'process-1',
  traceId: 'a'.repeat(32),
  spanId: 'b'.repeat(16),
  parentSpanId: null,
  name: 'mcp.call_tool',
  context: {},
  attributes: {},
  status: 'error',
  startedAt: 100,
  endedAt: 200,
  durationMs: 100,
};

test('preserves signed provider codes through trace sanitization and export', () => {
  // Synthetic trace attributes with provider and runtime codes.
  const attributes = {
    'error.provider.code': '-10003',
    'error.provider.type': '-10004',
    'error.code': '-10003',
    'error.source.code': '-10003',
  };
  const sanitized = sanitizeTraceAttributes(attributes);
  expect(sanitized).toEqual({
    'error.provider.code': '-10003',
    'error.provider.type': '-10004',
  });
  expect(projectDiagnosticTrace({ ...trace, attributes: sanitized })?.attributes).toEqual(
    sanitized,
  );
  const privateCode = { 'error.provider.code': '-private' };
  expect(sanitizeTraceAttributes(privateCode)).toEqual({});
  expect(projectDiagnosticTrace({ ...trace, attributes: privateCode })?.attributes).toEqual({});
});

test('admits signed provider codes in projected diagnostic log summaries', () => {
  // Synthetic provider failure as captured by the logger.
  const error = {
    origin: 'provider',
    code: 'provider_error',
    context: { statusCode: 503, responseBody: '{"error":{"err_code":-10003}}' },
  };
  const raw = {
    ...createLogRecord('error', 'HTTP request failed.', 'HttpTransport', {}, []),
    error,
  };
  const projected = projectDiagnosticLog(raw);
  expect(DiagnosticLogsSchema.element.shape.facts.parse(projected?.facts)).toMatchObject({
    'error.provider.code': '-10003',
    'error.code': 'provider_error',
  });
});

test('exports captured context without attributing legacy records to the submitting account', () => {
  installDiagnosticContextReader(() => ({ accountSubjectId: 'submitter', jsVersion: '0.6.0' }));
  try {
    const environment = { profileId: 'profile-a', profileSubjectId: 'user-a', appVersion: '0.5.0' };
    const log = projectDiagnosticLog({
      ...createLogRecord('error', 'HTTP request failed.', 'HttpTransport', {}, []),
      environment: { ...environment, email: 'private@example.com', token: 'secret' },
    });
    expect(projectDiagnosticLog(log!)?.environment).toEqual(environment);
    expect(
      projectDiagnosticTrace({ ...trace, environment: { ...environment, phone: 'private' } })
        ?.environment,
    ).toEqual(environment);
    expect(projectDiagnosticLog({ ...log, environment: undefined })?.environment).toBeUndefined();
    expect(projectDiagnosticTrace(trace)?.environment).toBeUndefined();
  } finally {
    installDiagnosticContextReader(() => ({}));
  }
});

test.each([
  'SAFETY',
  'MALFORMED_FUNCTION_CALL',
  'UNEXPECTED_TOOL_CALL',
  'STOP',
  'CONTINUATION',
  'completed',
  'failed',
  'cancelled',
  'in_progress',
  'queued',
  'incomplete',
  'incomplete.max_output_tokens',
  'incomplete.content_filter',
])('exports known raw finish reason %s alongside the normalized reason', (reason) => {
  expect(
    projectDiagnosticTrace({
      ...trace,
      name: 'pi.generate_content',
      attributes: {
        'gen_ai.response.finish_reason': 'error',
        'gen_ai.response.raw_finish_reason': reason,
      },
    })?.attributes,
  ).toEqual({
    'gen_ai.response.finish_reason': 'error',
    'gen_ai.response.raw_finish_reason': reason,
  });
});

test.each([
  'private_finish_reason',
  'private provider response',
  'incomplete.private_finish_reason',
  'completed.private_finish_reason',
  'incomplete.max_output_tokens private provider response',
  1,
  true,
])('rejects non-enum raw finish reasons at export: %s', (reason) => {
  expect(
    projectDiagnosticTrace({
      ...trace,
      name: 'pi.generate_content',
      attributes: { 'gen_ai.response.raw_finish_reason': reason },
    })?.attributes,
  ).toEqual({});
});

test('retains admission rejection codes through log persistence and export without private text', () => {
  const error = new AgentProtocolError({
    code: 'SESSION_BUSY',
    message: 'private session details',
    retryable: true,
  });
  const raw = createLogRecord('error', 'Agent operation failed', 'DurableAgentHost', {}, [
    { operation: 'ai.admission', error },
  ]);
  const persisted = projectDiagnosticLog(raw);
  expect(persisted?.facts).toEqual({
    operation: 'ai.admission',
    'error.type': 'AgentProtocolError',
    'error.code': 'SESSION_BUSY',
    'error.retryable': true,
  });
  const exported = projectDiagnosticLog(JSON.parse(JSON.stringify(persisted)));
  expect(exported).toEqual(persisted);
  expect(JSON.stringify(exported)).not.toMatch(/private|stack|view/);
});

test('records allowlisted attachment.issue.code on AgentProtocolError traces and logs without filenames or ids', () => {
  const error = new AgentProtocolError({
    code: 'ATTACHMENT_INVALID',
    message: 'Attachment "private-recording.mp3" has unsupported media type.',
    retryable: false,
    attachmentIssue: {
      code: 'unsupported-type',
      fileEntryId: '11111111-1111-4111-8111-111111111111',
      name: 'private-recording.mp3',
      limit: 1024,
    },
  });
  const attrs = traceErrorAttributes(error);
  expect(attrs).toEqual({
    'error.type': 'AgentProtocolError',
    'error.code': 'ATTACHMENT_INVALID',
    'error.retryable': false,
    'attachment.issue.code': 'unsupported-type',
  });
  expect(
    projectDiagnosticTrace({ ...trace, name: 'ai.admission', attributes: attrs })?.attributes,
  ).toEqual(attrs);
  const persisted = projectDiagnosticLog(
    createLogRecord('error', 'Agent operation failed', 'DurableAgentHost', {}, [
      { operation: 'ai.admission', error },
    ]),
  );
  expect(persisted?.facts).toEqual({
    operation: 'ai.admission',
    ...attrs,
  });
  const exported = projectDiagnosticLog(JSON.parse(JSON.stringify(persisted)));
  expect(exported).toEqual(persisted);
  expect(JSON.stringify(exported)).not.toMatch(/private|recording|11111111|1024/);

  expect(sanitizeTraceAttributes({ 'attachment.issue.code': 'unknown-issue-code' })).toEqual({});
  expect(
    projectDiagnosticTrace({
      ...trace,
      name: 'ai.admission',
      attributes: {
        'error.type': 'AgentProtocolError',
        'error.code': 'ATTACHMENT_INVALID',
        'attachment.issue.code': 'unknown-issue-code',
      },
    })?.attributes,
  ).toEqual({
    'error.type': 'AgentProtocolError',
    'error.code': 'ATTACHMENT_INVALID',
  });
});

test('retains useful error facts without free text, credentials, payloads or stack traces', () => {
  const error = Object.assign(
    new PluginError('quota', 'private upstream response', { statusCode: 429 }),
    {
      cause: new Error('private credential'),
      body: 'private response',
    },
  );
  const raw = createLogRecord(
    'error',
    'Uncaught JavaScript exception',
    'Plugin',
    { sessionId: 'session-1' },
    [
      error,
      {
        isFatal: true,
        request: { authorization: 'Bearer private' },
        prompt: 'private chat',
      },
    ],
  );
  const projected = projectDiagnosticLog(raw);
  expect(projected).toMatchObject({
    capture: 'metadata',
    message: 'Uncaught JavaScript exception',
    facts: {
      sessionId: 'session-1',
      isFatal: true,
      'plugin.error.reason': 'quota',
      'http.status_code': 429,
    },
  });
  expect(JSON.stringify(projected)).not.toMatch(/private|stack|cause|body|prompt|Bearer/);
  expect(projectDiagnosticLog({ ...raw, level: 'info' })).toBeUndefined();
  expect(projectDiagnosticLog({ ...raw, message: 'private arbitrary message' })?.message).toBe(
    'Application error',
  );
});

test.each([
  ['info', 'completed'],
  ['info', 'cancelled'],
  ['warn', 'failed'],
] as const)('exports only the %s import summary for %s', (level, outcome) => {
  const facts = { operation: 'claude', outcome, durationMs: 1234 };
  const raw = createLogRecord(level, 'Conversation import', 'ConversationImport', {}, [
    { ...facts, url: 'private-signed-link', filename: 'private.zip', body: 'private chat' },
  ]);
  const persisted = projectDiagnosticLog(raw);
  const exported = projectDiagnosticLog(JSON.parse(JSON.stringify(persisted)));
  expect(exported).toMatchObject({
    module: 'ConversationImport',
    message: 'Conversation import',
    level,
  });
  expect(exported?.facts).toEqual(facts);
  expect(JSON.stringify(exported)).not.toContain('private');
});

test('retains startup timings through file export while rejecting other info logs and private fields', () => {
  const raw = createLogRecord('info', 'Startup stage', 'Startup', {}, [
    {
      operation: 'startup.service',
      outcome: 'completed',
      serviceName: 'DbService',
      phase: 'gate',
      startupStartedAt: 1000,
      jsEntryStartMs: 200,
      elapsedMs: 500,
      durationMs: 125,
      rnStartupStartMs: 0,
      rnRuntimeStartMs: 10,
      rnBundleEntryStartMs: 80,
      path: '/private/database',
      language: 'private-preference',
      error: new Error('private failure'),
    },
  ]);
  const persisted = projectDiagnosticLog({ ...raw, environment: { profileId: 'local' } });
  const exported = projectDiagnosticLine(
    { tooLarge: false, data: new TextEncoder().encode(JSON.stringify(persisted)) },
    'logs',
    { fromMs: 0, toMs: Date.now() + 1000, profileId: 'local' },
  );
  if (!exported || exported === 'malformed') throw new Error('Expected startup metadata');
  const value = JSON.parse(new TextDecoder().decode(exported.data));
  expect(value).toMatchObject({
    level: 'info',
    message: 'Startup stage',
    facts: {
      operation: 'startup.service',
      outcome: 'completed',
      serviceName: 'DbService',
      phase: 'gate',
      startupStartedAt: 1000,
      jsEntryStartMs: 200,
      elapsedMs: 500,
      durationMs: 125,
      rnStartupStartMs: 0,
      rnRuntimeStartMs: 10,
      rnBundleEntryStartMs: 80,
    },
  });
  expect(JSON.stringify(value)).not.toMatch(/private|stack|path|language/);
  expect(projectDiagnosticLog({ ...raw, message: 'arbitrary info' })).toBeUndefined();
  expect(projectDiagnosticLog({ ...raw, module: 'OtherModule' })).toBeUndefined();
});

test('retains Office stage timings through file export without document contents or unrelated info logs', () => {
  const raw = createLogRecord('info', 'Office stage', 'Office', {}, [
    {
      operation: 'office.sandbox_execution',
      toolCallId: 'call-1',
      capabilityId: 'run_office_script',
      outcome: 'ended',
      durationMs: 125,
      path: '/private/report.xlsx',
      arguments: { code: 'private document script' },
      document: 'private document contents',
    },
  ]);
  const persisted = projectDiagnosticLog({ ...raw, environment: { profileId: 'local' } });
  const exported = projectDiagnosticLine(
    { tooLarge: false, data: new TextEncoder().encode(JSON.stringify(persisted)) },
    'logs',
    { fromMs: 0, toMs: Date.now() + 1000, profileId: 'local' },
  );
  if (!exported || exported === 'malformed') throw new Error('Expected Office metadata');
  expect(JSON.parse(new TextDecoder().decode(exported.data))).toMatchObject({
    level: 'info',
    module: 'Office',
    message: 'Office stage',
    facts: {
      operation: 'office.sandbox_execution',
      toolCallId: 'call-1',
      capabilityId: 'run_office_script',
      outcome: 'ended',
      durationMs: 125,
    },
  });
  expect(new TextDecoder().decode(exported.data)).not.toMatch(/private|arguments|document/);
  expect(projectDiagnosticLog({ ...raw, message: 'arbitrary info' })).toBeUndefined();
  expect(projectDiagnosticLog({ ...raw, module: 'OtherModule' })).toBeUndefined();
});

test('preserves the service and dependency responsible for a startup phase promotion', () => {
  const persisted = projectDiagnosticLog(
    createLogRecord('warn', 'Service promoted to startup gate', 'Lifecycle', {}, [
      {
        operation: 'service.phase.promote',
        serviceName: 'BackgroundReplyRuntime',
        requiredBy: 'RemoteAgentRuntime',
        fromPhase: 'postReady',
        toPhase: 'gate',
      },
    ]),
  );
  expect(projectDiagnosticLog(JSON.parse(JSON.stringify(persisted)))).toMatchObject({
    message: 'Service promoted to startup gate',
    facts: {
      operation: 'service.phase.promote',
      serviceName: 'BackgroundReplyRuntime',
      requiredBy: 'RemoteAgentRuntime',
      fromPhase: 'postReady',
      toPhase: 'gate',
    },
  });
});

test('exports only allowlisted trace fields even if stored metadata contains extra sensitive values', () => {
  const record = {
    ...trace,
    context: { sessionId: 'session-1', requestId: 'sk-private' },
    attributes: {
      'plugin.id': 'feishu',
      'plugin.error.reason': 'access',
      'http.status_code': 403,
      'tool.name': 'list_tasks',
      'error.code': 'Bearer-private',
      'error.stage': 'stream',
      'error.category': 'permission',
      'error.retryable': false,
      'tool.result.status': 'partial',
      endpoint: 'https://private.test',
      'tool.arguments': 'private parameters',
      'tool.result': 'private response',
    },
  };
  const projected = projectDiagnosticTrace(record);
  expect(projected).toMatchObject({
    context: { sessionId: 'session-1' },
    attributes: {
      'plugin.id': 'feishu',
      'plugin.error.reason': 'access',
      'http.status_code': 403,
      'tool.name': 'list_tasks',
      'error.stage': 'stream',
      'error.category': 'permission',
      'error.retryable': false,
      'tool.result.status': 'partial',
    },
  });
  expect(JSON.stringify(projected)).not.toMatch(/private|Bearer|endpoint|arguments/);
  expect(projected?.attributes).not.toHaveProperty(['tool.result']);
  expect(projectDiagnosticTrace({ ...record, name: 'agent.event' })).toBeUndefined();
});

test('uses terminal time for completed requests and start time for unfinished requests', () => {
  const record = { ...trace, startedAt: 100, endedAt: 1500, durationMs: 1400 };
  const range = { fromMs: 1000, toMs: 2000, profileId: 'local' };
  const line = (value: unknown) => ({
    tooLarge: false,
    data: new TextEncoder().encode(JSON.stringify(value)),
  });
  expect(projectDiagnosticLine(line(record), 'traces', range)).toMatchObject({ timestamp: 1500 });
  expect(
    projectDiagnosticLine(
      line({ ...record, endedAt: undefined, status: 'running' }),
      'traces',
      range,
    ),
  ).toBeUndefined();
});

test('preserves request budgets and failure facts together through capture and archive projection', () => {
  const attributes = sanitizeTraceAttributes({
    'runtime.name': 'pi-durable',
    'gen_ai.request.model': 'test-model',
    'cherry.gateway.request_id': '0123456789abcdef0123456789abcdef',
    'cherry.usage.request_id': '12345678-1234-4abc-8def-123456789012',
    'error.provider.type': 'invalid_request_error',
    'error.provider.code': 'unsupported_parameter',
    'error.provider.param': 'max_tokens',
    'gen_ai.provider.id': 'test-provider',
    'gen_ai.provider.api': 'openai-completions',
    'gen_ai.model.context_window': 128_000,
    'gen_ai.model.max_input_tokens': 120_000,
    'gen_ai.model.max_output_tokens': 8192,
    'gen_ai.request.output_budget_tokens': 4096,
    'gen_ai.request.estimated_input_tokens': 100,
    'gen_ai.request.estimate_source': 'pi_estimate',
    'gen_ai.request.message_count': 2,
    'gen_ai.request.tool_count': 5,
    'gen_ai.request.max_tokens': 4096,
    'gen_ai.request.max_tokens_field': 'max_tokens',
    'gen_ai.response.finish_reason': 'error',
    'error.type': 'ProviderError',
    'error.code': 'runtime_error',
    'error.origin': 'provider',
    'error.retryable': false,
    'error.retry_scope': 'automatic',
    'error.stage': 'stream',
    'error.category': 'unknown',
    'http.status_code': 400,
  });
  const persisted = { ...trace, name: 'pi.generate_content', attributes };
  const exported = projectDiagnosticTrace(JSON.parse(JSON.stringify(persisted)));
  expect(exported?.attributes).toEqual(persisted.attributes);
  expect(exported?.attributes).toMatchObject({
    'gen_ai.request.estimated_input_tokens': 100,
    'gen_ai.request.max_tokens': 4096,
    'cherry.gateway.request_id': '0123456789abcdef0123456789abcdef',
    'cherry.usage.request_id': '12345678-1234-4abc-8def-123456789012',
    'error.provider.code': 'unsupported_parameter',
    'http.status_code': 400,
    'error.retry_scope': 'automatic',
  });
  expect(exported?.attributes).not.toHaveProperty(['trace.attributes_truncated']);
});

test('exports only numeric budgets and closed product reasons and retry scopes', () => {
  const record = {
    ...trace,
    name: 'ai.turn_state',
    attributes: {
      'error.product_reason': 'context_length',
      'error.source.code': 'provider_error',
      'error.provider.type': 'Bearer private',
      'gen_ai.request.message_roles': 'user|private',
      'error.provider.param': 'private_field',
      'cherry.gateway.request_id': 'client-request-1',
      'cherry.usage.request_id': 'private-value',
      'error.retry_scope': 'user',
      'gen_ai.request.estimated_input_tokens': 'private-value',
      'gen_ai.request.max_tokens': -1,
      'gen_ai.request.estimate_source': 'private-value',
    },
  };
  expect(projectDiagnosticTrace(record)?.attributes).toEqual({
    'error.product_reason': 'context_length',
    'error.source.code': 'provider_error',
    'error.retry_scope': 'user',
  });
  expect(
    projectDiagnosticTrace({
      ...record,
      attributes: {
        'error.product_reason': 'private-value',
        'error.retry_scope': 'private-value',
      },
    })?.attributes,
  ).toEqual({});
});

test('exports byte counts and closed compaction decisions without accepting text', () => {
  const request = { ...trace, name: 'pi.generate_content' };
  const decision = { ...trace, name: 'pi.compaction_decision' };
  const payload = { 'gen_ai.request.payload_bytes': 4_200_000 };
  const plan = {
    'pi.compaction.decision': 'payload_too_large',
    'pi.compaction.keep_recent_bytes': 1_048_576,
  };
  expect(projectDiagnosticTrace({ ...request, attributes: payload })?.attributes).toEqual(payload);
  expect(projectDiagnosticTrace({ ...decision, attributes: plan })?.attributes).toEqual(plan);

  const invalid = {
    'gen_ai.request.payload_bytes': 'private-prompt',
    'pi.compaction.decision': 'private-prompt',
    'pi.compaction.keep_recent_bytes': -1,
  };
  expect(sanitizeTraceAttributes(invalid)).toEqual({});
  expect(projectDiagnosticTrace({ ...decision, attributes: invalid })?.attributes).toEqual({});
});

test('projects safe final Responses request facts through capture and archive export', () => {
  const attributes = sanitizeTraceAttributes({
    'gen_ai.request.message_roles': 'user',
    'gen_ai.request.max_tokens_field': 'max_output_tokens',
    ...summarizeResponsesRequestParameters({
      reasoning: { effort: 'high', summary: 'concise' },
      include: ['reasoning.encrypted_content', 'private-include'],
      max_output_tokens: 1024,
      text: { format: { type: 'json_schema', description: 'private schema description' } },
    }),
  });
  const record = { ...trace, name: 'pi.generate_content', attributes };
  expect(projectDiagnosticTrace(record)?.attributes).toEqual({
    'gen_ai.request.message_roles': 'user',
    'gen_ai.request.reasoning.effort': 'high',
    'gen_ai.request.reasoning.summary': 'concise',
    'gen_ai.request.include': 'reasoning.encrypted_content',
    'gen_ai.request.max_tokens': 1024,
    'gen_ai.request.max_tokens_field': 'max_output_tokens',
    'gen_ai.request.text.format.type': 'json_schema',
  });

  expect(
    projectDiagnosticTrace({
      ...record,
      attributes: {
        'gen_ai.request.include': 'reasoning.encrypted_content|private-value',
        'gen_ai.request.reasoning.summary': 'private-value',
        'gen_ai.request.text.format.type': 'private-value',
      },
    })?.attributes,
  ).toEqual({ 'gen_ai.request.include': 'reasoning.encrypted_content' });
});

test('retains observed compaction lifecycle facts without its error or summary text', () => {
  const raw = createLogRecord('info', 'Pi durable context compaction', 'PiDurableObserver', {}, [
    {
      operation: 'pi.compaction',
      sessionId: 'session-1',
      taskId: 42,
      reasonCode: 'overflow',
      blocking: true,
      outcome: 'failed',
      error: 'private upstream response',
      summary: 'private conversation',
    },
  ]);
  const persisted = projectDiagnosticLog(raw);
  const exported = projectDiagnosticLog(JSON.parse(JSON.stringify(persisted)));
  expect(exported?.facts).toEqual({
    operation: 'pi.compaction',
    sessionId: 'session-1',
    taskId: 42,
    reasonCode: 'overflow',
    blocking: true,
    outcome: 'failed',
  });
  expect(JSON.stringify(exported)).not.toContain('private');
  expect(projectDiagnosticLog({ ...raw, module: 'OtherModule' })).toBeUndefined();
});

test('retains Agent cancellation source through info log projection without private fields', () => {
  const raw = createLogRecord('info', 'Agent cancellation requested', 'DurableAgentHost', {}, [
    {
      operation: 'ai.cancel',
      reasonCode: 'user',
      sessionId: 'session-1',
      turnId: 'turn-1',
      requestId: 'request-1',
      prompt: 'private chat',
    },
  ]);
  const persisted = projectDiagnosticLog(raw);
  const exported = projectDiagnosticLog(JSON.parse(JSON.stringify(persisted)));
  expect(exported).toMatchObject({
    level: 'info',
    module: 'DurableAgentHost',
    message: 'Agent cancellation requested',
    facts: {
      operation: 'ai.cancel',
      reasonCode: 'user',
      sessionId: 'session-1',
      turnId: 'turn-1',
      requestId: 'request-1',
    },
  });
  expect(JSON.stringify(exported)).not.toContain('private');
  expect(projectDiagnosticLog({ ...raw, module: 'OtherModule' })).toBeUndefined();
  expect(projectDiagnosticLog({ ...raw, message: 'arbitrary info' })).toBeUndefined();
});

test.each(['running', 'ok', 'error', 'cancelled'] as const)(
  'exports Pi tool execution records with status %s instead of reporting malformed lines',
  (status) => {
    const record = {
      ...trace,
      name: 'pi.execute_tool',
      status,
      ...(status === 'running' ? { revision: 1, endedAt: undefined, durationMs: undefined } : {}),
      context: { agentId: 'agent-1', sessionId: 'session-1', turnId: 'turn-1' },
      attributes: {
        'tool.name': 'fetch_url',
        'tool.call.id': 'call-1',
        'error.code': 'web_lookup_failed',
        'error.retryable': false,
        'tool.arguments': 'private parameters',
        'tool.result': 'private response',
      },
    };
    const projected = projectDiagnosticLine(
      { tooLarge: false, data: new TextEncoder().encode(JSON.stringify(record)) },
      'traces',
      { fromMs: 0, toMs: 1000, profileId: 'local' },
    );
    expect(projected).toEqual({
      timestamp: status === 'running' ? 100 : 200,
      data: expect.any(Uint8Array),
    });
    if (!projected || projected === 'malformed') throw new Error('Expected exported tool trace');
    const exported = new TextDecoder().decode(projected.data);
    expect(JSON.parse(exported)).toMatchObject({
      name: record.name,
      status,
      context: record.context,
      attributes: {
        'tool.name': 'fetch_url',
        'tool.call.id': 'call-1',
        'error.code': 'web_lookup_failed',
        'error.retryable': false,
      },
    });
    expect(exported).not.toMatch(/private|arguments|result/);
  },
);

test.each([
  'pi.execute_tool',
  'ai.admission',
  'ai.recovery',
  'ai.suspend',
  'ai.prepare',
  'ai.observe',
  'ai.settlement',
  'ai.checkpoint',
  'ai.turn_state',
  'ai.queue',
])('includes %s in archive lines while still dropping private payload fields', (name) => {
  const record = {
    ...trace,
    name,
    context: { sessionId: 'session-1', turnId: 'turn-1', requestId: 'request-1' },
    attributes: {
      'runtime.name': 'pi-durable',
      'tool.name': 'read_file',
      'tool.call.id': 'call-1',
      'agent.turn.status': 'queued',
      'agent.queue.length': 2,
      'agent.recovery.unfinished_count': 1,
      'error.code': 'SQLITE_FULL',
      'tool.arguments': 'private input',
      'error.stack': 'private stack',
    },
  };
  const projected = projectDiagnosticLine(
    { tooLarge: false, data: new TextEncoder().encode(JSON.stringify(record)) },
    'traces',
    { fromMs: 0, toMs: 1000, profileId: 'local' },
  );
  expect(projected).toEqual(expect.objectContaining({ timestamp: 200 }));
  if (!projected || projected === 'malformed') throw new Error('Expected an exported trace');
  const exported = JSON.parse(new TextDecoder().decode(projected.data));
  expect(exported).toMatchObject({
    name,
    context: record.context,
    attributes: {
      'runtime.name': 'pi-durable',
      'tool.call.id': 'call-1',
      'agent.turn.status': 'queued',
      'agent.queue.length': 2,
      'agent.recovery.unfinished_count': 1,
      'error.code': 'SQLITE_FULL',
    },
  });
  expect(JSON.stringify(exported)).not.toMatch(/private|arguments|stack/);
});

// OpenAI Responses ids join call and item ids; Code Mode appends its nested call number.
test.each(['call_abc123|fc_def456', 'call_abc123|fc_def456/c3'])(
  'keeps the %s tool call id',
  (id) => {
    const record = {
      ...trace,
      name: 'pi.execute_tool',
      attributes: { 'tool.name': 'read_file', 'tool.call.id': id },
    };
    const projected = projectDiagnosticLine(
      { tooLarge: false, data: new TextEncoder().encode(JSON.stringify(record)) },
      'traces',
      { fromMs: 0, toMs: 1000, profileId: 'local' },
    );
    if (!projected || projected === 'malformed') throw new Error('Expected an exported trace');
    expect(JSON.parse(new TextDecoder().decode(projected.data)).attributes).toMatchObject({
      'tool.call.id': id,
    });
  },
);

test('preserves durable failure correlation and retry facts through persistent log reprojection', () => {
  const first = projectDiagnosticLog(
    createLogRecord('warn', 'Pi durable generation retry scheduled', 'PiDurableObserver', {}, [
      {
        sessionId: 'session-1',
        turnId: 'turn-1',
        requestId: 'request-1',
        operation: 'pi.retry',
        retryAttempt: 2,
        toolCallId: 'call-1',
        taskKind: 'pi.generation',
        taskId: 42,
        error: Object.assign(new Error('private upstream response'), { code: 'ETIMEDOUT' }),
        input: 'private chat',
      },
    ]),
  );
  const exported = projectDiagnosticLog(JSON.parse(JSON.stringify(first)));
  expect(exported).toMatchObject({
    message: 'Pi durable generation retry scheduled',
    facts: {
      sessionId: 'session-1',
      turnId: 'turn-1',
      requestId: 'request-1',
      operation: 'pi.retry',
      retryAttempt: 2,
      toolCallId: 'call-1',
      taskKind: 'pi.generation',
      taskId: 42,
      'error.code': 'ETIMEDOUT',
    },
  });
  expect(JSON.stringify(exported)).not.toMatch(/private|stack|input/);
});

test('retains classified Pi reports through export without copying failure payloads', () => {
  const record = projectDiagnosticLog(
    createLogRecord('warn', 'Pi durable runtime reported a failure', 'PiDurableAgentRuntime', {}, [
      {
        operation: 'pi.host_error',
        callback: 'models',
        taskKind: 'pi.generation',
        taskId: 42,
        extension: 'cherry.tools',
        error: new Error('private provider response'),
        body: 'private chat',
      },
    ]),
  );
  const exported = projectDiagnosticLog(JSON.parse(JSON.stringify(record)));
  expect(exported).toMatchObject({
    message: 'Pi durable runtime reported a failure',
    facts: {
      operation: 'pi.host_error',
      callback: 'models',
      taskKind: 'pi.generation',
      taskId: 42,
      extension: 'cherry.tools',
    },
  });
  expect(JSON.stringify(exported)).not.toMatch(/private|stack|body/);
});

test('projects repetition counts and times without accepting payload fields or invalid ranges', () => {
  const record = {
    schemaVersion: 1,
    capture: 'metadata',
    timestamp: new Date(2000).toISOString(),
    level: 'error',
    module: 'HttpTransport',
    message: 'HTTP request failed.',
    facts: {},
    repetition: {
      count: 4,
      firstSeenAt: new Date(1000).toISOString(),
      lastSeenAt: new Date(2000).toISOString(),
      body: 'private body',
    },
  };
  const projected = projectDiagnosticLog(record);
  expect(projected?.repetition).toEqual({
    count: 4,
    firstSeenAt: new Date(1000).toISOString(),
    lastSeenAt: new Date(2000).toISOString(),
  });
  expect(JSON.stringify(projected)).not.toContain('private');
  expect(
    projectDiagnosticLog({ ...record, repetition: { ...record.repetition, count: -1 } })
      ?.repetition,
  ).toBeUndefined();
  expect(
    projectDiagnosticLog({
      ...record,
      repetition: { ...record.repetition, firstSeenAt: new Date(3000).toISOString() },
    })?.repetition,
  ).toBeUndefined();
});

test('retains static HTTP caller facts through persistence and export while dropping request data', () => {
  const persisted = projectDiagnosticLog(
    createLogRecord('warn', 'HTTP request failed.', 'HttpTransport', {}, [
      {
        status: 429,
        code: 'ERR_BAD_REQUEST',
        serviceName: 'ProviderRegistryUpdaterService',
        operation: 'registry.manifest',
        method: 'GET',
        url: 'https://example.com?token=secret',
        message: 'private upstream response',
        headers: { authorization: 'Bearer secret' },
      },
    ]),
  );
  expect(persisted?.facts).toEqual({
    status: 429,
    code: 'ERR_BAD_REQUEST',
    'error.code': 'ERR_BAD_REQUEST',
    'http.status_code': 429,
    serviceName: 'ProviderRegistryUpdaterService',
    operation: 'registry.manifest',
  });
  const exported = projectDiagnosticLog(JSON.parse(JSON.stringify(persisted)));
  expect(exported).toEqual(persisted);
  expect(JSON.stringify(exported)).not.toMatch(/secret|private|https|authorization|method/);
});

test('retains Alipay checkout diagnostic facts through persistence and export while dropping checkout links', () => {
  const persisted = projectDiagnosticLog(
    createLogRecord('warn', 'Alipay checkout failed', 'AlipayCheckout', {}, [
      {
        serviceName: 'AlipayCheckout',
        operation: 'alipay.launch',
        phase: 'launch_from_purchase',
        reasonCode: 'status_not_launchable',
        code: 'rejected:INVALID_PARAMETER:parameter_price_id',
        outcome: 'create_rejected',
        status: 200,
        requestId: 'req-alipay-1',
        alipay_launch_link: 'https://openapi.alipay.com/gateway.do?sign=secret123',
        purchase_id: 'secret-purchase-id',
      },
    ]),
  );
  expect(persisted?.facts).toEqual({
    serviceName: 'AlipayCheckout',
    operation: 'alipay.launch',
    phase: 'launch_from_purchase',
    reasonCode: 'status_not_launchable',
    code: 'rejected:INVALID_PARAMETER:parameter_price_id',
    'error.code': 'rejected:INVALID_PARAMETER:parameter_price_id',
    outcome: 'create_rejected',
    status: 200,
    'http.status_code': 200,
    requestId: 'req-alipay-1',
  });
  const exported = projectDiagnosticLog(JSON.parse(JSON.stringify(persisted)));
  expect(exported).toEqual(persisted);
  expect(JSON.stringify(exported)).not.toMatch(
    /openapi|secret123|secret-purchase-id|alipay_launch_link/,
  );
});

test('retains WeChat Pay checkout diagnostic facts through persistence and export while dropping payment secrets', () => {
  const persisted = projectDiagnosticLog(
    createLogRecord('warn', 'WeChat Pay checkout failed', 'WechatCheckout', {}, [
      {
        serviceName: 'WechatCheckout',
        operation: 'wechat.launch',
        phase: 'invoke_sdk',
        reasonCode: 'sdk_failed',
        code: 'WECHAT_LAUNCH_FAILED',
        outcome: 'err_neg_1',
        status: 200,
        requestId: 'req-wechat-1',
        app_pay: { prepayid: 'secret-prepay', sign: 'secret-sign' },
        app_entrust: {
          pre_entrustweb_id: 'secret-entrust-id',
          miniprogram_path: 'pages/index/index?pre_entrustweb_id=secret-entrust-id',
        },
        prepayid: 'secret-prepay',
        pre_entrustweb_id: 'secret-entrust-id',
        miniprogram_path: 'pages/index/index?secret=1',
        sign: 'secret-sign',
        id: 'secret-wechat-purchase',
      },
    ]),
  );
  expect(persisted?.facts).toEqual({
    serviceName: 'WechatCheckout',
    operation: 'wechat.launch',
    phase: 'invoke_sdk',
    reasonCode: 'sdk_failed',
    code: 'WECHAT_LAUNCH_FAILED',
    'error.code': 'WECHAT_LAUNCH_FAILED',
    outcome: 'err_neg_1',
    status: 200,
    'http.status_code': 200,
    requestId: 'req-wechat-1',
  });
  const exported = projectDiagnosticLog(JSON.parse(JSON.stringify(persisted)));
  expect(exported).toEqual(persisted);
  expect(JSON.stringify(exported)).not.toMatch(
    /secret-prepay|secret-entrust-id|secret-sign|secret-wechat-purchase|app_pay|app_entrust|prepayid|pre_entrustweb_id|miniprogram_path|"id"/,
  );
});

test.each([
  ['APK installation package validation failed', 'apk.install', 'incompatiblePackage'],
  ['APK update transfer failed', 'apk.download', 'verification'],
] as const)(
  'preserves %s diagnostic log message and reasonCode through projection',
  (message, operation, reasonCode) => {
    const persisted = projectDiagnosticLog(
      createLogRecord('warn', message, 'AppUpdate', {}, [{ operation, reasonCode }]),
    );
    expect(persisted?.message).toBe(message);
    expect(DiagnosticLogsSchema.element.shape.facts.parse(persisted?.facts)).toEqual({
      operation,
      reasonCode,
    });
  },
);

test('projects value-free error.schema.issue facts through trace and log boundaries', () => {
  const corrupt = {
    name: 'RuntimeCorruptLaneError',
    schemaIssue: 'toolRef.name:too_small|input._:invalid_type',
  };
  const attrs = traceErrorAttributes(corrupt);
  expect(attrs).toMatchObject({
    'error.type': 'RuntimeCorruptLaneError',
    'error.schema.issue': 'toolRef.name:too_small|input._:invalid_type',
  });
  expect(projectDiagnosticTrace({ ...trace, attributes: attrs })?.attributes).toMatchObject({
    'error.type': 'RuntimeCorruptLaneError',
    'error.schema.issue': 'toolRef.name:too_small|input._:invalid_type',
  });
  const log = projectDiagnosticLog(
    createLogRecord('error', 'Agent operation failed', 'DurableAgentHost', {}, [
      { error: corrupt, operation: 'ai.reconcile', reasonCode: 'invalid_reservation' },
    ]),
  );
  expect(log?.facts).toMatchObject({
    'error.type': 'RuntimeCorruptLaneError',
    'error.schema.issue': 'toolRef.name:too_small|input._:invalid_type',
  });

  // Free text, unallowlisted dynamic keys, or non-corrupt-lane errors must never pass error.schema.issue.
  expect(
    traceErrorAttributes({ name: 'RuntimeCorruptLaneError', schemaIssue: 'Bearer secret token' }),
  ).toEqual({ 'error.type': 'RuntimeCorruptLaneError' });
  expect(
    traceErrorAttributes({
      name: 'RuntimeCorruptLaneError',
      schemaIssue: 'customer.AliceProject:invalid_type',
    }),
  ).toEqual({ 'error.type': 'RuntimeCorruptLaneError' });
  expect(
    traceErrorAttributes({
      name: 'SomeError',
      schemaIssue: 'toolRef.name:too_small',
    }),
  ).toEqual({ 'error.type': 'SomeError' });
  expect(
    projectDiagnosticTrace({
      ...trace,
      attributes: {
        'error.type': 'RuntimeCorruptLaneError',
        'error.schema.issue': 'customer.AliceProject:invalid_type',
      },
    })?.attributes,
  ).toEqual({ 'error.type': 'RuntimeCorruptLaneError' });
});

test('records allowlisted ProviderAccountError reason, detail, and statusCode while dropping private values', () => {
  const error = new ProviderAccountError('configuration', {
    detail: 'model_not_in_account',
    statusCode: 403,
  });
  const attrs = traceErrorAttributes(error);
  expect(attrs).toEqual({
    'error.type': 'ProviderAccountError',
    'provider_account.error.reason': 'configuration',
    'provider_account.error.detail': 'model_not_in_account',
    'http.status_code': 403,
  });
  expect(projectDiagnosticTrace({ ...trace, attributes: attrs })?.attributes).toEqual(attrs);
  const log = projectDiagnosticLog(
    createLogRecord('error', 'Agent operation failed', 'DurableAgentHost', {}, [
      { error, operation: 'ai.resolve' },
    ]),
  );
  expect(log?.facts).toMatchObject(attrs);

  expect(
    sanitizeTraceAttributes({
      'provider_account.error.reason': 'Bearer secret',
      'provider_account.error.detail': 'user@example.com',
    }),
  ).toEqual({});
  expect(
    projectDiagnosticTrace({
      ...trace,
      attributes: {
        'error.type': 'ProviderAccountError',
        'provider_account.error.reason': 'unknown-reason',
        'provider_account.error.detail': 'private-detail',
      },
    })?.attributes,
  ).toEqual({ 'error.type': 'ProviderAccountError' });
});

test.each([
  'missing-file',
  'too-large',
  'read-failed',
  'invalid-json',
  'schema-invalid',
  'no-usable-message',
  'rate-limited',
] as const)(
  're-exports legacy persisted DeepSeek import reasonCode %s while rejecting active legacy templates',
  (reasonCode) => {
    const legacyPersisted = {
      schemaVersion: 1,
      capture: 'metadata',
      timestamp: new Date(1000).toISOString(),
      level: 'warn',
      module: 'DeepSeekImport',
      message: 'DeepSeek import failed',
      facts: {
        phase: 'conversation',
        code: 'invalid',
        'error.code': 'invalid',
        reasonCode,
        skippedConversations: 2,
        skippedEntries: 3,
      },
    };
    expect(projectDiagnosticLog(legacyPersisted)).toMatchObject({
      message: 'DeepSeek import failed',
      facts: {
        phase: 'conversation',
        code: 'invalid',
        'error.code': 'invalid',
        reasonCode,
        skippedConversations: 2,
        skippedEntries: 3,
      },
    });
    // Active raw records no longer match retired templates or retired numeric fields.
    const activeRaw = projectDiagnosticLog(
      createLogRecord('warn', 'DeepSeek import failed', 'DeepSeekImport', {}, [
        { phase: 'conversation', code: 'invalid', reasonCode, skippedEntries: 3 },
      ]),
    );
    expect(activeRaw?.message).toBe('Application warning');
    expect(activeRaw?.facts).not.toHaveProperty('skippedEntries');
  },
);

test('retains model limit provenance and output budget diagnostics through sanitization and export', () => {
  const validAttributes = {
    'gen_ai.model.context_window_source': 'configured',
    'gen_ai.model.max_output_tokens_source': 'catalog',
    'gen_ai.request.output_budget_source': 'anthropic-fallback',
    'gen_ai.request.output_context_clamped': true,
  } as const;
  const sanitized = sanitizeTraceAttributes(validAttributes);
  expect(sanitized).toEqual(validAttributes);
  expect(
    projectDiagnosticTrace({
      ...trace,
      name: 'pi.generate_content',
      attributes: sanitized,
    })?.attributes,
  ).toEqual(validAttributes);

  const invalidAttributes = {
    'gen_ai.model.context_window_source': 'private-source',
    'gen_ai.model.max_output_tokens_source': 'custom',
    'gen_ai.request.output_budget_source': 'Bearer secret',
    'gen_ai.request.output_context_clamped': 'yes',
  };
  expect(sanitizeTraceAttributes(invalidAttributes)).toEqual({});
  expect(
    projectDiagnosticTrace({
      ...trace,
      name: 'pi.generate_content',
      attributes: invalidAttributes,
    })?.attributes,
  ).toEqual({});
});

test('retains JobRuntime failure messages and operation metadata without private fields', () => {
  const error = Object.assign(new Error('private SQL text'), { code: 'ERR_INTERNAL_SQLITE_ERROR' });
  const raw = createLogRecord('error', 'pump loop failed', 'JobRuntime', {}, [
    { error, operation: 'job.pump', prompt: 'private prompt' },
  ]);
  const projected = projectDiagnosticLog({ ...raw, environment: { profileId: 'local' } });
  const exported = projectDiagnosticLine(
    { tooLarge: false, data: new TextEncoder().encode(JSON.stringify(projected)) },
    'logs',
    { fromMs: 0, toMs: Date.now() + 1000, profileId: 'local' },
  );
  if (!exported || exported === 'malformed') throw new Error('Expected JobRuntime log metadata');
  const roundTripped = JSON.parse(new TextDecoder().decode(exported.data));
  expect(roundTripped).toMatchObject({
    level: 'error',
    module: 'JobRuntime',
    message: 'pump loop failed',
    facts: {
      operation: 'job.pump',
      'error.type': 'Error',
      'error.code': 'ERR_INTERNAL_SQLITE_ERROR',
    },
  });
  expect(JSON.stringify(roundTripped)).not.toMatch(/private|SQL text/);
  expect(projectDiagnosticLog({ ...raw, level: 'info' })).toBeUndefined();
});

test('retains iOS continued processing and Live Activity lifecycle metadata without private fields', () => {
  const continuedRaw = createLogRecord(
    'info',
    'Continued processing state changed',
    'IosBackgroundExecution',
    {},
    [
      {
        operation: 'background.continued_processing',
        outcome: 'active',
        deepLinkUrl: 'cherrystudio://private-session',
        title: 'private chat title',
      },
    ],
  );
  const continued = projectDiagnosticLog(continuedRaw);
  expect(continued).toMatchObject({
    level: 'info',
    module: 'IosBackgroundExecution',
    message: 'Continued processing state changed',
    facts: {
      operation: 'background.continued_processing',
      outcome: 'active',
    },
  });
  expect(JSON.stringify(continued)).not.toMatch(/private|cherrystudio/);

  const expired = projectDiagnosticLog(
    createLogRecord('info', 'Continued processing expired', 'IosBackgroundExecution', {}, [
      {
        operation: 'background.continued_processing',
        reasonCode: 'continued-processing-expired',
      },
    ]),
  );
  expect(expired).toMatchObject({
    level: 'info',
    module: 'IosBackgroundExecution',
    message: 'Continued processing expired',
    facts: {
      operation: 'background.continued_processing',
      reasonCode: 'continued-processing-expired',
    },
  });

  const liveActivityRaw = createLogRecord(
    'info',
    'Live Activity lifecycle',
    'LiveActivityPresenter',
    {},
    [
      {
        operation: 'background.live_activity.end',
        outcome: 'deferred',
        phase: 'failed',
        deepLinkUrl: 'cherrystudio://private-session',
      },
    ],
  );
  const persisted = projectDiagnosticLog({
    ...liveActivityRaw,
    environment: { profileId: 'local' },
  });
  const exported = projectDiagnosticLine(
    { tooLarge: false, data: new TextEncoder().encode(JSON.stringify(persisted)) },
    'logs',
    { fromMs: 0, toMs: Date.now() + 1000, profileId: 'local' },
  );
  if (!exported || exported === 'malformed') throw new Error('Expected Live Activity metadata');
  const liveActivity = JSON.parse(new TextDecoder().decode(exported.data));
  expect(liveActivity).toMatchObject({
    level: 'info',
    module: 'LiveActivityPresenter',
    message: 'Live Activity lifecycle',
    facts: {
      operation: 'background.live_activity.end',
      outcome: 'deferred',
      phase: 'failed',
    },
  });
  expect(JSON.stringify(liveActivity)).not.toMatch(/private|cherrystudio/);
  expect(projectDiagnosticLog({ ...liveActivityRaw, module: 'UnlistedModule' })).toBeUndefined();

  for (const [level, module, message] of [
    ['warn', 'BackgroundActivity', 'Background activity failed to start'],
    ['warn', 'BackgroundActivity', 'Background activity cleanup failed'],
    ['error', 'IosBackgroundExecution', 'Background execution cleanup failed'],
  ] as const) {
    const projected = projectDiagnosticLog(
      createLogRecord(level, message, module, {}, [new Error('private native error')]),
    );
    expect(projected).toMatchObject({
      level,
      module,
      message,
      facts: { 'error.type': 'Error' },
    });
    expect(JSON.stringify(projected)).not.toMatch(/private native error/);
  }
});

test('unwraps nested cause chains, AggregateError, and domain error adapters without leaking private text', () => {
  const sqliteCause = Object.assign(new Error('private SQL failure'), { code: 'SQLITE_FULL' });
  const internal = DataApiErrorFactory.internal(sqliteCause, 'topic.save');
  expect(traceErrorAttributes(internal)).toEqual({
    'error.type': 'DataApiError',
    'error.code': 'INTERNAL_SERVER_ERROR',
    'error.source.type': 'Error',
    'error.source.code': 'SQLITE_FULL',
    'http.status_code': 500,
  });

  // Cycles terminate safely without throwing or leaking text.
  const cyclic = Object.assign(new Error('private loop'), { code: 'LOOP' }) as Error & {
    cause?: unknown;
  };
  cyclic.cause = cyclic;
  expect(traceErrorAttributes(cyclic)).toEqual({
    'error.type': 'Error',
    'error.code': 'LOOP',
  });

  // AggregateError unwraps its first structured member.
  const aggregate = new AggregateError(
    [new HttpError('private timeout', { kind: 'timeout', status: 504 })],
    'private aggregate',
  );
  expect(traceErrorAttributes(aggregate)).toMatchObject({
    'error.type': 'AggregateError',
    'error.source.type': 'HttpError',
    'error.kind': 'timeout',
    'http.status_code': 504,
  });

  // Domain error adapters: AiRequestError, FileAttachmentError, JobExecutionError,
  // CloudGatewayRequestError, HttpError, KeepAliveInterruptionError, ManagedTextError, PiCompactionError.
  expect(traceErrorAttributes(new ModelPullError({ reasonCode: 'permission' }))).toEqual({
    'error.type': 'ModelPullError',
    'error.product_reason': 'permission',
  });

  const aiFailure = createAiFailure({
    code: 'rate_limit_exceeded',
    message: 'private quota message',
    retryable: true,
    origin: 'provider',
    name: 'ProviderError',
    context: { statusCode: 429, responseBody: '{"error":{"code":"insufficient_quota"}}' },
  }).failure;
  expect(
    traceErrorAttributes(
      new AiRequestError({ message: 'private', retryable: true, failure: aiFailure }),
    ),
  ).toMatchObject({
    'error.type': 'AiRequestError',
    'error.retryable': true,
    'error.source.code': 'rate_limit_exceeded',
    'error.provider.code': 'insufficient_quota',
    'error.product_reason': 'quota',
    'error.origin': 'provider',
    'http.status_code': 429,
  });

  expect(
    traceErrorAttributes(
      new FileAttachmentError({ code: 'file-bytes', name: 'private.pdf', limit: 1024 }),
    ),
  ).toEqual({
    'error.type': 'FileAttachmentError',
    'attachment.issue.code': 'file-bytes',
  });

  expect(
    traceErrorAttributes(
      new JobExecutionError({ code: 'JOB_TIMEOUT', message: 'private job', retryable: true }),
    ),
  ).toEqual({
    'error.type': 'JobExecutionError',
    'error.code': 'JOB_TIMEOUT',
    'error.retryable': true,
  });

  expect(
    traceErrorAttributes(
      new CloudGatewayRequestError(
        429,
        'RATE_LIMIT',
        '0123456789abcdef0123456789abcdef',
        '{"error":{"code":"insufficient_quota","type":"rate_limit_error"}}',
      ),
    ),
  ).toEqual({
    'error.type': 'CloudGatewayRequestError',
    'error.code': 'RATE_LIMIT',
    'error.retryable': false,
    'http.status_code': 429,
    'cherry.gateway.request_id': '0123456789abcdef0123456789abcdef',
    'error.provider.code': 'insufficient_quota',
    'error.provider.type': 'rate_limit_error',
  });

  expect(traceErrorAttributes(new KeepAliveInterruptionError('execution-limit'))).toEqual({
    'error.type': 'KeepAliveInterruptionError',
    'error.code': 'execution-limit',
  });

  expect(traceErrorAttributes(new ManagedTextError('invalid-utf8'))).toEqual({
    'error.type': 'ManagedTextError',
    'error.code': 'invalid-utf8',
  });

  expect(
    traceErrorAttributes({
      name: 'PiCompactionError',
      runtimeError: {
        code: 'compaction_failed',
        message: 'private transcript',
        retryable: false,
        origin: 'provider',
        context: { statusCode: 400 },
      },
    }),
  ).toEqual({
    'error.type': 'PiCompactionError',
    'error.code': 'compaction_failed',
    'error.retryable': false,
    'error.origin': 'provider',
    'http.status_code': 400,
  });
});

test('enforces symmetric field types on re-projection and preserves disambiguated identifiers', () => {
  const raw = createLogRecord('warn', 'Application warning', 'FilePreview', {}, [
    {
      fileEntryId: '00000000-0000-7000-8000-000000000001',
      snapshotSlot: 'a',
      jobStatus: 'running',
      modelId: 'claude-haiku-4-5@20251001',
      slot: 1,
      entryId: 42,
      status: 503,
    },
  ]);
  const persisted = projectDiagnosticLog(raw);
  expect(persisted?.facts).toEqual({
    fileEntryId: '00000000-0000-7000-8000-000000000001',
    snapshotSlot: 'a',
    jobStatus: 'running',
    modelId: 'claude-haiku-4-5@20251001',
    slot: 1,
    entryId: 42,
    status: 503,
    'http.status_code': 503,
  });

  // Corrupted persisted records with mismatched types are dropped on re-projection too.
  const corrupted = {
    ...persisted,
    facts: {
      slot: 'not-a-number',
      entryId: 'not-a-number',
      fileEntryId: 999,
      retryable: 'yes',
      snapshotSlot: 'b',
    },
  };
  expect(projectDiagnosticLog(corrupted)?.facts).toEqual({ snapshotSlot: 'b' });
});

test('drops private hostnames, IPv4 addresses, and long numeric IDs in error and provider codes', () => {
  expect(
    sanitizeTraceAttributes({
      'error.code': '10.12.0.7',
      'error.source.code': 'internal.gateway.example',
      'error.provider.code': '123456789012',
      'error.provider.type': 'proxy.internal',
      'gen_ai.request.model': '10.0.0.8:5000/team/llama@001',
    }),
  ).toEqual({});

  expect(
    sanitizeTraceAttributes({
      'error.code': -32602,
      'error.source.code': 123456789012,
    }),
  ).toEqual({
    'error.code': -32602,
  });

  const log = projectDiagnosticLog(
    createLogRecord('error', 'HTTP request failed.', 'HttpTransport', {}, [
      {
        code: 'internal.gateway.example',
        modelId: '/maas/10.0.0.42/private-model',
        providerId: 'openai',
      },
    ]),
  );
  expect(log?.facts).toEqual({ providerId: 'openai' });
});

test.each(['searchKeywords', 'fetchUrls'] as const)(
  'preserves Web search input failed template and %s capability without leaking private fields',
  (capability) => {
    const raw = createLogRecord('warn', 'Web search input failed', 'WebSearchService', {}, [
      {
        providerId: 'deepseek',
        capability,
        input: 'private user search query',
        kind: 'http',
        message: 'private raw error message',
        code: 'http_error',
        status: 404,
      },
    ]);
    const expectedFacts = {
      providerId: 'deepseek',
      capability,
      code: 'http_error',
      status: 404,
      'error.code': 'http_error',
      'http.status_code': 404,
    };
    const projected = projectDiagnosticLog(raw);
    expect(projected?.message).toBe('Web search input failed');
    expect(projected?.facts).toEqual(expectedFacts);
    expect(projectDiagnosticLog(projected!)?.facts).toEqual(expectedFacts);
  },
);

test('drops unknown web search capability values during projection and re-projection', () => {
  const raw = createLogRecord('warn', 'Web search input failed', 'WebSearchService', {}, [
    {
      providerId: 'deepseek',
      capability: 'private-custom-value',
      code: 'http_error',
      status: 404,
    },
  ]);
  const expectedFacts = {
    providerId: 'deepseek',
    code: 'http_error',
    status: 404,
    'error.code': 'http_error',
    'http.status_code': 404,
  };
  const projected = projectDiagnosticLog(raw);
  expect(projected?.message).toBe('Web search input failed');
  expect(projected?.facts).toEqual(expectedFacts);
  expect(
    projectDiagnosticLog({
      ...projected!,
      facts: { ...projected!.facts, capability: 'private-custom-value' },
    })?.facts,
  ).toEqual(expectedFacts);
});

test.each([
  ['WebSearchService', 'Web search configuration lookup failed', 'Application warning'],
  ['BuiltInToolSource', 'Web search provider lookup failed', 'Application warning'],
  ['OtherModule', 'Web search input failed', 'Web search input failed'],
] as const)(
  'drops valid web search capability on non-target event %s / %s during projection and re-projection',
  (moduleName, message, expectedMessage) => {
    const raw = createLogRecord('warn', message, moduleName, {}, [
      {
        providerId: 'deepseek',
        capability: 'searchKeywords',
        code: 'http_error',
        status: 404,
      },
    ]);
    const expectedFacts = {
      providerId: 'deepseek',
      code: 'http_error',
      status: 404,
      'error.code': 'http_error',
      'http.status_code': 404,
    };
    const projected = projectDiagnosticLog(raw);
    expect(projected?.message).toBe(expectedMessage);
    expect(projected?.facts).toEqual(expectedFacts);
    expect(
      projectDiagnosticLog({
        ...projected!,
        facts: { ...projected!.facts, capability: 'searchKeywords' },
      })?.facts,
    ).toEqual(expectedFacts);
  },
);

test('preserves closed AgentSessionPartInvariantError reasons and save warning template without leaking IDs', () => {
  const error = new AgentSessionPartInvariantError(
    'Oversized output is stored inline for part secret-part-id.',
    'inline_oversized_output',
  );
  const attributes = traceErrorAttributes(error);
  expect(attributes).toMatchObject({
    'error.type': 'AgentSessionPartInvariantError',
    'error.code': 'inline_oversized_output',
  });
  expect(JSON.stringify(attributes)).not.toContain('secret-part-id');

  const log = projectDiagnosticLog(
    createLogRecord(
      'warn',
      'Could not save completed Agent message parts',
      'DurableAgentHost',
      {},
      [error, { sessionId: 'session-1', turnId: 'turn-1', messageId: 'secret-message' }],
    ),
  );
  expect(log?.message).toBe('Could not save completed Agent message parts');
  expect(log?.facts).toMatchObject({
    sessionId: 'session-1',
    turnId: 'turn-1',
    'error.type': 'AgentSessionPartInvariantError',
    'error.code': 'inline_oversized_output',
  });
  expect(JSON.stringify(log)).not.toContain('secret-part-id');
  expect(JSON.stringify(log)).not.toContain('secret-message');

  // Re-projection at archive export must preserve the closed reason and template without raw IDs.
  const exported = log
    ? projectDiagnosticLog(log as unknown as Record<string, unknown>)
    : undefined;
  expect(exported?.message).toBe('Could not save completed Agent message parts');
  expect(exported?.facts).toEqual(log?.facts);
  expect(JSON.stringify(exported)).not.toContain('secret-part-id');
  expect(JSON.stringify(exported)).not.toContain('secret-message');
});

test('preserves Browser open failed diagnostic log metadata without raw URLs or messages', () => {
  const error = new BrowserRuntimeError(
    'browser_isolation_unavailable',
    'Isolated browsing unavailable for https://secret.example',
    {
      retryable: false,
      sourceCode: 'missing_multi_profile',
      cause: new Error('raw native cause https://secret.example/private'),
    },
  );
  const log = projectDiagnosticLog(
    createLogRecord('warn', 'Browser open failed', 'BrowserRuntime', {}, [
      { operation: 'browser.open', error },
    ]),
  );
  expect(log?.message).toBe('Browser open failed');
  expect(log?.facts).toMatchObject({
    operation: 'browser.open',
    'error.code': 'browser_isolation_unavailable',
    'error.source.code': 'missing_multi_profile',
    'error.retryable': false,
  });
  expect(JSON.stringify(log)).not.toContain('secret.example');
  expect(JSON.stringify(log)).not.toContain('raw native cause');
});
