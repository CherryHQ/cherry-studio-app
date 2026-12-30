import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import type { ToolExecutionApi } from '@earendil-works/pi-durable';

import { builtInToolsWithPromptRole } from '@/shared/data/builtInTools/catalog';
import { BUILT_IN_TOOL_TITLE_KEYS } from '@/shared/data/builtInTools/titles';

import { createSystemCapabilitySource, type SystemCapabilityServices } from '../../../tools/source';
import { createPiToolSearch as createToolSearchTool } from '../piToolSearch';

jest.mock('@/backend/services/permissions', () => ({
  devicePermissions: { getStatuses: async () => ({}), request: jest.fn() },
}));

const catalog = [
  { name: 'mcp_calendar', description: '飞书日历', parameters: { type: 'object' } },
  { name: 'mcp_mail', description: '飞书邮件', parameters: { type: 'object' } },
  { name: 'mcp_github', description: 'Search GitHub issues', parameters: { type: 'object' } },
];

describe('upstream tool discovery', () => {
  test.each([
    ['日历', ['mcp_calendar']],
    ['飞书', ['mcp_calendar', 'mcp_mail']],
    ['issue', ['mcp_github']],
  ])('loads tools for %s through the native discovery control', async (query, expected) => {
    const api = { agent: async () => ({ deferred: catalog }) } as unknown as ToolExecutionApi;
    const result = await createToolSearchTool().execute({ query }, api, BACKGROUND_CONTEXT);
    expect(result.control?.addTools).toEqual(expected);
  });

  test('keeps Chinese whole names and adjacent pairs when Intl.Segmenter is unavailable', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(Intl, 'Segmenter');
    let search!: ReturnType<typeof createToolSearchTool>;
    let searchCatalog!: typeof import('@earendil-works/pi-codemode/discovery').searchCatalog;
    try {
      Object.defineProperty(Intl, 'Segmenter', { configurable: true, value: undefined });
      jest.isolateModules(() => {
        const isolated = jest.requireActual<
          typeof import('@earendil-works/pi-durable/tool-search')
        >('@earendil-works/pi-durable/tool-search');
        search = isolated.createToolSearchTool();
        ({ searchCatalog } = jest.requireActual<
          typeof import('@earendil-works/pi-codemode/discovery')
        >('@earendil-works/pi-codemode/discovery'));
      });
    } finally {
      if (descriptor) Object.defineProperty(Intl, 'Segmenter', descriptor);
      else Reflect.deleteProperty(Intl, 'Segmenter');
    }
    const deferred = catalog.toReversed();
    const discoveryCatalog = {
      tools: deferred.map(({ name, description, parameters }) => ({
        name,
        description,
        inputSchema: parameters,
      })),
      namespaces: [],
    };
    const api = { agent: async () => ({ deferred }) } as unknown as ToolExecutionApi;
    for (const query of ['飞书日历', '日历', '书日']) {
      expect(searchCatalog(discoveryCatalog, query, 1).map(({ name }) => name)).toEqual([
        'mcp_calendar',
      ]);
      expect(
        (await search.execute({ query, limit: 1 }, api, BACKGROUND_CONTEXT)).control?.addTools,
      ).toEqual(['mcp_calendar']);
    }
    expect(
      (await search.execute({ query: '日历' }, api, BACKGROUND_CONTEXT)).control?.addTools,
    ).toEqual(['mcp_calendar']);
  });

  test('every pre-existing exact name still resolves alone with the Cherry app catalog present', async () => {
    const application = builtInToolsWithPromptRole('application');
    const existing = [
      ...Object.keys(BUILT_IN_TOOL_TITLE_KEYS).filter((name) => !application.has(name)),
      'subagent',
      'list_subagents',
      'message_subagent',
      'stop_subagent',
      'retry_subagent',
    ];
    const search = createToolSearchTool();
    const deferred = [...application, ...existing].map((name) => ({
      name,
      description: name.replaceAll('_', ' '),
      parameters: { type: 'object' },
    }));
    const api = { agent: async () => ({ deferred }) } as unknown as ToolExecutionApi;
    for (const query of [...existing, ...application]) {
      const implicit = await search.execute({ query }, api, BACKGROUND_CONTEXT);
      expect(implicit.control?.addTools).toEqual([query]);
      const result = await search.execute({ query, limit: 1 }, api, BACKGROUND_CONTEXT);
      expect(result.control?.addTools).toEqual([query]);
    }
    for (const names of [
      ['agent_get', 'agent_update', 'model_list'],
      ['read_file', 'file_history', 'history_read'],
      ['library_list_folders', 'workspace_get', 'list_workspace'],
      ['compare_documents', 'diff_files', 'library_read_file'],
    ]) {
      const implicit = await search.execute(
        { query: ` ${names.join(', ')} ${names[0]} ` },
        api,
        BACKGROUND_CONTEXT,
      );
      expect(implicit.control?.addTools).toEqual(names);
      const result = await search.execute(
        { query: names.join(' '), limit: names.length },
        api,
        BACKGROUND_CONTEXT,
      );
      expect(result.control?.addTools).toEqual(names);
    }
  });

  test('replays model discovery queries for saved Agents, installed MiniApps and text diffs', async () => {
    // Only generate tool definitions. No model, device or business operation runs during replay.
    const source = createSystemCapabilitySource(
      {
        application: { serviceSetup: {} },
        agentConfiguration: {},
        preference: { get: async () => null },
        webSearch: {},
      } as unknown as SystemCapabilityServices,
      {
        jsSandbox: null,
        platform: 'ios',
        supportsToolCalling: async () => true,
      },
    );
    const tools = await source.getTools({
      agentId: 'agent',
      sessionId: 'session',
      acceptsImages: true,
      documentParserMode: 'builtin',
      askUser: jest.fn(),
      model: { providerId: 'openai', modelId: 'test' },
      resources: {
        availableFiles: new Map(),
        draftFileEntryIds: new Set(),
        fileEntryIds: new Set(),
        grantFile: jest.fn(),
      },
    });
    const deferred = tools
      .filter((tool) => tool.deferred && tool.approval !== 'deny')
      .map(({ providerName, description, inputSchema }) => ({
        name: providerName,
        description,
        parameters: inputSchema,
      }));
    const api = { agent: async () => ({ deferred }) } as unknown as ToolExecutionApi;
    const search = createToolSearchTool();
    const discover = async (query: string) =>
      (await search.execute({ query }, api, BACKGROUND_CONTEXT)).control?.addTools;

    expect(await discover('service_connect')).toEqual(['service_connect']);
    expect(await discover('provider oauth')).toContain('service_connect');
    for (const query of [
      '配置服务商',
      '连接插件',
      '配置 MCP',
      '添加令牌',
      '获取 token',
      '重新授权飞书',
      'reconnect plugin',
      'MCP bearer token',
      '帮我配置 DeepSeek',
      '接入飞书',
      '给 MCP 添加请求头',
      'MCP 授权过期',
      '把日历授权续一下',
      '我的飞书插件好像失效了，帮我修一下',
      'add MCP headers',
      'set up a model provider',
      'renew expired MCP credentials',
      '添加 API key',
      '更换 OpenAI API key',
      '获取飞书令牌',
      '绑定飞书账号',
      '配置 DeepSeek？',
      'MCP 需要重新登录',
      'OpenAI API key 失效',
    ]) {
      expect((await discover(query))?.[0]).toBe('service_connect');
    }
    expect(await discover('获取 token 总数')).toEqual(['usage_summary']);
    expect(await discover('获取 token 的总花费')).toEqual(['usage_summary']);
    expect(await discover('获取 token 账单')).toEqual(['usage_summary']);
    expect(await discover('查看连接 MCP 的智能体')).toContain('agent_list_mcp_servers');
    for (const query of [
      'usage token agent history session',
      'token 用量',
      '获取 token 用量',
      '获取 token 数量',
      '获取 token usage_summary',
      '列出已连接插件',
      '查看已配置的服务商',
      '获取 token 余额',
      '查看 MCP 请求头',
      '配置 MCP 工具权限',
      '给智能体添加 MCP 绑定',
      '解绑飞书账号',
      '配置 DeepSeek 默认模型',
      '配置 MCP 服务列表',
      '添加日历提醒',
      '获取本月 token',
      '连接 MCP 的工具有哪些',
      '配置 MCP 服务器超时',
      '添加 GitHub issue',
      '给飞书添加日程',
      '添加 OpenAI 模型',
      'list connected plugins',
      'check MCP connection status',
      '已配置服务商列表',
      '配置工作区',
      '绑定 MCP',
      'agent_list_mcp_servers',
    ]) {
      expect((await discover(query)) ?? []).not.toContain('service_connect');
    }
    for (const query of ['mcp', 'provider model list', 'mini_app', 'settings agent']) {
      expect(await discover(query)).not.toContain('service_connect');
    }
    const agents = await discover('agent');
    expect(agents).toEqual(expect.arrayContaining(['agent_get', 'agent_update']));
    expect(await discover('settings agent')).toContain('agent_get');
    expect(await discover('mini_app')).toContain('mini_app_read');
    expect(await discover('compare_documents diff_files library_read_file')).toEqual([
      'compare_documents',
      'diff_files',
      'library_read_file',
    ]);
    expect(await discover('settings_get')).toEqual(['settings_get']);
    expect(await discover('agent_get')).toEqual(['agent_get']);
    expect(await discover('mini_app_read')).toEqual(['mini_app_read']);
    expect(await discover('diff_files')).toEqual(['diff_files']);
  });

  test('only narrows fully resolved requests without an explicit search limit', async () => {
    const deferred = [
      { name: 'usage_summary', description: 'Summarize usage.' },
      { name: 'agent_get', description: 'Read an Agent for usage_summary.' },
      { name: 'mcp_calendar', description: '飞书日历' },
    ].map((tool) => ({ ...tool, parameters: { type: 'object' } }));
    const api = { agent: async () => ({ deferred }) } as unknown as ToolExecutionApi;
    const tool = createToolSearchTool();
    const search = (query: string, limit?: number) =>
      tool.execute({ query, limit }, api, BACKGROUND_CONTEXT);

    const exact = await search('usage_summary');
    expect(exact.control?.addTools).toEqual(['usage_summary']);
    expect(exact.output).toEqual([
      { type: 'text', text: expect.stringContaining('Loaded 1 tool.') },
    ]);
    expect(JSON.stringify(exact.output)).not.toContain('agent_get');
    expect((await search('usage_summary', 2)).control?.addTools).toEqual([
      'usage_summary',
      'agent_get',
    ]);
    const mixed = (await search('usage_summary, 飞书日历')).control?.addTools;
    expect(mixed?.[0]).toBe('usage_summary');
    expect(mixed).toContain('mcp_calendar');
    expect((await search('missing_tool 飞书日历')).control?.addTools).toContain('mcp_calendar');
    await expect(search('usage_summary', 0)).rejects.toThrow('positive integer');
  });

  test('loads exact deferred names before ranked matches, so a small limit cannot load another tool', async () => {
    // The upstream ranker handles a whole query matching one name, but caps multi-name matches at limit.
    const agents = [
      { name: 'agent_get', description: 'Read one Agent by an id from agent_list.' },
      {
        name: 'agent_list',
        description:
          'List saved Agents with their names, models, capabilities, approval modes, skill bindings and update times, newest first, one page at a time.',
      },
      { name: 'agent_update', description: 'Change fields of one Agent.' },
    ].map((tool) => ({ ...tool, parameters: { type: 'object' } }));
    const api = { agent: async () => ({ deferred: agents }) } as unknown as ToolExecutionApi;
    const search = (query: string, limit: number) =>
      createToolSearchTool().execute({ query, limit }, api, BACKGROUND_CONTEXT);

    expect((await search('agent_list', 1)).control?.addTools).toEqual(['agent_list']);
    expect((await search('agent_update, agent_list', 1)).control?.addTools).toEqual([
      'agent_update',
      'agent_list',
    ]);
    expect((await search('list agents', 1)).control?.addTools).toHaveLength(1);
  });

  test.each(['pi-durable', 'pi-codemode'])(
    'pins the %s patch to the installed dependency',
    (name) => {
      const path = `patches/@earendil-works__${name}@1.12.0.patch`;
      const hash = createHash('sha256').update(readFileSync(path)).digest('hex');
      expect(readFileSync('pnpm-workspace.yaml', 'utf8')).toContain(
        `'@earendil-works/${name}@1.12.0': ${path}`,
      );
      expect(readFileSync('pnpm-lock.yaml', 'utf8')).toContain(
        `  '@earendil-works/${name}@1.12.0': ${hash}\n`,
      );
    },
  );
});
