import { installDiagnosticContextReader } from '@/backend/utils/diagnosticContext';
import { sanitizeTraceAttributes, traceErrorAttributes } from '@/backend/utils/diagnosticTrace';
import { AgentProtocolError } from '@/shared/contracts/agent';
import { TraceSpanRecordSchema, type TraceSpanRecord } from '@/shared/data/types/trace';
import { createAiFailure } from '@/shared/utils/createAiFailure';

import { TraceSession } from '../TraceSession';

function capture(traceId = 'a'.repeat(32)) {
  const records: TraceSpanRecord[] = [];
  let sequence = 0;
  let wallTime = 1000;
  let monotonicTime = 100;
  const session = new TraceSession({
    traceId,
    processId: 'process',
    name: 'ai.turn',
    context: { sessionId: traceId, turnId: 'turn' },
    newSpanId: () => (++sequence).toString(16).padStart(16, '0'),
    write: (record) =>
      records.push(TraceSpanRecordSchema.parse(JSON.parse(JSON.stringify(record)))),
    onEnd: () => {},
    now: () => wallTime,
    monotonicNow: () => monotonicTime,
  });
  return {
    root: session.root,
    records,
    advance() {
      wallTime -= 500;
      monotonicTime += 25;
    },
  };
}

describe('TraceSession', () => {
  afterEach(() => installDiagnosticContextReader(() => ({})));

  it('retains the initiating account on child spans and terminal revisions after account switching', () => {
    let subject = 'user-a';
    installDiagnosticContextReader(() => ({ accountSubjectId: subject, jsVersion: '0.5.1' }));
    const first = capture();
    subject = 'user-b';
    first.root.startSpan('mcp.call_tool')?.end('ok');
    first.root.end('ok');
    const second = capture('b'.repeat(32));
    second.root.end('ok');
    expect(first.records).toHaveLength(4);
    expect(first.records.every((record) => record.environment?.accountSubjectId === 'user-a')).toBe(
      true,
    );
    expect(
      second.records.every((record) => record.environment?.accountSubjectId === 'user-b'),
    ).toBe(true);
  });

  it('serializes correlated start/end revisions and measures elapsed time across clock changes', () => {
    const { root, records, advance } = capture();
    const child = root.startSpan('pi.generate_content');
    advance();
    child?.end('ok', { 'gen_ai.request.estimated_input_tokens': 12 });
    root.end('ok');

    expect(records).toHaveLength(4);
    expect(records[1]).toMatchObject({ parentSpanId: root.spanId, revision: 1, status: 'running' });
    expect(records[2]).toMatchObject({
      parentSpanId: root.spanId,
      revision: 2,
      durationMs: 25,
      startedAt: 1000,
      endedAt: 500,
      attributes: { 'gen_ai.request.estimated_input_tokens': 12 },
    });
    expect(records.every((record) => record.context.sessionId === root.traceId)).toBe(true);
  });

  it('closes only its own children on cancellation and ignores late results', () => {
    const first = capture();
    const second = capture('b'.repeat(32));
    const abandoned = first.root.startSpan('provider');
    const remaining = second.root.startSpan('provider');
    first.root.end('cancelled');
    abandoned?.end('ok');
    abandoned?.setAttributes({ late: true });
    expect(first.root.startSpan('late')).toBeUndefined();
    remaining?.end('ok');
    second.root.end('ok');

    expect(first.records).toHaveLength(4);
    expect(first.records.slice(2).map((record) => record.status)).toEqual([
      'cancelled',
      'cancelled',
    ]);
    expect(second.records.slice(2).map((record) => record.status)).toEqual(['ok', 'ok']);
  });

  it('excludes content-bearing and unlisted attributes while retaining bounded diagnostic facts', () => {
    const { root, records } = capture();
    root.end('error', {
      prompt: 'private prompt',
      authorization: 'Bearer secret',
      unlisted_fact: 'dropped',
      'gen_ai.request.estimated_input_tokens': 9,
      'gen_ai.request.model': 'x'.repeat(500),
      ...traceErrorAttributes(
        Object.assign(new Error('private response'), {
          code: 'rate_limit',
          statusCode: 429,
          body: 'private body',
          cause: 'private cause',
        }),
      ),
    });
    expect(records[1].attributes).toEqual({
      'gen_ai.request.estimated_input_tokens': 9,
      'error.type': 'Error',
      'error.code': 'rate_limit',
      'http.status_code': 429,
    });
    expect(JSON.stringify(records)).not.toMatch(/private|Bearer|stack|unlisted_fact/);
  });

  it('bounds per-trace work and reports spans omitted by the limit', () => {
    const { root, records } = capture();
    for (let index = 0; index < 300; index += 1) root.startSpan('tool')?.end('ok');
    root.end('ok');
    expect(records).toHaveLength(512);
    expect(records.at(-1)?.attributes['trace.dropped_spans']).toBe(45);
  });

  it.each([false, true])(
    'keeps protocol failure facts without its text (wrapped: %s)',
    (wrapped) => {
      const { root, records } = capture();
      const view = {
        code: 'EXECUTION_FAILED' as const,
        ...createAiFailure({
          code: 'runtime_error',
          message: 'Maximum context length exceeded: private response',
          retryable: true,
          origin: 'provider',
          name: 'ProviderError',
          context: { statusCode: 400, responseBody: 'private body' },
        }),
      };
      root.end('error', traceErrorAttributes(wrapped ? new AgentProtocolError(view) : view));
      expect(records.at(-1)?.attributes).toEqual({
        'error.type': wrapped ? 'AgentProtocolError' : 'ProviderError',
        'error.code': 'EXECUTION_FAILED',
        'error.source.code': 'runtime_error',
        'error.product_reason': 'context_length',
        'error.origin': 'provider',
        'error.retryable': true,
        'http.status_code': 400,
      });
      expect(JSON.stringify(records)).not.toMatch(/private|Maximum|body|message/);
    },
  );

  it('counts only retained allowlisted attributes toward the limit and prioritizes failure/correlation facts', () => {
    const omitted = Object.fromEntries(
      Array.from({ length: 32 }, (_, index) => [`prompt${index}`, 'private']),
    );
    expect(sanitizeTraceAttributes({ ...omitted, 'http.status_code': 400 })).toEqual({
      'http.status_code': 400,
    });
    const fullRequestAndFailure = {
      'gen_ai.model.context_window': 128000,
      'gen_ai.model.context_window_source': 'catalog',
      'gen_ai.model.max_input_tokens': 120000,
      'gen_ai.model.max_output_tokens': 8192,
      'gen_ai.model.max_output_tokens_source': 'catalog',
      'gen_ai.request.include': 'reasoning.encrypted_content',
      'gen_ai.request.reasoning.effort': 'high',
      'gen_ai.request.reasoning.summary': 'concise',
      'gen_ai.request.text.verbosity': 'low',
      'gen_ai.request.text.format.type': 'json_schema',
      'gen_ai.request.truncation': 'auto',
      'gen_ai.request.service_tier': 'auto',
      'gen_ai.request.max_tokens': 4096,
      'gen_ai.request.max_tokens_field': 'max_output_tokens',
      'gen_ai.request.output_budget_tokens': 4096,
      'gen_ai.request.output_budget_source': 'catalog',
      'gen_ai.request.output_context_clamped': false,
      'gen_ai.request.estimated_input_tokens': 500,
      'gen_ai.request.estimate_source': 'pi_estimate',
      'gen_ai.request.message_count': 4,
      'gen_ai.request.tool_count': 3,
      'gen_ai.request.message_roles': 'system|user|assistant|user',
      'runtime.name': 'pi-durable',
      'gen_ai.provider.id': 'cherryai',
      'gen_ai.provider.api': 'openai-responses',
      'gen_ai.request.model': 'claude-haiku-4-5@20251001',
      'gen_ai.response.finish_reason': 'error',
      'gen_ai.response.raw_finish_reason': 'failed',
      'gen_ai.request.payload_bytes': 8192,
      'error.type': 'CloudGatewayRequestError',
      'error.code': 'RATE_LIMIT',
      'error.origin': 'provider',
      'error.category': 'quota',
      'error.stage': 'stream',
      'error.retryable': false,
      'http.status_code': 429,
      'cherry.gateway.request_id': '0123456789abcdef0123456789abcdef',
      'cherry.usage.request_id': '12345678-1234-4abc-8def-123456789012',
    };
    const safe = sanitizeTraceAttributes(fullRequestAndFailure);
    expect(safe['trace.attributes_truncated']).toBe(true);
    expect(safe).toMatchObject({
      'cherry.gateway.request_id': '0123456789abcdef0123456789abcdef',
      'cherry.usage.request_id': '12345678-1234-4abc-8def-123456789012',
      'gen_ai.request.payload_bytes': 8192,
      'gen_ai.request.model': 'claude-haiku-4-5@20251001',
      'error.code': 'RATE_LIMIT',
      'http.status_code': 429,
    });
    expect(Object.keys(safe).filter((key) => key !== 'trace.attributes_truncated')).toHaveLength(
      32,
    );
    expect(sanitizeTraceAttributes(safe)).toEqual(safe);
  });

  it('keeps terminal facts when request facts already fill the attribute limit', () => {
    const { root, records } = capture();
    root.setAttributes({
      'gen_ai.model.context_window': 128000,
      'gen_ai.model.context_window_source': 'catalog',
      'gen_ai.model.max_input_tokens': 120000,
      'gen_ai.model.max_output_tokens': 8192,
      'gen_ai.model.max_output_tokens_source': 'catalog',
      'gen_ai.request.include': 'reasoning.encrypted_content',
      'gen_ai.request.reasoning.effort': 'high',
      'gen_ai.request.reasoning.summary': 'concise',
      'gen_ai.request.text.verbosity': 'low',
      'gen_ai.request.text.format.type': 'json_schema',
      'gen_ai.request.truncation': 'auto',
      'gen_ai.request.service_tier': 'auto',
      'gen_ai.request.max_tokens': 4096,
      'gen_ai.request.max_tokens_field': 'max_output_tokens',
      'gen_ai.request.output_budget_tokens': 4096,
      'gen_ai.request.output_budget_source': 'catalog',
      'gen_ai.request.output_context_clamped': false,
      'gen_ai.request.estimated_input_tokens': 500,
      'gen_ai.request.estimate_source': 'pi_estimate',
      'gen_ai.request.message_count': 4,
      'gen_ai.request.tool_count': 3,
      'gen_ai.request.message_roles': 'user',
      'runtime.name': 'pi-durable',
      'gen_ai.provider.id': 'cherryai',
      'gen_ai.provider.api': 'openai-responses',
      'gen_ai.request.model': 'gpt-5',
      'gen_ai.request.payload_bytes': 4096,
      'agent.recovery.session_count': 1,
      'agent.recovery.unfinished_count': 1,
      'agent.recovery.task_count': 1,
      'agent.recovery.blocked_task_count': 0,
      'agent.recovery.sleeping_task_count': 0,
      'agent.recovery.queued_input_count': 0,
    });
    root.end('error', {
      'error.category': 'network',
      'error.retry_scope': 'automatic',
      'cherry.gateway.request_id': '0123456789abcdef0123456789abcdef',
    });
    const attributes = records.at(-1)?.attributes;
    expect(attributes).toMatchObject({
      'error.category': 'network',
      'error.retry_scope': 'automatic',
      'cherry.gateway.request_id': '0123456789abcdef0123456789abcdef',
      'trace.attributes_truncated': true,
    });
  });
});
