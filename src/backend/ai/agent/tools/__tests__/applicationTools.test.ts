import { MODEL_CAPABILITY } from '@/shared/data/types/model';

import type { RuntimeJsonValue, RuntimeTool } from '../../runtime';
import {
  type ApplicationContext,
  createHistoryTools,
  createModelTools,
  createDiagnosticTools,
  createConnectionTools,
  createWorkspaceTools,
  createSettingsTools,
  createSessionTools,
  createUsageTools,
} from '../application';
import { timeRange } from '../application/timeRange';

function context(services: object): ApplicationContext {
  return {
    agentId: 'agent',
    sessionId: 'here',
    model: 'current::model',
    workspaceFolderId: null,
    services: services as ApplicationContext['services'],
  };
}

function call(tool: RuntimeTool, input: RuntimeJsonValue) {
  return tool.execute({
    input,
    signal: new AbortController().signal,
    toolCallId: 'call',
    turnId: 'turn',
  });
}

describe('application tools', () => {
  test('connection approval and output contain only public selections, even on private service errors', async () => {
    const secret = 'private-value-never-in-chat';
    const target = { kind: 'provider', target: 'deepseek' };
    const plan = jest.fn(async () => ({
      ...target,
      sessionId: 'here',
      profileId: 'local',
      destination: 'https://api.deepseek.com',
      name: 'DeepSeek',
    }));
    const receipt = jest.fn(async () => {
      throw new Error(secret);
    });
    const [tool] = createConnectionTools(context({ serviceSetup: { plan, receipt } }));
    expect(tool.deferred).toBe(true);
    expect(Object.keys((tool.inputSchema as { properties: object }).properties)).toEqual([
      'kind',
      'target',
      'model_id',
    ]);
    expect(tool.requiresApproval?.(target)).toBe(true);
    expect(tool.requiresApproval?.({ kind: 'plugin' })).toBe(false);
    for (const name of ['apiKey', 'token', 'headers', 'code', 'callbackUrl', 'authorizationId']) {
      const input = { ...target, [name]: secret };
      expect(await tool.prepareApproval?.(input)).toBeNull();
      const result = await call(tool, input);
      expect(result.failure).toBeDefined();
      expect(JSON.stringify(result)).not.toContain(secret);
    }
    expect(plan).not.toHaveBeenCalled();
    expect(receipt).not.toHaveBeenCalled();
    const preview = await tool.prepareApproval?.(target);
    expect(plan).toHaveBeenCalledWith(target, 'here');
    const failure = await call(tool, target);
    expect(failure.failure).toBeDefined();
    expect(JSON.stringify([preview, failure])).not.toContain(secret);
  });

  test('local weeks cross year boundaries and explicit dates include the entire final day', () => {
    const now = new Date(2027, 0, 6, 12);
    expect(timeRange({ period: 'last_week' }, 'all', now)).toMatchObject({
      from: new Date(2026, 11, 28).getTime(),
      before: new Date(2027, 0, 4).getTime(),
    });
    expect(timeRange({ from: '2026-12-30', through: '2026-12-31' }, 'all', now)).toMatchObject({
      from: new Date(2026, 11, 30).getTime(),
      before: new Date(2027, 0, 1).getTime(),
    });
    expect(() => timeRange({ through: '2026-12-31', period: 'last_week' }, 'all', now)).toThrow();
  });

  test('history searches and reads stay within the approved day across midnight', async () => {
    const searchVisible = jest.fn(async () => ({ items: [] }));
    const listByCursor = jest.fn(async () => ({ items: [] }));
    const tools = createHistoryTools(
      context({
        sessions: { listForTools: async () => ({ items: [{ id: 'here' }] }) },
        search: { searchVisible },
        messages: { listByCursor },
      }),
    );
    const input = { session_id: 'current', period: 'yesterday' };
    const now = new Date(2026, 11, 31, 23, 58);
    const { range, from, before } = timeRange({ period: 'yesterday' }, 'all', now);
    jest.useFakeTimers({ now });
    try {
      for (const tool of tools) {
        jest.setSystemTime(now);
        expect(await tool.prepareApproval!(input)).toMatchObject(range);
        jest.setSystemTime(new Date(2027, 0, 1, 0, 1));
        const result = await tool.execute({
          input,
          approvedRange: range,
          signal: new AbortController().signal,
          toolCallId: 'history',
          turnId: 'turn',
        });
        expect(result.value).toMatchObject({ range });
      }
      expect(searchVisible).toHaveBeenCalledWith(
        expect.objectContaining({ createdAtFrom: range.from, before }),
        expect.anything(),
      );
      expect(listByCursor).toHaveBeenCalledWith('here', expect.anything(), expect.anything(), {
        from,
        before,
      });
    } finally {
      jest.useRealTimers();
    }
  });

  test('previews do not touch chat text, exact reads reject stale anchors and never return private parts', async () => {
    const at = '2026-12-29T00:00:00.000Z';
    const row = {
      id: 'answer',
      role: 'assistant',
      status: 'success',
      createdAt: at,
      parts: [
        { type: 'text', text: 'visible' },
        { type: 'reasoning', text: 'private' },
        { type: 'tool', output: 'private' },
      ],
    };
    const listByCursor = jest.fn(async () => ({
      items: [row, { ...row, id: 'system', role: 'system' }],
    }));
    const [search, read] = createHistoryTools(
      context({
        sessions: { listForTools: async () => ({ items: [{ id: 'here' }] }) },
        messages: { listByCursor },
      }),
    );
    expect(await search.prepareApproval!({ query: 'meeting', period: 'last_week' })).toMatchObject({
      shared_with_model: 'matching_message_excerpts',
    });
    const input = { session_id: 'current', message_id: 'answer' };
    expect(await read.prepareApproval!(input)).toMatchObject({ session_id: 'here' });
    expect(listByCursor).not.toHaveBeenCalled();
    const result = await call(read, input);
    expect(listByCursor).toHaveBeenCalledWith(
      'here',
      expect.objectContaining({ aroundMode: 'exact', settledOnly: true, deferToolOutputs: true }),
      expect.anything(),
      undefined,
    );
    expect(result.value).toMatchObject({ items: [{ message_id: 'answer', text: 'visible' }] });
    expect(JSON.stringify(result)).not.toContain('private');
    expect((await call(read, { ...input, message_id: 'gone' })).value).toMatchObject({
      status: 'requires_user_action',
    });
  });

  test('a named trash lookup keeps both the title filter and the trash scope', async () => {
    const listForTools = jest.fn(async () => ({ items: [] }));
    const [list] = createSessionTools(context({ sessions: { listForTools } }));
    const input = { state: 'trash', query: 'Team notes' };
    expect(list.requiresApproval!(input)).toBe(true);
    await call(list, input);
    expect(listForTools).toHaveBeenCalledWith(
      expect.objectContaining({ trash: true, query: 'Team notes' }),
      expect.anything(),
    );
  });

  test('provider queries distinguish enabled, disabled and unfiltered listings', async () => {
    const list = jest.fn(async () => []);
    const [, providers] = createModelTools(context({ providers: { list } }));
    await call(providers, { enabled: true });
    await call(providers, { enabled: false });
    await call(providers, {});
    expect(list.mock.calls).toEqual([
      [{ enabled: true }],
      [{ enabled: false }],
      [{ enabled: undefined }],
    ]);
  });

  test('separates app, saved Agent and session scope and never trashes the executing session', async () => {
    const row = {
      id: 'here',
      agentId: 'agent',
      name: 'Chat',
      model: 'saved::override',
      lastActivityAt: 1,
      updatedAt: 2,
      deletedAt: null,
      ownerDeletedAt: null,
      hasForks: 0,
    };
    const trashSessionForTool = jest.fn();
    const [list, rename, , trash] = createSessionTools(
      context({
        sessions: { listForTools: async () => ({ items: [row], nextCursor: null }) },
        agents: { getById: async () => ({ model: 'agent::configured' }) },
        host: { trashSessionForTool },
      }),
    );
    expect(list.requiresApproval!({ session_id: 'current' })).toBe(false);
    expect(list.requiresApproval!({})).toBe(true);
    expect(list.requiresApproval!({ session_id: 'current', state: 'trash' })).toBe(true);
    expect((await call(list, { session_id: 'current' })).value).toMatchObject({
      turn_model: 'current::model',
      agent_model: 'agent::configured',
      items: [{ model_override: 'saved::override' }],
    });
    const item = { id: 'here', expected: 'Chat', title: 'New' };
    expect(rename.requiresApproval!({ items: [item, { ...item, id: 'b' }] })).toBe(true);
    expect(await rename.prepareApproval!({ items: [{ ...item, expected: 'stale' }] })).toBeNull();
    const input = {
      session_id: 'current',
      has_forks: false,
      updated_at: new Date(2).toISOString(),
    };
    expect(await trash.prepareApproval!(input)).toBeNull();
    expect((await call(trash, input)).failure?.error.code).toBe('current_session');
    expect(trashSessionForTool).not.toHaveBeenCalled();
  });

  test('clearing a session override rechecks the old value after approval and can be a no-op', async () => {
    const row = { id: 'here', name: 'Chat', agentId: 'agent', model: 'p::old' as string | null };
    const setModel = jest.fn(async () => ({ id: 'here' }));
    const [, , change] = createSessionTools(
      context({
        sessions: { listForTools: async () => ({ items: [row] }), setModel },
        agents: { getById: async () => ({ model: 'p::inherited' }) },
      }),
    );
    const input = { session_id: 'current', expected: 'p::old', model_id: null };
    expect(await change.prepareApproval!(input)).toMatchObject({
      from: 'p::old',
      to: null,
      inherits: 'p::inherited',
    });
    row.model = null;
    expect((await call(change, input)).failure?.error.code).toBe('conflict');
    expect(setModel).not.toHaveBeenCalled();
    expect((await call(change, { ...input, expected: null })).value).toMatchObject({
      model_override: null,
      changed: false,
    });
  });

  test('capabilities intersect with provider, visibility, Agent scope and system support before choosing', async () => {
    const full = [MODEL_CAPABILITY.IMAGE_RECOGNITION, MODEL_CAPABILITY.FUNCTION_CALL];
    const rows = [
      'one',
      'two',
      'hidden',
      'disabled',
      'restricted',
      'unsupported',
      'vision',
      'tools',
    ].map((id) => ({
      id: 'p::' + id,
      providerId: id === 'disabled' ? 'off' : 'p',
      modelId: id,
      name: 'Same',
      isEnabled: true,
      isHidden: id === 'hidden',
      capabilities: id === 'vision' ? full.slice(0, 1) : id === 'tools' ? full.slice(1) : full,
    }));
    const [models, providers] = createModelTools(
      context({
        models: { list: async () => rows },
        providers: {
          list: async () => [
            { id: 'p', name: 'Source', isEnabled: true, apiKey: 'secret', apiHost: 'private' },
            { id: 'off', name: 'Other', isEnabled: false },
          ],
        },
        providerStatus: async () => ({ issue: null, hasModels: true, credentials: 'secret' }),
        agents: {
          getById: async () => ({
            mode: 'standard',
            allowedModelIds: rows.map((row) => row.id).filter((id) => id !== 'p::restricted'),
          }),
        },
        support: {
          filter: async (items: typeof rows) =>
            items.filter((item) => item.modelId !== 'unsupported'),
        },
      }),
    );
    const result = await call(models, { query: 'same', tools: true, vision: true });
    expect(result.value).toMatchObject({
      status: 'choose',
      selectable_count: 2,
      connection_tested: false,
      items: [
        { id: 'p::one', selectable: true },
        { id: 'p::two', selectable: true },
        { id: 'p::unsupported', selectable: false },
      ],
    });
    const providerResult = await call(providers, { query: 'source' });
    expect(providerResult.value).toMatchObject({
      items: [{ id: 'p', configuration: 'configured' }],
    });
    expect(JSON.stringify(providerResult)).not.toMatch(/private|secret/);
  });

  test('settings require matching saved values, reject unknown fields and elevate sensitive changes', async () => {
    const setIfUnchanged = jest.fn();
    const [, update] = createSettingsTools(
      context({
        preference: { getCommitted: async () => ({ 'ui.theme_mode': 'light' }), setIfUnchanged },
      }),
    );
    expect(
      update.requiresApproval!({ changes: { language: 'zh-CN' }, expected: { language: null } }),
    ).toBe(true);
    const input = { changes: { theme: 'dark' }, expected: { theme: 'light' } };
    expect(update.requiresApproval!(input)).toBe(false);
    expect(
      (await call(update, { changes: { apiKey: 'hidden' }, expected: { apiKey: null } })).failure
        ?.error.code,
    ).toBe('invalid_input');
    expect(
      (await call(update, { ...input, expected: { theme: 'system' } })).failure?.error.code,
    ).toBe('conflict');
    expect(setIfUnchanged).not.toHaveBeenCalled();
    expect((await call(update, input)).value).toMatchObject({ status: 'ok', changed: ['theme'] });
    expect(setIfUnchanged).toHaveBeenCalledWith(
      { 'ui.theme_mode': 'dark' },
      { 'ui.theme_mode': 'light' },
    );
  });

  test('workspace approval and receipt separate session binding, current turn and Agent default', async () => {
    const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const bindWorkspace = jest.fn(async () => ({ id }));
    const [get, set] = createWorkspaceTools(
      context({
        sessions: {
          listForTools: async () => ({
            items: [{ id: 'here', agentId: 'agent', workspaceFolderId: null }],
          }),
        },
        agents: {
          getById: async () => ({
            id: 'agent',
            updatedAt: new Date(1).toISOString(),
            defaultWorkspaceFolderId: id,
          }),
        },
        files: {
          folder: async () => ({ name: 'Projects', deletedAt: null, parentId: null }),
          bindWorkspace,
        },
      }),
    );
    expect(get.requiresApproval!({})).toBe(false);
    expect(get.requiresApproval!({ session_id: 'other' })).toBe(true);
    expect((await call(get, {})).value).toMatchObject({
      current_turn: null,
      session: { folder: null },
      agent: { default_folder: { id } },
    });
    const input = { scope: 'session', target_id: 'current', expected: null, folder_id: id };
    expect(await set.prepareApproval!({ ...input, expected: id })).toBeNull();
    expect(await set.prepareApproval!(input)).toMatchObject({
      target_id: 'here',
      from: null,
      to: { id },
    });
    expect(bindWorkspace).not.toHaveBeenCalled();
    expect((await call(set, input)).value).toMatchObject({
      status: 'ok',
      files_moved: false,
      current_turn_changed: false,
      changed: true,
    });
    expect(bindWorkspace).toHaveBeenCalledWith('here', id, null);
  });

  test('usage keeps unknown token counts and costs distinct from zero and never exposes raw usage', async () => {
    const summary = jest.fn(async () => ({
      costs: [],
      report: {
        stats: {
          totals: {
            requestCount: 3,
            unpricedRequestCount: 1,
            tokenRecordCount: 0,
            recordCount: 3,
            estimatedRequestCount: 0,
          },
        },
        timeline: {
          costTotals: [
            { total: 1, currency: 'USD' },
            { total: 5, currency: 'CNY' },
          ],
        },
        composition: { inputTokens: null, outputTokens: null },
        providerReportedRequestCount: 2,
        computedRequestCount: 0,
        apiKey: 'secret',
      },
    }));
    const [tool] = createUsageTools(context({ usage: { summary } }));
    const result = await call(tool, { metric: 'cost', agent_id: 'current' });
    expect(result.value).toMatchObject({
      tokens: null,
      unpriced_requests: 1,
      costs: [
        { total: 1, currency: 'USD' },
        { total: 5, currency: 'CNY' },
      ],
    });
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(summary).toHaveBeenCalledWith(
      expect.objectContaining({ sourceType: 'agent', sourceId: 'agent' }),
      false,
      expect.anything(),
    );
  });

  test('diagnostics check only an unambiguous incident and never treat reachability as authenticated', async () => {
    const at = '2026-12-29T00:00:00.000Z';
    const failed = {
      id: 'first',
      role: 'assistant',
      createdAt: at,
      modelId: 'p::original',
      status: 'error',
      parts: [{ type: 'data-error', data: { code: 'timeout', message: 'private raw failure' } }],
    };
    const listByCursor = jest
      .fn()
      .mockResolvedValueOnce({ items: [] })
      .mockResolvedValueOnce({ items: [failed, { ...failed, id: 'second' }] })
      .mockResolvedValue({ items: [failed] });
    const dispose = jest.fn();
    const diagnose = jest.fn();
    const createSession = jest.fn(() => ({
      dispose,
      diagnose,
      check: async () => ({
        checkedAt: at,
        checks: [{ id: 'endpoint', status: 'ok', facts: { httpStatus: 401 } }],
      }),
    }));
    const [tool] = createDiagnosticTools(
      context({ messages: { listByCursor }, diagnostics: { createSession } }),
    );
    expect((await call(tool, {})).value).toMatchObject({ status: 'requires_user_action' });
    expect((await call(tool, {})).value).toMatchObject({ status: 'choose' });
    expect(createSession).not.toHaveBeenCalled();
    const result = await call(tool, { message_id: 'first' });
    expect(result.value).toMatchObject({
      authentication_tested: false,
      incident: { model: 'original', provider: 'p' },
    });
    expect(JSON.stringify(result)).not.toContain('private');
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(diagnose).not.toHaveBeenCalled();
  });
});
