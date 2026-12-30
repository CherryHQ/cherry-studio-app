import { agentMethods, type AgentProjection } from '@cherrystudio/remote-protocol/agent';

import {
  wireAgentDetailSchema,
  wireAttentionItemSchema,
  wireFollowupItemSchema,
} from '@/backend/services/desktopConnections/remoteAgentProtocolExtensions';

import {
  createMessageViewCache,
  projectAgentDetail,
  projectAgentPage,
  projectAttentionItem,
  projectFollowupItem,
  projectMessage,
  projectModelOption,
  projectSession,
  projectSnapshot,
} from '../remoteAgentViews';

it('preserves valid avatar descriptors through the installed protocol and ignores malformed optional descriptors', () => {
  const avatar = {
    mediaType: 'image/webp',
    lightDigest: 'a'.repeat(64),
    darkDigest: 'b'.repeat(64),
  };
  const lightOnly = { mediaType: 'image/png', lightDigest: 'c'.repeat(64) };
  const validDescriptors = [avatar, lightOnly, undefined, { ...avatar, extra: true }];
  const malformedDescriptors = [
    { ...avatar, mediaType: 'image/jpeg' },
    { ...avatar, darkDigest: 'A'.repeat(64) },
    { ...avatar, lightDigest: 'abc' },
  ];
  const makeItems = (descriptors: unknown[]) =>
    descriptors.map((descriptor, index) => ({
      agentId: String(index),
      name: 'Agent',
      emoji: '🧑🏽‍💻',
      avatar: descriptor,
    }));

  const page = agentMethods['agent.agents.list'].result.parse({
    items: makeItems(validDescriptors),
    nextCursor: null,
  });
  const projected = projectAgentPage(page);
  expect(projected.items.map((agent) => agent.avatar)).toEqual([
    avatar,
    lightOnly,
    undefined,
    avatar,
  ]);
  expect(projected.items.every((agent) => agent.emoji === '🧑🏽‍💻')).toBe(true);
  expect(projectAgentPage(page, false).items.every((agent) => agent.avatar === undefined)).toBe(
    true,
  );

  for (const descriptor of malformedDescriptors) {
    expect(
      agentMethods['agent.agents.list'].result.safeParse({
        items: makeItems([descriptor]),
        nextCursor: null,
      }).success,
    ).toBe(false);
  }
  const unparsedPage = {
    items: makeItems(malformedDescriptors),
    nextCursor: null,
  } as Parameters<typeof projectAgentPage>[0];
  expect(projectAgentPage(unparsedPage).items.map((agent) => agent.avatar)).toEqual([
    undefined,
    undefined,
    undefined,
  ]);
});

it('projects optional agent, model, and session control metadata matching Desktop #30708 and ignores invalid shapes', () => {
  const agentPage = agentMethods['agent.agents.list'].result.parse({
    items: [
      {
        agentId: 'a1',
        name: 'Claude Code',
        agentType: 'local',
        presetId: 'claude',
        modelDefaultKind: 'native-default',
        permissionMode: 'acceptEdits',
        model: {
          providerId: 'local-agent:claude',
          modelId: 'sonnet',
          name: 'Claude Sonnet',
          source: 'local-native',
          iconModelId: 'claude-sonnet-4-6',
          providerIconHint: 'anthropic',
        },
      },
      {
        agentId: 'a2',
        name: 'Malformed',
        agentType: 'unknown-runtime',
        permissionMode: 'invalid-mode',
        modelDefaultKind: 123,
        model: null,
      },
    ],
    nextCursor: null,
  });

  const agents = projectAgentPage(agentPage);
  expect(agents.items[0]).toMatchObject({
    id: 'a1',
    agentType: 'local',
    presetId: 'claude',
    modelDefaultKind: 'native-default',
    permissionMode: 'acceptEdits',
    model: {
      providerId: 'local-agent:claude',
      modelId: 'sonnet',
      name: 'Claude Sonnet',
      source: 'local-native',
      iconModelId: 'claude-sonnet-4-6',
      providerIconHint: 'anthropic',
    },
  });
  expect(agents.items[1]).toEqual({
    id: 'a2',
    name: 'Malformed',
    emoji: undefined,
    model: null,
  });

  const modelPage = agentMethods['agent.models.list'].result.parse({
    items: [
      {
        providerId: 'local-agent:codex',
        providerName: 'Codex',
        modelId: 'gpt-5.4',
        name: 'GPT-5.4',
        source: 'local-native',
        iconModelId: 'gpt-5.4',
        providerIconHint: 'openai',
        effort: {
          controlId: 'codex-effort',
          defaultValue: 'medium',
          options: [
            { value: 'low', name: 'Low' },
            { value: 'medium', name: 'Medium' },
            { value: 'xhigh', name: 'Extra High' },
          ],
        },
        serviceTier: {
          default: 'standard',
          options: ['standard', 'fast'],
        },
        capabilities: ['reasoning', 'image-recognition', 'unknown-cap'],
      },
    ],
    nextCursor: null,
  });
  expect(projectModelOption(modelPage.items[0])).toEqual({
    providerId: 'local-agent:codex',
    providerName: 'Codex',
    modelId: 'gpt-5.4',
    name: 'GPT-5.4',
    source: 'local-native',
    iconModelId: 'gpt-5.4',
    providerIconHint: 'openai',
    effort: {
      controlId: 'codex-effort',
      defaultValue: 'medium',
      options: [
        { value: 'low', name: 'Low' },
        { value: 'medium', name: 'Medium' },
        { value: 'xhigh', name: 'Extra High' },
      ],
    },
    serviceTier: {
      default: 'standard',
      options: ['standard', 'fast'],
    },
    capabilities: ['reasoning', 'image-recognition'],
  });

  const session = agentMethods['agent.sessions.get'].result.parse({
    session: {
      sessionId: 's1',
      agentId: 'a1',
      workspaceId: 'w1',
      title: 'Session',
      updatedAt: '2026-12-28T00:00:00.000Z',
      historyRevision: '1',
      controls: {
        model: {
          providerId: 'local-agent:claude',
          modelId: 'sonnet',
          name: 'Claude Sonnet',
          source: 'local-native',
          iconModelId: 'claude-sonnet-4-6',
          providerIconHint: 'anthropic',
        },
        modelOverride: true,
        modelSelection: 'selectable',
        permissionMode: 'plan',
        reasoningEffort: 'high',
        serviceTier: 'fast',
        localState: 'connected',
        effort: {
          controlId: 'claude-effort',
          modelId: 'sonnet',
          currentValue: 'high',
          application: 'session',
          options: [
            { value: 'default', name: 'Default' },
            { value: 'low', name: 'Low' },
            { value: 'high', name: 'High' },
          ],
        },
        configOptions: [
          {
            type: 'boolean',
            configId: 'web-search',
            name: 'Web Search',
            currentValue: true,
            liveOnly: true,
          },
        ],
      },
    },
  }).session;

  expect(projectSession(session).controls).toEqual({
    model: {
      providerId: 'local-agent:claude',
      modelId: 'sonnet',
      name: 'Claude Sonnet',
      source: 'local-native',
      iconModelId: 'claude-sonnet-4-6',
      providerIconHint: 'anthropic',
    },
    modelOverride: true,
    modelSelection: 'selectable',
    permissionMode: 'plan',
    reasoningEffort: 'high',
    serviceTier: 'fast',
    localState: 'connected',
    effort: {
      controlId: 'claude-effort',
      modelId: 'sonnet',
      currentValue: 'high',
      application: 'session',
      options: [
        { value: 'default', name: 'Default' },
        { value: 'low', name: 'Low' },
        { value: 'high', name: 'High' },
      ],
    },
    configOptions: [
      {
        type: 'boolean',
        configId: 'web-search',
        name: 'Web Search',
        currentValue: true,
        liveOnly: true,
      },
    ],
  });

  const wireDetail = wireAgentDetailSchema.parse({
    agentId: 'a1',
    agentType: 'local',
    name: 'Claude Code',
    description: 'Local coding agent',
    model: {
      providerId: 'local-agent:claude',
      modelId: 'sonnet',
      name: 'Claude Sonnet',
      source: 'local-native',
    },
    modelDefaultKind: 'explicit',
    permission: {
      status: 'available',
      currentMode: 'acceptEdits',
      application: 'session',
      options: [
        { mode: 'default', value: 'default', name: 'Ask' },
        { mode: 'acceptEdits', value: 'acceptEdits', name: 'Accept Edits' },
        {
          mode: 'bypassPermissions',
          value: 'bypassPermissions',
          name: 'Full Access',
          requiresConfirmation: true,
        },
      ],
    },
    reasoningEffort: 'high',
    serviceTier: 'fast',
    mcps: [{ id: 'm1', name: 'GitHub', enabled: true }],
    skills: [{ id: 'sk1', name: 'Simplify', enabled: true }],
    localRuntime: {
      enabled: true,
      protocol: 'claude',
      presetId: 'claude',
      presetName: 'Claude Code',
      supportsGatewayModels: false,
    },
    updatedAt: '2026-12-28T00:00:00.000Z',
  });
  expect(projectAgentDetail(wireDetail)).toMatchObject({
    id: 'a1',
    agentType: 'local',
    presetId: 'claude',
    modelDefaultKind: 'explicit',
    permission: {
      status: 'available',
      currentMode: 'acceptEdits',
    },
    reasoningEffort: 'high',
    serviceTier: 'fast',
    mcps: [{ id: 'm1', name: 'GitHub', enabled: true }],
  });

  const managedSession = agentMethods['agent.sessions.get'].result.parse({
    session: {
      sessionId: 's-managed',
      agentId: 'a1',
      workspaceId: 'w1',
      title: 'Pinned chat',
      updatedAt: '2026-12-28T00:00:00.000Z',
      historyRevision: '1',
      pinned: true,
      completedAt: '2026-12-28T01:00:00.000Z',
      linkedSource: 'scheduled',
      lastActivityAt: '2026-12-28T02:00:00.000Z',
      deletedAt: '2026-12-28T03:00:00.000Z',
      pendingInteractionCount: 2,
      followups: {
        revision: '7',
        count: 2,
        paused: false,
        persistence: 'durable',
        canPause: true,
        canSteer: true,
      },
    },
  }).session;
  expect(projectSession(managedSession)).toMatchObject({
    id: 's-managed',
    pinned: true,
    completedAt: '2026-12-28T01:00:00.000Z',
    linkedSource: 'scheduled',
    lastActivityAt: '2026-12-28T02:00:00.000Z',
    deletedAt: '2026-12-28T03:00:00.000Z',
    pendingInteractionCount: 2,
    followups: {
      revision: '7',
      count: 2,
      paused: false,
      persistence: 'durable',
      canPause: true,
      canSteer: true,
    },
  });

  const followupItem = wireFollowupItemSchema.parse({
    followupId: 'fu-1',
    revision: '3',
    text: 'Check tests too',
    state: 'queued',
    attachments: [
      {
        attachmentId: 'att-1',
        filename: 'spec.md',
        mediaType: 'text/markdown',
      },
    ],
  });
  expect(projectFollowupItem(followupItem)).toEqual({
    followupId: 'fu-1',
    revision: '3',
    text: 'Check tests too',
    state: 'queued',
    attachments: [
      {
        attachmentId: 'att-1',
        filename: 'spec.md',
        mediaType: 'text/markdown',
      },
    ],
  });

  const attentionItem = wireAttentionItemSchema.parse({
    kind: 'interaction',
    sessionId: 's-managed',
    agentId: 'a1',
    sessionTitle: 'Pinned chat',
    updatedAt: '2026-12-28T02:00:00.000Z',
    requestedAt: '2026-12-28T02:00:00.000Z',
    interaction: {
      interactionId: 'int-1',
      revision: '1',
      executionId: 'exec-1',
      toolCallId: 'tc-1',
      status: 'pending',
      summary: 'Allow bash command',
      kind: 'decision',
      toolName: 'bash',
      inputDigest: 'a'.repeat(64),
    },
  });
  expect(projectAttentionItem(attentionItem)).toMatchObject({
    kind: 'interaction',
    sessionId: 's-managed',
    interaction: {
      id: 'int-1',
      toolName: 'bash',
      summary: 'Allow bash command',
    },
  });
});

const issueResource = () => 'opaque-resource';
const message = {
  messageId: 'm',
  revision: '1',
  role: 'assistant' as const,
  status: 'success' as const,
  partIds: ['input', 'output', 'answer'],
};
it('distinguishes completed tool arguments from a completed invocation and keeps tool failure local to the part', () => {
  const input = {
    partId: 'input',
    revision: '1',
    kind: 'tool-input' as const,
    toolName: 'read',
    toolCallId: 'call',
    content: { text: '{}' },
    state: 'completed' as const,
  };
  expect(projectMessage('s', message, [input], issueResource).parts[0]).toMatchObject({
    kind: 'tool',
    state: 'input-ready',
  });
  const projected = projectMessage(
    's',
    message,
    [
      input,
      {
        ...input,
        partId: 'output',
        kind: 'tool-output',
        state: 'failed',
        content: { text: 'missing file' },
      },
      {
        partId: 'answer',
        revision: '1',
        kind: 'text',
        content: { text: 'The file was not found.' },
        state: 'completed',
      },
    ],
    issueResource,
  );
  expect(projected.parts[0]).toMatchObject({
    kind: 'tool',
    state: 'failed',
    input: expect.any(String),
    output: expect.any(String),
  });
  expect(projected.state).toBe('success');
});

it('uses inline command inputs as previews across command tools and keeps deferred or non-command inputs out', () => {
  const baseInput = {
    partId: 'input',
    revision: '1',
    kind: 'tool-input' as const,
    state: 'completed' as const,
  };
  const view = projectMessage(
    's',
    message,
    [
      {
        ...baseInput,
        partId: 'bash-part',
        toolName: 'bash',
        toolCallId: 'command-bash',
        content: { text: JSON.stringify({ command: 'printf "hi  there"\n pwd' }) },
      },
      {
        ...baseInput,
        partId: 'pwsh-part',
        toolName: 'pwsh',
        toolCallId: 'command-pwsh',
        content: { text: JSON.stringify({ command: 'Get-Location' }) },
      },
      {
        ...baseInput,
        partId: 'exec-part',
        toolName: 'commandExecution',
        toolCallId: 'command-exec',
        content: { text: JSON.stringify({ command: 'ls -la' }) },
      },
      {
        ...baseInput,
        partId: 'read-part',
        toolName: 'read',
        toolCallId: 'read-1',
        content: { text: JSON.stringify({ command: 'ignored' }) },
      },
      {
        ...baseInput,
        partId: 'deferred',
        toolName: 'Bash',
        toolCallId: 'command-deferred',
        content: {
          ref: {
            contentId: 'c',
            revision: '1',
            byteLength: '4097',
            mediaType: 'application/json',
            sha256: '0'.repeat(64),
          },
        },
      },
    ],
    issueResource,
  );

  expect(view.parts).toEqual([
    expect.objectContaining({ callId: 'command-bash', preview: 'printf "hi  there" …' }),
    expect.objectContaining({ callId: 'command-pwsh', preview: 'Get-Location' }),
    expect.objectContaining({ callId: 'command-exec', preview: 'ls -la' }),
    expect.objectContaining({ callId: 'read-1', input: 'opaque-resource' }),
    expect.objectContaining({ callId: 'command-deferred', input: 'opaque-resource' }),
  ]);
  expect(view.parts[3]).not.toHaveProperty('preview');
  expect(view.parts[4]).not.toHaveProperty('preview');
});

it('exposes desktop data-file parts as metadata without claiming downloadable bytes', () => {
  const projected = projectMessage(
    's',
    message,
    [
      {
        partId: 'file',
        revision: '1',
        kind: 'data',
        name: 'file',
        content: { text: JSON.stringify({ filename: 'report.pdf', mediaType: 'application/pdf' }) },
      },
    ],
    issueResource,
  );
  expect(projected.parts[0]).toMatchObject({
    kind: 'file',
    name: 'report.pdf',
    mediaType: 'application/pdf',
  });
  expect(projected.parts[0]).not.toHaveProperty('url');
});

it('preserves usage and measured zero without issuing a content resource', () => {
  const usage = { totalTokens: 25, outputTokens: 0, cacheReadTokens: 10, durationMs: 200 };
  expect(projectMessage('s', { ...message, usage }, [], issueResource).usage).toEqual(usage);
  expect(projectMessage('s', message, [], issueResource).usage).toBeUndefined();
});

it('keeps the remote message model snapshot without consulting the mobile model catalog', () => {
  const model = { modelId: 'model', providerId: 'desktop-provider', name: 'Historical model' };
  expect(projectMessage('s', { ...message, model }, [], issueResource).model).toEqual(model);
  expect(projectMessage('s', message, [], issueResource).model).toBeUndefined();
});

it('reuses message views until the message or one of its parts is replaced', () => {
  const text = (partId: string, value: string) => ({
    partId,
    revision: '1',
    kind: 'text' as const,
    content: { text: value },
    state: 'streaming' as const,
  });
  const settled = { ...message, messageId: 'settled', partIds: ['a'] };
  const streaming = { ...message, messageId: 'streaming', partIds: ['b'] };
  const projection: AgentProjection = {
    cursor: { sessionId: 's', streamEpoch: 'epoch', seq: '0' },
    session: {
      sessionId: 's',
      agentId: 'a',
      workspaceId: 'w',
      title: 'Session',
      updatedAt: '2026-09-22T00:00:00.000Z',
      historyRevision: '1',
    },
    messages: { settled, streaming },
    parts: { a: text('a', 'done'), b: text('b', 'grow') },
    executions: {},
    interactions: {},
    tombstones: [],
  };
  const issue = jest.fn(issueResource);
  const views = createMessageViewCache();
  const first = projectSnapshot('scope', projection, true, issue, views).messages;
  const next = projectSnapshot(
    'scope',
    { ...projection, parts: { ...projection.parts, b: text('b', 'growing') } },
    true,
    issue,
    views,
  ).messages;
  expect(next[0]).toBe(first[0]);
  expect(next[1]).not.toBe(first[1]);
  expect(next[1].parts[0]).toMatchObject({ text: 'growing' });
});

it('reuses unchanged part views and reports each text part state while its message streams', () => {
  const answer = {
    partId: 'answer',
    revision: '1',
    kind: 'text' as const,
    content: { text: 'Reading the file.' },
    state: 'completed' as const,
  };
  const input = {
    partId: 'input',
    revision: '1',
    kind: 'tool-input' as const,
    toolName: 'read',
    toolCallId: 'call',
    content: { text: '{}' },
    state: 'completed' as const,
  };
  const tail = (text: string) => ({
    partId: 'tail',
    revision: '1',
    kind: 'text' as const,
    content: { text },
    state: 'streaming' as const,
  });
  const streaming = { ...message, status: 'pending' as const };
  const cache = createMessageViewCache().parts;
  const first = projectMessage('s', streaming, [answer, input, tail('Fo')], issueResource, cache);
  const output = { ...input, partId: 'output', kind: 'tool-output' as const };
  const next = projectMessage(
    's',
    streaming,
    [answer, input, output, tail('Found')],
    issueResource,
    cache,
  );

  expect(first.parts[0]).toMatchObject({ state: 'completed' });
  expect(first.parts[2]).toMatchObject({ state: 'streaming' });
  expect(next.parts[0]).toBe(first.parts[0]);
  expect(next.parts[1]).not.toBe(first.parts[1]);
  expect(next.parts[1]).toMatchObject({
    kind: 'tool',
    state: 'completed',
    output: expect.any(String),
  });
  expect(next.parts[2]).toMatchObject({ text: 'Found' });
  expect(
    projectMessage('s', streaming, [answer, input, output], issueResource, cache).parts[1],
  ).toBe(next.parts[1]);
});

it('projects valid session metadata and controls resiliently when sibling fields are null or forward-incompatible', () => {
  const projected = projectSession({
    sessionId: 's-resilient',
    agentId: 'a1',
    workspaceId: 'w1',
    title: 'Resilient',
    updatedAt: '2026-12-30T00:00:00.000Z',
    historyRevision: '1',
    pinned: true,
    deletedAt: null,
    linkedSource: 'future-channel-type',
    pendingInteractionCount: 2,
    controls: {
      model: { providerId: 'openai', modelId: 'gpt-5', name: 'GPT-5' },
      permissionMode: 'future-mode',
      localState: 'connected',
      configOptions: [
        { type: 'future-type', configId: 'x', name: 'Future', currentValue: 42 },
        { type: 'boolean', configId: 'web', name: 'Web', currentValue: true },
      ],
    },
  } as unknown as Parameters<typeof projectSession>[0]);

  expect(projected.pinned).toBe(true);
  expect(projected.deletedAt).toBeUndefined();
  expect(projected.linkedSource).toBeUndefined();
  expect(projected.pendingInteractionCount).toBe(2);
  expect(projected.controls).toEqual({
    model: { providerId: 'openai', modelId: 'gpt-5', name: 'GPT-5' },
    localState: 'connected',
    configOptions: [{ type: 'boolean', configId: 'web', name: 'Web', currentValue: true }],
  });
});
