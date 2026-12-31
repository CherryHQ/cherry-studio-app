import { MobileRegistryLoader } from '@/backend/data/services/mobileRegistryLoader';
import { createPresetProviderInput } from '@/backend/data/services/presetProviders';
import { previewProvider } from '@/backend/data/services/provider';
import { ModelPullError } from '@/shared/contracts/models';
import type { ServiceApproval, ServiceChoice, ServicePlan } from '@/shared/contracts/serviceSetup';
import { getActiveProfile, setActiveProfile } from '@/shared/data/activeProfile';
import type { McpServer } from '@/shared/data/types/mcpServer';
import type { PluginConnection } from '@/shared/data/types/plugin';

import { createServiceSetup } from '..';

const signal = new AbortController().signal;
const secret = 'private-canary';
const endpoint = 'https://tools.example/mcp';
const selected = { providerId: 'deepseek', modelId: 'chosen', isEnabled: true };
function fixture() {
  const presets = new MobileRegistryLoader().loadProviders();
  const preview = (id: string) =>
    previewProvider(createPresetProviderInput(presets.find((entry) => entry.id === id)!));
  let pending: ServicePlan | undefined;
  let installed = false;
  let enabled = false;
  let authorized = false;
  let model: typeof selected | undefined;
  let redirected = false;
  const connections: PluginConnection[] = [];
  const servers: McpServer[] = [];
  const addKey = jest.fn(async () => {
    authorized = true;
  });
  const pull = jest.fn(async () => ({
    status: 'changes',
    preview: {
      added: [selected, { ...selected, modelId: 'other' }],
      missing: [{ modelId: 'keep' }],
    },
  }));
  const reconcile = jest.fn(async () => {
    model = selected;
  });
  const probe = jest.fn(async () => {});
  const beginOAuth = jest.fn(async () => ({
    attemptId: secret,
    authorizationUrl: endpoint + '?state=' + secret,
    redirectUrl: 'app://callback',
  }));
  const listTools = jest.fn(async () => [{ name: secret, description: secret }]);
  const createServer = jest.fn(async (input: object) => {
    servers.push({ id: 'remote', ...input } as McpServer);
  });
  const updateServer = jest.fn();
  const enable = jest.fn(async () => {
    enabled = true;
  });
  const importPreset = jest.fn(async () => {
    installed = true;
  });
  const deps = {
    pending: (session: string, id: string) =>
      session === 'chat' && id === 'approval' ? pending : undefined,
    plugins: () => [
      { id: 'calendar', links: { website: 'https://official.example' }, authMethods: [] },
    ],
    connections: async () => connections,
    servers: { list: async () => ({ items: servers }) },
    mutations: { createServer, updateServer },
    mcp: { verifyToolAccess: probe, beginOAuth, listTools },
    providers: {
      getPresetPreview: preview,
      listCatalog: async () =>
        ['deepseek', 'openrouter', 'cherryin'].map((id) => ({ id, isInstalled: installed })),
      importPreset,
      enable,
      accounts: {
        getCapabilities: ({ id }: { id: string }) => ({
          signIn: id !== 'deepseek',
          flow: id === 'openrouter' ? 'interactive' : undefined,
        }),
      },
      getSetupStatus: async (id: string) => ({
        issue: authorized ? null : 'missing-api-key',
        hasModels: !!model,
        provider: {
          ...preview(id),
          isEnabled: enabled,
          ...(redirected ? { endpointConfigs: {} } : {}),
          apiKeys: authorized ? [{ id: secret }] : [],
        },
      }),
    },
    providerData: { update: addKey },
    modelData: { getById: async () => model },
    models: { pull, reconcile },
  };
  const setup = createServiceSetup(deps as unknown as Parameters<typeof createServiceSetup>[0]);
  const request = async (choice: ServiceChoice): Promise<ServiceApproval> => {
    pending = await setup.plan(choice, 'chat');
    return { approvalId: 'approval', plan: pending };
  };
  return {
    setup,
    request,
    servers,
    connections,
    addKey,
    probe,
    pull,
    reconcile,
    enable,
    beginOAuth,
    createServer,
    updateServer,
    importPreset,
    listTools,
    disableModel() {
      installed = true;
      model = { ...selected, isEnabled: false };
    },
    authorize() {
      authorized = true;
    },
    retarget() {
      redirected = true;
    },
    cancel() {
      pending = undefined;
    },
  };
}

const choice = { kind: 'provider', target: 'deepseek', model_id: 'chosen' } as const;

test('only the native action can supply a key, and only requested additions are applied once', async () => {
  const f = fixture();
  const approval = await f.request(choice);
  expect(await f.setup.receipt(choice, signal)).toMatchObject({ status: 'not_connected' });
  expect(f.importPreset).not.toHaveBeenCalled();
  expect(await f.setup.inspect(approval)).toMatchObject({
    type: 'provider',
    key: true,
    signIn: false,
  });
  await f.setup.configureProvider(approval, signal, secret);
  expect(f.addKey).toHaveBeenCalledWith(
    'deepseek',
    { apiKeys: [expect.objectContaining({ key: secret })] },
    expect.objectContaining({ id: 'deepseek' }),
    expect.any(Function),
  );
  expect(f.reconcile).toHaveBeenCalledWith('deepseek', { toAdd: [selected] });
  const result = await f.setup.receipt(choice, signal);
  expect(result).toMatchObject({
    status: 'configured',
    inference_tested: false,
    model_id: 'chosen',
  });
  expect(JSON.stringify([approval, result])).not.toContain(secret);
  expect(await f.setup.inspect(approval)).toEqual({ type: 'ready' });
  await f.setup.configureProvider(approval, signal, secret);
  expect(f.addKey).toHaveBeenCalledTimes(1);
  expect(f.enable).toHaveBeenCalledTimes(1);
});

test.each(['cherryin', 'openrouter'])(
  'resumes %s from persisted authorization after interruption without requesting a second grant',
  async (target) => {
    const f = fixture();
    const request = await f.request({ kind: 'provider', target });
    expect(await f.setup.inspect(request)).toMatchObject({ type: 'provider', signIn: true });
    expect(await f.setup.prepareSignIn(request, signal)).toEqual({ id: target });
    f.authorize();
    await expect(f.setup.prepareSignIn(request, signal)).rejects.toThrow();
    expect(await f.setup.inspect(request)).toMatchObject({ signIn: false, authorized: true });
    expect(f.addKey).not.toHaveBeenCalled();
  },
);

test('failed model persistence keeps verified authorization, never removes models or repeats the credential write', async () => {
  const f = fixture();
  const request = await f.request(choice);
  f.reconcile.mockRejectedValueOnce(new Error(secret));
  await expect(f.setup.configureProvider(request, signal, secret)).rejects.toThrow();
  expect(await f.setup.inspect(request)).toMatchObject({ authorized: true, key: false });
  await f.setup.configureProvider(request, signal);
  expect(f.addKey).toHaveBeenCalledTimes(1);
  expect(f.importPreset).toHaveBeenCalledTimes(1);
  expect(f.enable).toHaveBeenCalledTimes(1);
});

test('revalidates the session, target, profile, active approval, endpoint and cancellation before writes', async () => {
  const f = fixture();
  const approval = await f.request(choice);
  const original = getActiveProfile();
  try {
    setActiveProfile({ ...original, id: 'other' } as typeof original);
    await expect(f.setup.configureProvider(approval, signal, secret)).rejects.toThrow();
  } finally {
    setActiveProfile(original);
  }
  for (const patch of [{ target: 'openrouter' }, { sessionId: 'other' }, { modelId: 'other' }]) {
    await expect(
      f.setup.configureProvider(
        { ...approval, plan: { ...approval.plan, ...patch } },
        signal,
        secret,
      ),
    ).rejects.toThrow();
  }
  const abort = new AbortController();
  abort.abort();
  await expect(f.setup.configureProvider(approval, abort.signal, secret)).rejects.toThrow();
  expect(f.importPreset).not.toHaveBeenCalled();
  f.retarget();
  await expect(f.setup.configureProvider(approval, signal, secret)).rejects.toThrow();
  f.cancel();
  await expect(f.setup.inspect(approval)).rejects.toThrow();
  expect(f.addKey).not.toHaveBeenCalled();
});

test.each([
  'http://tools.example/mcp',
  'https://me:pw@tools.example/mcp',
  endpoint + '?key=secret',
  endpoint + '#token',
  'file:///mcp',
])('refuses a credential-bearing or untrusted endpoint %s', async (target) => {
  const f = fixture();
  await expect(f.request({ kind: 'mcp', target })).rejects.toThrow();
  expect(f.probe).not.toHaveBeenCalled();
});

test('does not collect a key or silently enable an explicitly disabled model', async () => {
  const f = fixture();
  f.disableModel();
  const approval = await f.request(choice);
  expect(await f.setup.inspect(approval)).toEqual({
    type: 'model-unavailable',
    reason: 'disabled',
  });
  await expect(f.setup.configureProvider(approval, signal, secret)).rejects.toThrow();
  expect(f.addKey).not.toHaveBeenCalled();
  expect(f.enable).not.toHaveBeenCalled();
  expect(f.pull).not.toHaveBeenCalled();
  expect(await f.setup.receipt(choice, signal)).toMatchObject({
    status: 'not_connected',
    reason: 'model_disabled',
  });
});

test('a successful catalog pull without the requested model offers a new selection, never a fallback model', async () => {
  const f = fixture();
  const missing = { ...choice, model_id: 'not-in-catalog' };
  const approval = await f.request(missing);
  await expect(f.setup.configureProvider(approval, signal, secret)).resolves.toBe(
    'model-unavailable',
  );
  const result = await f.setup.receipt(missing, signal);
  expect(result).toMatchObject({
    status: 'not_connected',
    reason: 'model_unavailable',
    model_id: missing.model_id,
  });
  expect(JSON.stringify(result)).not.toContain(secret);
  expect(f.reconcile).not.toHaveBeenCalled();
  expect(f.enable).not.toHaveBeenCalled();
  expect(f.addKey).toHaveBeenCalledTimes(1);
  const next = await f.request(choice);
  await f.setup.configureProvider(next, signal);
  expect(await f.setup.inspect(next)).toEqual({ type: 'ready' });
  expect(f.addKey).toHaveBeenCalledTimes(1);
});

test('uses the model list identifier once and rejects an id from another provider', async () => {
  const f = fixture();
  const qualified = { ...choice, model_id: 'deepseek::chosen' };
  const approval = await f.request(qualified);
  expect(approval.plan.modelId).toBe('chosen');
  await f.setup.configureProvider(approval, signal, secret);
  expect(f.reconcile).toHaveBeenCalledWith('deepseek', { toAdd: [selected] });
  expect(await f.setup.receipt(qualified, signal)).toMatchObject({
    status: 'configured',
    model_id: 'chosen',
  });
  await expect(f.request({ ...choice, model_id: 'other::chosen' })).rejects.toThrow();
});

test('keeps distinct MCP paths on one host separate for both authorization and saving', async () => {
  const f = fixture();
  for (const name of ['tools.example', 'tools.example (2)']) {
    f.servers.push({
      id: name,
      name,
      endpointUrl: endpoint + '/' + encodeURIComponent(name),
      origin: 'remote',
    } as McpServer);
  }
  const approval = await f.request({ kind: 'mcp', target: endpoint });
  expect(approval.plan.name).toBe('tools.example (3)');
  await f.setup.beginMcpLogin(approval, signal);
  expect(f.beginOAuth).toHaveBeenCalledWith(
    expect.objectContaining({ name: approval.plan.name, endpointUrl: endpoint }),
    expect.objectContaining({ check: expect.any(Function) }),
  );
  await f.setup.connectMcp(approval, signal);
  expect(f.createServer).toHaveBeenCalledWith(
    expect.objectContaining({ name: approval.plan.name, endpointUrl: endpoint }),
    expect.any(Function),
  );
  expect(f.updateServer).not.toHaveBeenCalled();
  expect((await f.request({ kind: 'mcp', target: endpoint })).plan.name).toBe(approval.plan.name);
});

test('private MCP input reaches only the verified endpoint, and its response cannot enter a receipt', async () => {
  const f = fixture();
  const choice = { kind: 'mcp', target: endpoint } as const;
  const approval = await f.request(choice);
  await f.setup.connectMcp(approval, signal, { type: 'bearer', value: secret });
  expect(f.probe).toHaveBeenCalledWith(
    expect.objectContaining({
      endpointUrl: endpoint,
      headers: { Authorization: 'Bearer ' + secret },
    }),
    signal,
  );
  expect(await f.setup.inspect(approval)).toEqual({ type: 'ready' });
  const result = await f.setup.receipt(choice, signal);
  expect(result).toMatchObject({ status: 'connected', tool_count: 1, binding_changed: false });
  expect(JSON.stringify([approval, result])).not.toContain(secret);
  await f.setup.connectMcp(approval, signal);
  expect(f.createServer).toHaveBeenCalledTimes(1);
});

test('a saved enabled server still offers native authentication if discovery fails', async () => {
  const f = fixture();
  f.servers.push({
    id: 'remote',
    name: 'Private',
    endpointUrl: endpoint,
    isEnabled: true,
    updatedAt: 'before',
  } as McpServer);
  const approval = await f.request({ kind: 'mcp', target: 'remote' });
  f.listTools.mockRejectedValueOnce(new Error(secret));
  expect(await f.setup.inspect(approval)).toEqual({ type: 'mcp', canAuthorize: true });
  await f.setup.connectMcp(approval, signal, { type: 'headers', value: 'X-API-Key=' + secret });
  expect(f.updateServer).toHaveBeenCalledWith(
    'remote',
    { isEnabled: true, headers: { 'X-API-Key': secret } },
    { expectedUpdatedAt: 'before', check: expect.any(Function) },
  );
  expect(f.createServer).not.toHaveBeenCalled();
});

test('cancellation during remote verification prevents saving and a changed server cannot start OAuth', async () => {
  const f = fixture();
  const first = await f.request({ kind: 'mcp', target: endpoint });
  f.probe.mockImplementationOnce(async () => {
    f.cancel();
  });
  await expect(f.setup.connectMcp(first, signal)).rejects.toThrow();
  expect(f.createServer).not.toHaveBeenCalled();
  const saved = {
    id: 'remote',
    name: 'Private',
    endpointUrl: endpoint,
    isEnabled: false,
    updatedAt: 'old',
  } as McpServer;
  f.servers.push(saved);
  const second = await f.request({ kind: 'mcp', target: saved.id });
  saved.updatedAt = 'new';
  await expect(f.setup.beginMcpLogin(second, signal)).rejects.toThrow();
  expect(f.beginOAuth).not.toHaveBeenCalled();
});

test('enabling a previously connected plugin uses its saved revision without requesting another credential', async () => {
  const f = fixture();
  f.connections.push({
    pluginId: 'calendar',
    accountLabel: secret,
    serverId: 'builtin',
    connectedAt: 'now',
  });
  f.servers.push({
    origin: 'builtin',
    builtinId: 'calendar',
    id: 'builtin',
    isEnabled: false,
    updatedAt: 'prior',
  } as McpServer);
  const approval = await f.request({ kind: 'plugin', target: 'calendar' });
  expect(await f.setup.inspect(approval)).toMatchObject({ type: 'enable-plugin' });
  await f.setup.enablePlugin(approval, signal);
  expect(f.updateServer).toHaveBeenCalledWith(
    'builtin',
    { isEnabled: true },
    { expectedUpdatedAt: 'prior', check: expect.any(Function) },
  );
  expect(f.createServer).not.toHaveBeenCalled();
});

test('plugin receipts depend on a saved, enabled connection and omit account labels and tool content', async () => {
  const f = fixture();
  const choice = { kind: 'plugin', target: 'calendar' } as const;
  const approval = await f.request(choice);
  expect(await f.setup.inspect(approval)).toMatchObject({ type: 'plugin' });
  f.connections.push({
    pluginId: 'calendar',
    accountLabel: secret,
    serverId: 'builtin',
    connectedAt: 'now',
  });
  expect(await f.setup.receipt(choice, signal)).toMatchObject({ status: 'not_connected' });
  f.servers.push({
    origin: 'builtin',
    builtinId: 'calendar',
    id: 'builtin',
    isEnabled: true,
    authorizationId: secret,
  } as McpServer);
  expect(await f.setup.inspect(approval)).toEqual({ type: 'ready' });
  const receipt = await f.setup.receipt(choice, signal);
  expect(receipt).toMatchObject({ status: 'connected', tool_count: 1 });
  expect(JSON.stringify(receipt)).not.toContain(secret);
});

test.each(['auth', 'permission'] as const)(
  'a rejected key (%s) can be corrected in the same card',
  async (reasonCode) => {
    const f = fixture();
    const approval = await f.request(choice);
    f.pull.mockRejectedValueOnce(new ModelPullError({ reasonCode }));
    await expect(f.setup.configureProvider(approval, signal, secret)).rejects.toBeInstanceOf(
      ModelPullError,
    );
    expect(f.addKey).not.toHaveBeenCalled();
    expect(await f.setup.inspect(approval)).toMatchObject({
      type: 'provider',
      key: true,
      authorized: false,
    });
    await f.setup.configureProvider(approval, signal, 'corrected');
    expect(f.addKey).toHaveBeenCalledTimes(1);
    expect(f.enable).toHaveBeenCalledTimes(1);
  },
);

test('a plugin requiring reauthorization reuses its own interactive connection flow', async () => {
  const f = fixture();
  f.connections.push({
    pluginId: 'calendar',
    serverId: 'builtin',
    connectedAt: 'now',
    accountLabel: secret,
    authorization: { status: 'needs-reauthorization', reason: 'authorization' },
  });
  const target = { kind: 'plugin', target: 'calendar' } as const;
  const approval = await f.request(target);
  expect(await f.setup.inspect(approval)).toMatchObject({ type: 'plugin' });
  expect(await f.setup.receipt(target, signal)).toMatchObject({ status: 'not_connected' });
});

test('a failed grant can renew OAuth on the same server without exposing or removing it', async () => {
  const f = fixture();
  f.servers.push({
    id: 'remote',
    name: 'Tools',
    endpointUrl: endpoint,
    isEnabled: true,
    updatedAt: 'v1',
    oauth: { authorizationId: secret },
  } as McpServer);
  const approval = await f.request({ kind: 'mcp', target: 'remote' });
  f.listTools.mockRejectedValueOnce(new Error(secret));
  expect(await f.setup.inspect(approval)).toMatchObject({ type: 'mcp', canAuthorize: true });
  await f.setup.beginMcpLogin(approval, signal);
  expect(f.beginOAuth).toHaveBeenCalledWith(
    expect.objectContaining({ serverId: 'remote', endpointUrl: endpoint }),
    { expectedUpdatedAt: 'v1', check: expect.any(Function) },
  );
  expect(f.updateServer).not.toHaveBeenCalled();
  expect(JSON.stringify(approval)).not.toContain(secret);
});

test('an interrupted catalog check leaves no invalid key and can retry the same selection', async () => {
  const f = fixture();
  const request = await f.request(choice);
  f.pull.mockRejectedValueOnce(new ModelPullError({ reasonCode: 'network' }));
  await expect(f.setup.configureProvider(request, signal, secret)).rejects.toBeInstanceOf(
    ModelPullError,
  );
  expect(f.addKey).not.toHaveBeenCalled();
  await f.setup.configureProvider(request, signal, secret);
  expect(f.addKey).toHaveBeenCalledTimes(1);
  expect(f.pull).toHaveBeenCalledTimes(2);
});

test('replacing saved MCP headers validates only the new values and refuses an intervening edit', async () => {
  const f = fixture();
  const saved = {
    id: 'remote',
    name: 'Private',
    endpointUrl: endpoint,
    headers: { Authorization: secret },
    isEnabled: true,
    disabledTools: [],
    createdAt: 'v1',
    updatedAt: 'v1',
  } satisfies McpServer;
  f.servers.push(saved);
  const request = await f.request({ kind: 'mcp', target: saved.id });
  f.listTools.mockRejectedValueOnce(new Error(secret));
  expect(await f.setup.inspect(request)).toMatchObject({
    type: 'mcp',
    renewal: 'headers',
    canAuthorize: false,
  });
  const headers = { 'X-Api-Key': 'new', 'X-Id': 'user' };
  const input = { type: 'headers', value: 'X-Api-Key=new\nX-Id=user' } as const;
  await f.setup.connectMcp(request, signal, input);
  expect(f.updateServer).toHaveBeenCalledWith(
    'remote',
    { isEnabled: true, headers: expect.any(Object) },
    expect.objectContaining({ expectedUpdatedAt: 'v1' }),
  );
  expect(JSON.stringify([request, f.probe.mock.calls, f.updateServer.mock.calls])).not.toContain(
    secret,
  );
  expect(f.probe).toHaveBeenCalledWith(expect.objectContaining({ headers }), signal);
  saved.updatedAt = 'v2';
  await expect(f.setup.connectMcp(request, signal, input)).rejects.toThrow();
  expect(f.updateServer).toHaveBeenCalledTimes(1);
});
