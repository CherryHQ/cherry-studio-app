import type { Translate } from '@/frontend/i18n';
import { formatForLocale } from '@/frontend/i18n/format';

import { applicationToolSummary } from '../applicationToolSummary';
import type { ToolMessagePart } from '../toolPartState';

const t = ((key: string, values?: { value?: string; name?: string }) =>
  values?.value ? key + ' ' + values.value : (values?.name ?? key)) as Translate;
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
