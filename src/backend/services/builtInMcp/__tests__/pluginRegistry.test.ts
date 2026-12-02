import { createPluginCredentialsSchema } from '@/shared/utils/pluginCredentials';

import {
  getPluginToolEffect,
  type PluginAuthorizationDefinition,
  type PluginDefinition,
} from '../pluginDefinition';
import {
  createPluginRegistry,
  getPluginDefinition,
  resolveBuiltInPluginGuides,
} from '../pluginRegistry';

function credentialMethod(id = 'future_credentials_v2'): PluginAuthorizationDefinition {
  return {
    id,
    kind: 'credentials',
    fields: [{ id: 'tenantKey', secret: true, maxLength: 128 }],
    requiresDisconnect: true,
    encodeCredentials: (fields) => ({ version: 2, key: fields.tenantKey }),
    createRequestAuthorization: () => ({ apply() {} }),
  };
}
function definition(id: string): PluginDefinition {
  return {
    serverName: 'Future plugin',
    catalog: {
      id,
      icon: 'future-icon',
      links: {
        credentials: 'https://example.com/credentials',
        website: 'https://example.com',
        privacy: 'https://example.com/privacy',
      },
    },
    authMethods: [
      credentialMethod(),
      {
        id: 'future_oauth',
        kind: 'interactive',
        interaction: 'polling',
        stages: ['consent'],
        createRuntime: () => {
          throw new Error('Must not start from catalog reads');
        },
        createRequestAuthorization: () => ({ apply() {} }),
      },
    ],
    tools: { read: 'read', write: 'write' },
    createClient: async () => {
      throw new Error('Not connected');
    },
    validation: { tool: 'read', accountLabel: () => 'Future account' },
  };
}

it('validates bundled definitions only when first needed', () => {
  jest.isolateModules(() => {
    const { PluginIdSchema } = jest.requireActual<typeof import('@/shared/data/types/plugin')>(
      '@/shared/data/types/plugin',
    );
    const parse = jest.spyOn(PluginIdSchema, 'parse');
    try {
      const registry = jest.requireActual<typeof import('../pluginRegistry')>('../pluginRegistry');
      expect(parse).not.toHaveBeenCalled();
      expect(
        registry.resolveBuiltInPluginGuides([{ serverId: 'custom', rawToolName: 'read' }]),
      ).toEqual([]);
      expect(parse).not.toHaveBeenCalled();

      const catalog = registry.getBuiltInPluginCatalog();
      expect(catalog).toHaveLength(6);
      expect(parse).toHaveBeenCalledWith('feishu');
      const parseCount = parse.mock.calls.length;
      expect(registry.getBuiltInPluginCatalog()).toEqual(catalog);
      expect(parse).toHaveBeenCalledTimes(parseCount);
    } finally {
      parse.mockRestore();
    }
  });
});

it('registers another plugin with both credentials and OAuth without changing the catalog workflow', () => {
  const registry = createPluginRegistry(
    ['one', 'two', 'three', 'vendor.future-plugin'].map(definition),
  );
  const plugin = registry.get('vendor.future-plugin')!;
  expect(registry.listCatalog().map((item) => item.id)).toContain('vendor.future-plugin');
  const method = plugin.authMethods[0];
  if (method.kind !== 'credentials') throw new Error('Expected credential method');
  const fields = createPluginCredentialsSchema(method.fields).parse({ tenantKey: ' secret ' });
  expect(method.encodeCredentials(fields)).toEqual({ version: 2, key: 'secret' });
  expect(registry.listCatalog()[3].authMethods.map((item) => item.id)).toEqual([
    'future_credentials_v2',
    'future_oauth',
  ]);
  expect(registry.get('unregistered')).toBeUndefined();
});

it('projects detached method metadata while retaining all executable factories only in the backend', () => {
  const registry = createPluginRegistry([
    {
      ...definition('future'),
      guide: {
        revision: 1,
        sections: [
          { requiredTools: [], alwaysInclude: true, content: 'Intro.' },
          { requiredTools: ['write'], content: 'Write carefully.' },
        ],
      },
    },
  ]);
  const [catalog] = registry.listCatalog();
  for (const key of ['createClient', 'tools', 'validation', 'serverName'])
    expect(catalog).not.toHaveProperty(key);
  for (const method of catalog.authMethods) {
    for (const key of ['createRuntime', 'encodeCredentials', 'createRequestAuthorization'])
      expect(method).not.toHaveProperty(key);
  }
  expect(catalog.authMethods[0]).toMatchObject({ requiresDisconnect: true });
  expect(catalog.authMethods[1]).toMatchObject({ interaction: 'polling' });
  Object.assign(catalog.authMethods[1], { interaction: 'callback' });
  expect(registry.listCatalog()[0].authMethods[1]).toMatchObject({ interaction: 'polling' });
  Object.assign(catalog.links, { website: 'https://modified.example' });
  expect(catalog.guide).toEqual({ revision: 1, content: 'Intro.\n\nWrite carefully.' });
  Object.assign(catalog.guide!, { revision: 99, content: 'Modified in the UI cache.' });
  expect(registry.listCatalog()[0].guide).toEqual({
    revision: 1,
    content: 'Intro.\n\nWrite carefully.',
  });
  expect(
    registry.resolveGuides([
      { pluginId: 'future', serverId: 'connection', rawToolName: 'read' },
    ])[0],
  ).toMatchObject({ revision: 1, content: 'Intro.' });
  const method = catalog.authMethods[0];
  if (method.kind !== 'credentials') throw new Error('Expected credential method');
  Object.assign(method.fields[0], { maxLength: 1 });
  expect(registry.listCatalog()[0].links.website).toBe('https://example.com');
  expect(registry.get('future')!.authMethods[0]).toMatchObject({ fields: [{ maxLength: 128 }] });
});

it('rejects duplicate plugins, duplicate methods and setup checks that invoke a write or unadmitted tool', () => {
  const plugin = definition('future');
  expect(() => createPluginRegistry([plugin, plugin])).toThrow('Duplicate');
  expect(() =>
    createPluginRegistry([{ ...plugin, authMethods: [credentialMethod(), credentialMethod()] }]),
  ).toThrow('Duplicate authorization');
  expect(() => createPluginRegistry([{ ...plugin, authMethods: [] }])).toThrow('Missing');
  for (const tool of ['write', 'unadmitted'])
    expect(() =>
      createPluginRegistry([{ ...plugin, validation: { ...plugin.validation, tool } }]),
    ).toThrow('read tool');
  expect(() =>
    createPluginRegistry([{ ...plugin, validation: { accountLabel: () => 'Account', args: {} } }]),
  ).toThrow('read tool');
  expect(() =>
    createPluginRegistry([{ ...plugin, validation: { accountLabel: () => 'Account' } }]),
  ).not.toThrow();
});

it('requires explicit discovery admission and assigns new tools write approval with the common guide', () => {
  const fixed = definition('fixed');
  const dynamic = {
    ...definition('dynamic'),
    acceptsDiscoveredTool: (name: string) => name.startsWith('official__'),
    guide: {
      revision: 1,
      sections: [
        { requiredTools: [], alwaysInclude: true, content: 'Use the current tool schema.' },
      ],
    },
  };
  const registry = createPluginRegistry([fixed, dynamic]);
  expect(getPluginToolEffect(fixed, 'official__new_tool')).toBeUndefined();
  expect(getPluginToolEffect(dynamic, 'unadmitted')).toBeUndefined();
  expect(getPluginToolEffect(dynamic, 'read')).toBe('read');
  expect(getPluginToolEffect(dynamic, 'official__new_tool')).toBe('write');
  expect(
    registry.resolveGuides([
      { pluginId: 'dynamic', serverId: 'connection', rawToolName: 'official__new_tool' },
    ]),
  ).toEqual([
    {
      pluginId: 'dynamic',
      serverId: 'connection',
      revision: 1,
      content: 'Use the current tool schema.',
      overview: 'Use the current tool schema.',
    },
  ]);
  expect(registry.listCatalog()[1]).not.toHaveProperty('acceptsDiscoveredTool');
});

it('rejects unsafe, repeated and malformed credential fields before exposing any form', () => {
  const plugin = definition('future');
  const method = plugin.authMethods[0];
  if (method.kind !== 'credentials') throw new Error('Expected credential method');
  const field = method.fields[0];
  for (const fields of [
    [],
    [field, field],
    [{ ...field, id: '__proto__' }],
    [{ ...field, maxLength: 0 }],
    [{ ...field, pattern: '[' }],
  ]) {
    expect(() =>
      createPluginRegistry([{ ...plugin, authMethods: [{ ...method, fields }] }]),
    ).toThrow();
  }
});

it('selects guides by registered identity and requires the complete workflow on one connection', () => {
  const registry = createPluginRegistry([
    {
      ...definition('future'),
      guide: {
        revision: 3,
        sections: [
          { requiredTools: [], alwaysInclude: true, content: '# Future\nRead or edit.' },
          { requiredTools: ['read'], content: 'Read workflow.' },
          { requiredTools: ['read', 'write'], content: 'Edit workflow.' },
        ],
      },
    },
    definition('without-guide'),
  ]);
  const snapshots = registry.resolveGuides([
    { pluginId: 'future', serverId: 'read-only', rawToolName: 'read' },
    { pluginId: 'future', serverId: 'read-only', rawToolName: 'read' },
    { pluginId: 'future', serverId: 'write-only', rawToolName: 'write' },
    { pluginId: 'future', serverId: 'complete', rawToolName: 'read' },
    { pluginId: 'future', serverId: 'complete', rawToolName: 'write' },
    { pluginId: 'future', serverId: 'unadmitted', rawToolName: 'other' },
    { pluginId: 'unknown', serverId: 'unknown', rawToolName: 'read' },
    { pluginId: 'without-guide', serverId: 'without-guide', rawToolName: 'read' },
    { serverId: 'custom-remote', rawToolName: 'read' },
  ]);
  expect(snapshots).toEqual([
    {
      pluginId: 'future',
      serverId: 'complete',
      revision: 3,
      content: '# Future\nRead or edit.\n\nRead workflow.\n\nEdit workflow.',
      overview: '# Future\nRead or edit.',
    },
    {
      pluginId: 'future',
      serverId: 'read-only',
      revision: 3,
      content: '# Future\nRead or edit.\n\nRead workflow.',
      overview: '# Future\nRead or edit.',
    },
    {
      pluginId: 'future',
      serverId: 'write-only',
      revision: 3,
      content: '# Future\nRead or edit.',
      overview: '# Future\nRead or edit.',
    },
  ]);
  expect(Object.isFrozen(snapshots)).toBe(true);
  expect(snapshots.every(Object.isFrozen)).toBe(true);
  expect(registry.resolveGuides([])).toEqual([]);
});

it('attributes an updated bundle without changing instructions already prepared for a turn', () => {
  const plugin = definition('future');
  const tools = [{ pluginId: 'future', serverId: 'connection', rawToolName: 'read' }];
  const previous = createPluginRegistry([
    {
      ...plugin,
      guide: {
        revision: 1,
        sections: [{ requiredTools: [], alwaysInclude: true, content: 'Original guide.' }],
      },
    },
  ]).resolveGuides(tools);
  const updated = createPluginRegistry([
    {
      ...plugin,
      guide: {
        revision: 2,
        sections: [{ requiredTools: [], alwaysInclude: true, content: 'Updated guide.' }],
      },
    },
  ]).resolveGuides(tools);
  expect(previous[0]).toMatchObject({ revision: 1, content: 'Original guide.' });
  expect(updated[0]).toMatchObject({ revision: 2, content: 'Updated guide.' });
});

it('rejects unadmitted guide prerequisites during registration', () => {
  expect(() =>
    createPluginRegistry([
      {
        ...definition('future'),
        guide: {
          revision: 1,
          sections: [{ requiredTools: ['missing'], alwaysInclude: true, content: 'Wrong tool.' }],
        },
      },
    ]),
  ).toThrow('unadmitted');
});

it('selects workflows for all three plugins without advertising unavailable Feishu writes', () => {
  const selection = (pluginId: string, rawToolName: string) => ({
    pluginId,
    serverId: `${pluginId}-connection`,
    rawToolName,
  });
  const guides = resolveBuiltInPluginGuides([
    selection('github', 'issue_read'),
    selection('amap', 'maps_around_search'),
    selection('feishu', 'fetch-doc'),
  ]);
  expect(guides.map(({ pluginId }) => pluginId)).toEqual(['amap', 'feishu', 'github']);
  expect(guides[0].content).toContain('## Search nearby');
  expect(guides[0].content).not.toContain('## Public transport');
  expect(guides[1].content).toContain('## Read a document');
  expect(guides[1].content).not.toContain('update-doc');
  expect(guides[1].content).not.toContain('create-doc');
  expect(guides[1].content).not.toContain('add-comments');
  expect(guides[2].content).toContain('## Read an issue');
  const [editable] = resolveBuiltInPluginGuides([
    selection('feishu', 'fetch-doc'),
    selection('feishu', 'update-doc'),
  ]);
  expect(editable.content).toContain('## Modify an existing document');
});

it('omits a guide when none of its workflows have their required tools', () => {
  const registry = createPluginRegistry([
    {
      ...definition('future'),
      guide: {
        revision: 1,
        sections: [
          { requiredTools: ['read', 'write'], alwaysInclude: true, content: 'Edit workflow.' },
        ],
      },
    },
  ]);
  expect(
    registry.resolveGuides([{ pluginId: 'future', serverId: 'connection', rawToolName: 'read' }]),
  ).toEqual([]);
});

it('gates always-included constraints by the same connection prerequisites as full workflows', () => {
  const registry = createPluginRegistry([
    {
      ...definition('future'),
      guide: {
        revision: 1,
        sections: [
          { requiredTools: [], alwaysInclude: true, content: 'Common capability routing.' },
          { requiredTools: ['read'], alwaysInclude: true, content: 'Read-specific constraints.' },
          { requiredTools: ['write'], alwaysInclude: true, content: 'Write-specific constraints.' },
          { requiredTools: ['read', 'write'], content: 'Complete edit workflow.' },
        ],
      },
    },
  ]);
  const [readOnly] = registry.resolveGuides([
    { pluginId: 'future', serverId: 'read-only', rawToolName: 'read' },
  ]);
  expect(readOnly!.overview).toBe('Common capability routing.\n\nRead-specific constraints.');
  expect(readOnly!.content).not.toContain('Write-specific');
  expect(readOnly!.content).not.toContain('Complete edit workflow.');
});

it('covers the expanded Feishu catalog while keeping write workflows out of a read-only selection', () => {
  const feishu = getPluginDefinition('feishu')!;
  const selections = Object.entries(feishu.tools).map(([rawToolName, effect]) => ({
    pluginId: 'feishu',
    serverId: 'feishu-connection',
    rawToolName,
    effect,
  }));
  const [readOnly] = resolveBuiltInPluginGuides(
    selections.filter(({ effect }) => effect === 'read'),
  );
  const [complete] = resolveBuiltInPluginGuides(selections);
  expect(complete.revision).toBe(5);
  for (const heading of [
    'Read a document',
    'Resolve a wiki link',
    'Browse knowledge spaces',
    'Inspect a Base view',
    'Query Base records',
    'Check availability',
  ]) {
    expect(readOnly.content).toContain(`## ${heading}`);
    expect(complete.content).toContain(`## ${heading}`);
  }
  for (const heading of [
    'Modify an existing document',
    'Comment on a document',
    'Create a Base record',
    'Update a Base record',
    'Create records in a batch',
    'Update records in a batch',
    'Update or complete a task',
    'Update an event',
    'Cancel an event',
    'Respond to an invitation',
    'Invite event attendees',
  ]) {
    expect(readOnly.content).not.toContain(`## ${heading}`);
    expect(complete.content).toContain(`## ${heading}`);
  }
});

it('withholds Feishu mutation workflows until their read prerequisites are available', () => {
  const selection = (rawToolName: string) => ({
    pluginId: 'feishu',
    serverId: 'feishu-connection',
    rawToolName,
  });
  const writes = [
    'base_create_record',
    'base_update_record',
    'task_update',
    'calendar_update_event',
  ];
  const [writeOnly] = resolveBuiltInPluginGuides(writes.map(selection));
  const [readable] = resolveBuiltInPluginGuides(
    [...writes, 'base_list_fields', 'base_search_records', 'task_get', 'calendar_get_event'].map(
      selection,
    ),
  );
  for (const name of writes) {
    expect(writeOnly.content).not.toContain(name);
    expect(readable.content).toContain(name);
  }
});

it.each([
  ['get_document_content', 'Read a document'],
  ['search_wikiSpaces', 'Knowledge spaces'],
  ['search_files', 'Drive files'],
  ['search_messages_by_keyword', 'Search messages'],
  ['get_email_by_message_id', 'Read mail'],
  ['create_draft', 'Draft new mail'],
  ['send_draft', 'Send an existing draft'],
  ['get_report_entry_details', 'Work reports'],
  ['get_user_attendance_record', 'Attendance'],
  ['get_user_todos_in_current_org', 'Organization tasks'],
  ['list_calendar_events', 'Calendar events'],
])(
  'keeps the DingTalk %s guide without unrelated discovery, domain or send tools',
  (rawToolName, heading) => {
    const [guide] = resolveBuiltInPluginGuides([
      { pluginId: 'dingtalk', serverId: 'dingtalk-connection', rawToolName },
    ]);
    expect(guide.content).toContain(`## ${heading}`);
  },
);

it('keeps DingTalk mutation workflows out of a read-only connection', () => {
  const dingtalk = getPluginDefinition('dingtalk')!;
  const selections = Object.entries(dingtalk.tools).map(([rawToolName, effect]) => ({
    pluginId: 'dingtalk',
    serverId: 'dingtalk-connection',
    rawToolName,
    effect,
  }));
  const [readOnly] = resolveBuiltInPluginGuides(
    selections.filter(({ effect }) => effect === 'read'),
  );
  const [complete] = resolveBuiltInPluginGuides(selections);
  for (const heading of [
    'Modify a document',
    'Populate a newly created document',
    'Create table records',
    'Draft new mail',
    'Draft a reply',
    'Send an existing draft',
    'Start an approval',
    'Complete a task',
  ]) {
    expect(readOnly.content).not.toContain(`## ${heading}`);
    expect(complete.content).toContain(`## ${heading}`);
  }
  expect(readOnly.content).not.toContain('update_document');
});
