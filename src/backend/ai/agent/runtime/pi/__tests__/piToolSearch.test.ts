import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import type { ToolExecutionApi } from '@earendil-works/pi-durable';
import { createToolSearchTool } from '@earendil-works/pi-durable/tool-search';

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
      const path = `patches/@earendil-works__${name}@1.10.0.patch`;
      const hash = createHash('sha256').update(readFileSync(path)).digest('hex');
      expect(readFileSync('pnpm-workspace.yaml', 'utf8')).toContain(
        `'@earendil-works/${name}@1.10.0': ${path}`,
      );
      expect(readFileSync('pnpm-lock.yaml', 'utf8')).toContain(
        `  '@earendil-works/${name}@1.10.0': ${hash}\n`,
      );
    },
  );
});
