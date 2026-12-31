import type { Translate } from '@/frontend/i18n';
import { formatForLocale } from '@/frontend/i18n/format';

import {
  applicationError,
  applicationResultRows,
  applicationToolSummary,
  processApplicationSummary,
} from '../applicationToolSummary';
import type { ToolMessagePart } from '../toolPartState';

const t = ((key: string, values?: { value?: string; name?: string; count?: number }) =>
  values?.count !== undefined
    ? key + ' ' + values.count
    : values?.value
      ? key + ' ' + values.value
      : (values?.name ?? key)) as Translate;
const format = formatForLocale('en-US');
function receipt(name: string, output: object) {
  return {
    type: 'dynamic-tool',
    toolName: name,
    toolRef: { source: 'builtin', capabilityId: name },
    toolCallId: 'call',
    state: 'output-available',
    input: {},
    output: { status: 'ok', ...output },
  } as ToolMessagePart;
}

test('connection summaries separate model availability from a verified tool catalog and omit credentials', () => {
  const summary = (output: object) =>
    applicationToolSummary(receipt('service_connect', { ...output, token: 'private' }), t, format);
  expect(summary({ kind: 'provider', status: 'configured', models_available: true })).toBe(
    'settings.provider.status.enabled',
  );
  expect(summary({ kind: 'mcp', status: 'connected' })).toBe('plugins.connected');
  expect(summary({ kind: 'provider', status: 'not_connected' })).toBeUndefined();
  expect(summary({ kind: 'plugin', ids: ['calendar'] })).toBeUndefined();
});

test('local usage receipts keep currencies separate and never invent prices', () => {
  const result = receipt('usage_summary', {
    metric: 'cost',
    requests: 3,
    unpriced_requests: 1,
    costs: [
      { currency: 'CNY', total: 12.4 },
      { currency: 'USD', total: 3.1 },
    ],
  });
  expect(applicationToolSummary(result, t, format)).toBe(
    '12.4 CNY · 3.1 USD · aiUsage.unpricedCalls 1',
  );
  expect(
    applicationToolSummary(
      receipt('usage_summary', { metric: 'cost', requests: 1, unpriced_requests: 1, costs: [] }),
      t,
      format,
    ),
  ).toBe('aiUsage.unpricedCalls 1');
  expect(applicationToolSummary({ ...result, toolRef: undefined }, t, format)).toBeUndefined();
});

test('local receipts summarize confirmed changes and omit private content', () => {
  expect(
    applicationToolSummary(receipt('settings_update', { changed: ['theme'] }), t, format),
  ).toContain('settings.items.theme');
  expect(
    applicationToolSummary(
      receipt('settings_update', { status: 'conflict', changed: ['theme'] }),
      t,
      format,
    ),
  ).toBeUndefined();
  expect(
    applicationToolSummary(
      receipt('workspace_set', { scope: 'session', changed: true, to: { name: 'Reports' } }),
      t,
      format,
    ),
  ).toBe('Reports');
  for (const name of ['history_read', 'history_search', 'diagnose_issue']) {
    expect(applicationToolSummary(receipt(name, { text: 'private' }), t, format)).toBeUndefined();
  }
});

test('uses only completed built-in results after exact lookup and leaves mixed or failed work visible', () => {
  const lookup = {
    ...receipt('tool_search', {}),
    toolRef: { source: 'meta', name: 'tool_search' },
  } as ToolMessagePart;
  const part = receipt('settings_get', {
    values: { theme: 'system', keep_screen_on: false, language: null },
    effective: { language: 'en-US' },
  });
  expect(processApplicationSummary([lookup, part], t, format)).toEqual({
    title: 'chat.builtinTool.app.settings.get',
    summary: 'settings.items.theme settings.options.theme.system +2',
  });
  for (const other of [
    receipt('write_file', {}),
    { ...lookup, state: 'output-error', errorText: 'failed' },
    { ...part, toolRef: undefined },
    { ...part, state: 'input-available' },
  ]) {
    expect(processApplicationSummary([other as ToolMessagePart, part], t, format)).toBeUndefined();
  }
  expect(
    applicationToolSummary({ ...part, deferredToolResult: {} as never }, t, format),
  ).toBeUndefined();
});

test('keeps session and agent folders separate, including unavailable and explicitly unbound folders', () => {
  const data = {
    status: 'ok',
    current_turn: { name: 'Reports' },
    session: { folder: null },
    agent: { default_folder: { available: false, id: 'private' } },
  };
  expect(applicationResultRows('workspace_get', data, t, format)).toEqual([
    { label: 'chat.application.turn', value: 'Reports' },
    { label: 'navigation.sessions', value: 'workspace.none' },
    { label: 'agent.form.defaultWorkspaceFolder', value: 'workspace.unavailable' },
  ]);
  expect(
    applicationToolSummary(receipt('workspace_set', { changed: false, to: null }), t, format),
  ).toBe('chat.application.unchanged');
  expect(
    applicationToolSummary(
      receipt('settings_update', { changed: [], unchanged: ['theme'] }),
      t,
      format,
    ),
  ).toBe('chat.application.unchanged');
});

test('summarizes returned records without leaking message text or calling configured services connected', () => {
  const privateData = { items: [{ text: 'secret', excerpt: 'secret', title: 'secret' }] };
  for (const name of [
    'session_list',
    'history_read',
    'history_search',
    'provider_list',
    'agent_list',
  ]) {
    expect(applicationToolSummary(receipt(name, privateData), t, format)).toBe(
      'chat.webSearch.resultCount 1',
    );
  }
  expect(
    applicationToolSummary(
      receipt('model_list', { status: 'choose', selectable_count: 2, items: [] }),
      t,
      format,
    ),
  ).toBe('chat.application.selectable 2');
  expect(
    applicationToolSummary(
      receipt('mcp_create_server', {
        status: 'created',
        server: { name: 'Calendar', headers: { secret: 'secret' } },
        connectionVerified: false,
      }),
      t,
      format,
    ),
  ).toBe('backup.cloud.saved · Calendar');
  expect(
    applicationToolSummary(receipt('session_trash', { state: 'active' }), t, format),
  ).toBeUndefined();
  expect(applicationToolSummary(receipt('session_restore', { state: 'active' }), t, format)).toBe(
    'trash.restored',
  );
  expect(
    applicationToolSummary(receipt('session_set_model', { model_override: null }), t, format),
  ).toBe('remoteAgent.followAgentModel');
});

test('keeps diagnostic evidence private and distinguishes failure, partial and skipped checks', () => {
  const checks = [{ id: 'endpoint', status: 'fail', facts: { private: 'never' } }];
  expect(applicationResultRows('diagnose_issue', { checks }, t, format)).toEqual([
    { label: 'diagnosis.check.endpoint', value: 'diagnosis.status.fail' },
  ]);
  for (const [status, expected] of [
    ['pass', 'diagnosis.localPassed'],
    ['fail', 'diagnosis.needsAttention'],
    ['skipped', 'diagnosis.partialChecks'],
  ]) {
    expect(
      applicationToolSummary(
        receipt('diagnose_issue', { checks: [{ id: 'data', status }] }),
        t,
        format,
      ),
    ).toBe(expected);
  }
  expect(
    applicationToolSummary(
      receipt('diagnose_issue', {
        status: 'requires_user_action',
        reason: 'no_visible_local_failure',
      }),
      t,
      format,
    ),
  ).toBe('chat.application.noFailure');
  expect(
    applicationToolSummary(receipt('diagnose_issue', { status: 'partial', checks }), t, format),
  ).toBe('diagnosis.partialChecks');
});

test('conflicts and uncertain writes have safe guidance and retain original behavior for external tools', () => {
  const part = {
    ...receipt('workspace_set', {}),
    state: 'output-error',
    errorText: 'secret',
    errorCode: 'conflict',
  } as ToolMessagePart;
  expect(applicationError(part, t)).toBe('chat.application.conflict');
  expect(applicationError({ ...part, errorCode: 'operation_unconfirmed' }, t)).toBe(
    'chat.application.unconfirmed',
  );
  expect(applicationError({ ...part, toolRef: undefined }, t)).toBeUndefined();
});

test('usage keeps unknown tokens and malformed prices out of both views', () => {
  const data = {
    status: 'ok',
    metric: 'tokens',
    tokens: null,
    requests: 12,
    unpriced_requests: 2,
    costs: [
      { currency: 'secret', total: 5 },
      { currency: 'USD', total: NaN },
    ],
  };
  expect(applicationToolSummary(receipt('usage_summary', data), t, format)).toBe(
    'aiUsage.unpricedCalls 2',
  );
  expect(applicationResultRows('usage_summary', data, t, format)).toEqual([
    { label: 'chat.messageUsage.requests', value: '12' },
    { label: '', value: 'aiUsage.unpricedCalls 2' },
  ]);
});

test('distinguishes a blocked operation from a successful change and does not infer its cause', () => {
  const denied = {
    ...receipt('settings_update', { changed: ['theme'] }),
    state: 'output-denied',
    approval: { id: 'd', approved: false },
  } as ToolMessagePart;
  expect(processApplicationSummary([denied], t, format)?.summary).toBe('chat.application.notRun');
  expect(processApplicationSummary([{ ...denied, toolRef: undefined }], t, format)).toBeUndefined();
  const conflict = {
    ...denied,
    state: 'output-error',
    errorCode: 'conflict',
    errorText: 'internal',
  } as ToolMessagePart;
  expect(processApplicationSummary([conflict], t, format)?.summary).toBe(
    'chat.application.conflict',
  );
});
