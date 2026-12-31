import type { FileLibraryService } from '@/backend/data/services/fileLibrary';
import type { PluginGuideSnapshot } from '@/backend/services/builtInMcp';
import { callableCloudModels } from '@/backend/services/cloud/__tests__/_cloudFixtures';
import { parseAnydocDocument } from '@/backend/services/file/readers/document/anydocParser';
import {
  AgentMessagePartSchema,
  type AgentMessageView,
  type AgentSessionView,
  type AgentSubmitMessageInput,
} from '@/shared/contracts/agent';
import {
  CLOUD_AUTO_MODEL_ID,
  CLOUD_PROVIDER_ID,
  type CloudState,
  parseCloudAutoModelPolicy,
} from '@/shared/contracts/cloud';
import type { DocumentParserMode } from '@/shared/contracts/fileAttachment';
import type { DesktopDispatchSessionRef } from '@/shared/data/types/desktopDispatchTool';
import { FileEntryIdSchema, FileEntrySchema, type FileEntryId } from '@/shared/data/types/file';
import { createUniqueModelId } from '@/shared/data/types/model';
import { MAX_DOCUMENT_ATTACHMENT_BYTES } from '@/shared/utils/fileAttachmentPolicy';

import type { ManagedFileFact, ManagedFileResolver } from '../../resources/managedFileResolver';
import {
  FakeRuntime,
  type RuntimeConversationConfiguration,
  type RuntimeMcpNamespace,
  type RuntimeModel,
  type RuntimeTool,
  type RuntimeWebTools,
} from '../../runtime';
import type {
  StoredRuntimeContextCheckpoint,
  StoredRuntimeTurnContext,
  StoredSkillActivation,
} from '../../sessionStore/AgentSessionStore';
import { createReadFileTool } from '../../tools/file/read';
import type { SystemCapabilitySource } from '../../tools/source';
import { WorkspaceFileAccess } from '../../tools/workspaceFileAccess';
import type { AgentDefinition } from '../agentDefinitions';
import type { AgentImageGenerationPlan } from '../agentImageGeneration';
import { buildAgentSystemPrompt } from '../agentSystemPrompt';
import type { AgentInferenceModelSnapshot } from '../inferenceSnapshot';
import type { SkillTurnEntry, SkillTurnScope } from '../skillScope';
import {
  loadTurnContext,
  prepareDurableTurn,
  prepareInitialTurn,
  prepareQueuedTurn,
  prepareTurn,
  type TurnPreparationDependencies,
} from '../turnPreparation';
import { toRuntimeHistory } from '../turnRuntimeInput';

const AGENT_ID = 'agent-1';
const SESSION_ID = 'session-1';
const FILE_ENTRY_ID = FileEntryIdSchema.parse('00000000-0000-7000-8000-000000000001');
const NOW = '2026-01-01T00:00:00.000Z';

const BASE_MODEL: RuntimeModel = { providerId: 'provider-1', modelId: 'model-1' };
const OVERRIDE_MODEL: RuntimeModel = { providerId: 'provider-2', modelId: 'model-2' };

const SESSION: AgentSessionView = {
  id: SESSION_ID,
  agentId: AGENT_ID,
  name: '',
  isNameManuallyEdited: false,
  forkBoundaryMessageId: null,
  forkedFromSessionId: null,
  createdAt: NOW,
  updatedAt: NOW,
};

const AGENT: AgentDefinition = {
  id: AGENT_ID,
  name: 'Planner Agent',
  instructions: 'Plan carefully.',
  mode: 'standard',
  model: BASE_MODEL,
  options: { maxOutputTokens: 512, reasoningEffort: 'low', temperature: 0.2 },
  toolApprovalMode: 'auto',
};

const EMPTY_CONTEXT: StoredRuntimeTurnContext = {
  anchorFound: true,
  hasMessages: false,
  history: [],
  referencedFileEntryIds: [],
};

const ACTIVE_CONFIGURATION: RuntimeConversationConfiguration = {
  model: BASE_MODEL,
  instructions: 'Active prompt.',
  options: {},
  tools: [],
};

jest.mock('@/backend/services/file/readers/document/anydocParser', () => ({
  ANYDOC_PARSER_VERSION: '0.4.1',
  parseAnydocDocument: jest.fn(),
}));

describe('queued turn preparation', () => {
  const skillId = '00000000-0000-4000-8000-000000000124';
  const instructions = [
    { key: `skill:${skillId}`, text: 'Use a concise outline.' },
    { key: 'workflow:plugin:notes', text: 'Review the existing outline.' },
  ];

  test.each([{ initialInstructions: undefined }, { initialInstructions: instructions }])(
    'uses the active catalog and queues plain input without loading capabilities or history (%j)',
    async ({ initialInstructions }) => {
      const harness = createHarness();
      const resolveSkills = jest.fn();
      const resolveWebTools = jest.fn();
      harness.dependencies.skills = { resolve: resolveSkills };
      harness.dependencies.webTools = resolveWebTools;
      const active = {
        ...ACTIVE_CONFIGURATION,
        tools: [harness.configuredTool],
        mcpNamespaces: [{ serverId: 'server', name: 'namespace', description: 'A server' }],
        webTools: {
          modelTools: 'preferred' as const,
          clientSearchAvailable: true,
          clientFetchAvailable: false,
        },
        initialInstructions,
      };
      const plan = await prepareQueuedTurn(
        harness.dependencies,
        textInput(),
        [],
        active,
        new AbortController().signal,
      );
      expect(plan).toMatchObject({
        tools: active.tools,
        mcpNamespaces: active.mcpNamespaces,
        webTools: active.webTools,
        hasMessages: true,
        history: [],
        runtimeContextCheckpoint: null,
        workflowInstructions: [],
        skills: { selected: [] },
      });
      for (const loader of [
        harness.getSystemTools,
        harness.resolveRuntimeTools,
        resolveWebTools,
        resolveSkills,
        harness.getLatestContextCheckpoint,
        harness.loadRuntimeTurnContext,
        harness.loadSkillActivations,
        harness.loadWorkflowLoads,
        harness.loadDispatchedDesktopSessions,
      ])
        expect(loader).not.toHaveBeenCalled();
    },
  );

  test.each([
    ['default', undefined],
    ['none', 'off'],
    [undefined, 'medium'],
  ] as const)(
    'uses active options for equivalent or omitted effort (%s/%s)',
    async (effort, activeEffort) => {
      const harness = createHarness();
      const options = { reasoningEffort: activeEffort, temperature: 0.7, maxOutputTokens: 1024 };
      const plan = await prepareQueuedTurn(
        harness.dependencies,
        { ...textInput(), reasoningEffort: effort },
        [],
        { ...ACTIVE_CONFIGURATION, options },
        new AbortController().signal,
      );
      expect(plan.agent.options).toEqual(options);
      expect(plan.inferenceSnapshot.reasoningEffort).toBe(activeEffort);
      expect(plan.inferenceSnapshot.parameters).toEqual({
        temperature: 0.7,
        maxOutputTokens: 1024,
      });
    },
  );

  test('ignores effort submitted for a different model', async () => {
    const harness = createHarness();
    const plan = await prepareQueuedTurn(
      harness.dependencies,
      {
        ...textInput(),
        reasoningEffort: 'high',
        reasoningEffortModelId: createUniqueModelId(
          OVERRIDE_MODEL.providerId,
          OVERRIDE_MODEL.modelId,
        ),
      },
      [],
      ACTIVE_CONFIGURATION,
      new AbortController().signal,
    );
    expect(plan.agent.options.reasoningEffort).toBeUndefined();
  });

  test.each<{ input: Partial<AgentSubmitMessageInput>; change: string }>([
    {
      input: { modelId: createUniqueModelId(OVERRIDE_MODEL.providerId, OVERRIDE_MODEL.modelId) },
      change: 'switching models',
    },
    {
      input: { imageGeneration: { mode: 'generate', paramValues: {} } },
      change: 'switching between chat and image generation',
    },
    { input: { reasoningEffort: 'high' }, change: 'changing reasoning effort' },
    { input: { skillAction: 'create' }, change: 'starting a Skill action' },
    { input: { skillIds: [skillId] }, change: 'loading a new Skill' },
  ])('rejects $change with a retryable busy error', async ({ input, change }) => {
    const harness = createHarness();
    const resolveSkills = jest.fn();
    harness.dependencies.skills = { resolve: resolveSkills };
    harness.dependencies.skillWorkflow = { create: jest.fn() } as unknown as NonNullable<
      typeof harness.dependencies.skillWorkflow
    >;
    await expect(
      prepareQueuedTurn(
        harness.dependencies,
        { ...textInput(), ...input },
        [],
        ACTIVE_CONFIGURATION,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({
      view: {
        code: 'SESSION_BUSY',
        retryable: true,
        message: `Wait for the current turn before ${change}.`,
      },
    });
    expect(resolveSkills).not.toHaveBeenCalled();
  });

  test('records a selected Skill only when its instructions are already loaded', async () => {
    const harness = createHarness();
    const skill = {
      id: skillId,
      name: 'outline',
      description: 'Outline a document.',
      invocation: { modelInvocable: true, userInvocable: true },
      contentHash: 'directory-sha256:abc',
      folderName: 'outline',
      files: ['SKILL.md'],
      limitations: { scripts: [], unavailableTools: [] },
    };
    const readInstructions = jest.fn(async () => instructions[0]!.text);
    harness.dependencies.skills = {
      resolve: async () => ({ entries: [skill], readInstructions, readFile: async () => null }),
    };
    const plan = await prepareQueuedTurn(
      harness.dependencies,
      { ...textInput(), skillIds: [skillId] },
      [],
      { ...ACTIVE_CONFIGURATION, initialInstructions: instructions },
      new AbortController().signal,
    );
    expect(readInstructions).toHaveBeenCalledWith(skillId);
    expect(plan.userParts[0]).toMatchObject({
      skillSelections: [
        { skillId, name: skill.name, contentHash: skill.contentHash, origin: 'explicit' },
      ],
    });
    expect(harness.loadSkillActivations).not.toHaveBeenCalled();
  });

  test('verifies current attachments and retains the active conversation’s referenced files', async () => {
    const harness = createHarness();
    const resolveAvailable = jest.spyOn(harness.files, 'resolveAvailable');
    const part = { type: 'file' as const, fileEntryId: FILE_ENTRY_ID, mediaType: 'text/plain' };
    const priorFile = '00000000-0000-7000-8000-000000000002';
    const signal = new AbortController().signal;
    const input = { ...textInput(), parts: [part] };
    const plan = await prepareQueuedTurn(
      harness.dependencies,
      input,
      [priorFile],
      ACTIVE_CONFIGURATION,
      signal,
    );
    expect(resolveAvailable.mock.calls).toEqual([[[FILE_ENTRY_ID]]]);
    expect(plan.resources.fileEntryIds).toEqual(new Set([FILE_ENTRY_ID, priorFile]));
    expect(plan.userParts).toMatchObject([
      { ...part, filename: 'notes.txt', purpose: 'input-attachment' },
    ]);
    await expect(
      prepareQueuedTurn(
        harness.dependencies,
        { ...input, parts: [{ ...part, filename: 'incorrect.txt' }] },
        [],
        ACTIVE_CONFIGURATION,
        signal,
      ),
    ).rejects.toMatchObject({ view: { code: 'ATTACHMENT_METADATA_MISMATCH' } });

    harness.getAgent.mockResolvedValue({ ...AGENT, mode: 'minimal' });
    await expect(
      prepareQueuedTurn(harness.dependencies, input, [], ACTIVE_CONFIGURATION, signal),
    ).resolves.toMatchObject({
      tools: [],
      userParts: [{ attachmentReport: { mode: 'text' } }],
    });
    const webTools = [tool('web_search', 'auto'), tool('web_fetch', 'auto')];
    await expect(
      prepareQueuedTurn(
        harness.dependencies,
        input,
        [],
        { ...ACTIVE_CONFIGURATION, tools: webTools },
        signal,
      ),
    ).resolves.toMatchObject({
      tools: webTools,
      userParts: [{ attachmentReport: { mode: 'text' } }],
    });
    await expect(
      prepareQueuedTurn(
        harness.dependencies,
        input,
        [],
        { ...ACTIVE_CONFIGURATION, tools: [harness.systemTool] },
        signal,
      ),
    ).rejects.toMatchObject({ view: { code: 'SESSION_BUSY' } });
  });

  test('minimal mode explains why an audio attachment cannot be sent', async () => {
    const harness = createHarness();
    harness.getAgent.mockResolvedValue({ ...AGENT, mode: 'minimal' });
    const mediaType = 'audio/mpeg';
    harness.files.resolveAvailable = async () =>
      new Map([[FILE_ENTRY_ID, fact(FILE_ENTRY_ID, 'recording.mp3', mediaType, 16)]]);
    const input = {
      ...textInput(),
      parts: [{ type: 'file' as const, fileEntryId: FILE_ENTRY_ID, mediaType }],
    };
    await expect(
      prepareQueuedTurn(
        harness.dependencies,
        input,
        [],
        ACTIVE_CONFIGURATION,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({
      view: {
        code: 'CAPABILITY_UNSUPPORTED',
        attachmentIssue: { code: 'audio-requires-standard', name: 'recording.mp3' },
      },
    });
  });

  test.each(['image', 'language'] as const)(
    'rejects files before resolving them if %s attachments are unsupported',
    async (kind) => {
      const harness = createHarness();
      const resolveAvailable = jest.spyOn(harness.files, 'resolveAvailable');
      const { descriptor } = harness.runtime;
      harness.dependencies.runtime = {
        descriptor: {
          ...descriptor,
          capabilities: { ...descriptor.capabilities, attachments: false },
        },
        preflightModel: (model) => harness.runtime.preflightModel(model),
      };
      await expect(
        prepareQueuedTurn(
          harness.dependencies,
          {
            ...textInput(),
            parts: [{ type: 'file', fileEntryId: FILE_ENTRY_ID, mediaType: 'text/plain' }],
          },
          [],
          { ...ACTIVE_CONFIGURATION, kind },
          new AbortController().signal,
        ),
      ).rejects.toMatchObject({
        view: {
          code: 'CAPABILITY_UNSUPPORTED',
          message: 'File attachments are not supported for this Agent.',
          attachmentIssue: { code: 'runtime-unsupported' },
        },
      });
      expect(resolveAvailable).not.toHaveBeenCalled();
    },
  );

  test('prepares an image follow-up under the active model and rejects a switch back to chat', async () => {
    const harness = createHarness();
    const settings = { mode: 'generate' as const, paramValues: {} };
    const prepare = jest.fn(async (): Promise<AgentImageGenerationPlan | null> => ({
      settings,
      execute: async () => [],
    }));
    harness.dependencies.imageGeneration = { prepare };
    const active = { ...ACTIVE_CONFIGURATION, kind: 'image' as const };
    const signal = new AbortController().signal;
    const plan = await prepareQueuedTurn(
      harness.dependencies,
      { ...textInput(), imageGeneration: settings },
      [],
      active,
      signal,
    );
    expect(prepare).toHaveBeenCalledWith(
      expect.objectContaining({ model: active.model, settings, signal }),
    );
    expect(plan).toMatchObject({
      agent: { model: active.model, options: active.options },
      inferenceSnapshot: { imageGeneration: settings },
      modelPreflight: null,
      hasMessages: true,
      history: [],
      tools: [],
    });
    expect(harness.preflightModel).not.toHaveBeenCalled();
    prepare.mockResolvedValue(null);
    await expect(
      prepareQueuedTurn(harness.dependencies, textInput(), [], active, signal),
    ).rejects.toMatchObject({
      view: {
        code: 'SESSION_BUSY',
        retryable: true,
        message: 'Wait for the current turn before switching between chat and image generation.',
      },
    });
  });
});

describe('turn preparation', () => {
  test('falls back after a conversation pick is withdrawn and ignores its model-specific effort', async () => {
    const harness = createHarness();
    const oldModelId = createUniqueModelId(OVERRIDE_MODEL.providerId, OVERRIDE_MODEL.modelId);
    const defaultModelId = createUniqueModelId(BASE_MODEL.providerId, BASE_MODEL.modelId);
    // A sync committed after the Session read but before the Agent read.
    harness.getSession.mockResolvedValue({ ...SESSION, model: oldModelId });
    harness.getAgent.mockResolvedValue({ ...AGENT, allowedModelIds: [defaultModelId] });
    const signal = new AbortController().signal;
    const input = {
      ...textInput(),
      reasoningEffort: 'high',
      reasoningEffortModelId: oldModelId,
    } as const;

    const plan = await prepareTurn(harness.dependencies, input, signal);
    expect(plan.inferenceSnapshot.model.uniqueModelId).toBe(defaultModelId);
    expect(plan.inferenceSnapshot.reasoningEffort).toBe(AGENT.options.reasoningEffort);
    await expect(
      prepareTurn(harness.dependencies, { ...input, modelId: oldModelId }, signal),
    ).rejects.toMatchObject({ view: { code: 'CAPABILITY_UNSUPPORTED' } });
  });

  test.each(['existing', 'initial', 'durable'] as const)(
    'standard %s chat remains available without function calling or tool discovery',
    async (kind) => {
      const harness = createHarness();
      harness.preflightModel.mockResolvedValue({
        contextWindow: 128_000,
        inputModalities: ['text'],
        maxInputTokens: 120_000,
        maxOutputTokens: 8_000,
        supportsTools: false,
      });
      const unavailable = async (): Promise<never> => {
        throw new Error('Tools unavailable');
      };
      harness.dependencies.skills = { resolve: jest.fn(unavailable) };
      harness.dependencies.skillWorkflow = {
        search: unavailable,
        searchSkillsSh: unavailable,
        getBuiltInOffer: unavailable,
        readCachedCherryinCatalog: unavailable,
        refreshCherryinCatalog: unavailable,
        getCherryin: unavailable,
        readCachedPopular: unavailable,
        refreshPopular: unavailable,
        resolve: unavailable,
        inspect: unavailable,
        install: unavailable,
        update: unavailable,
        create: unavailable,
        previewAdaptation: unavailable,
        adapt: unavailable,
        uninstall: unavailable,
        subscribeChanges: () => () => undefined,
      };
      harness.getSystemTools.mockImplementation(unavailable);
      harness.resolveRuntimeTools.mockImplementation(unavailable);
      const signal = new AbortController().signal;
      const input = textInput();
      const plan =
        kind === 'initial'
          ? await prepareInitialTurn(harness.dependencies, { ...input, agentId: AGENT_ID }, signal)
          : kind === 'durable'
            ? await prepareDurableTurn(harness.dependencies, input, [], signal)
            : await prepareTurn(harness.dependencies, input, signal);
      expect(plan.inputParts).toEqual(input.parts);
      expect(plan.tools).toEqual([]);
      expect(plan.pluginGuides).toEqual([]);
      expect(plan.skills.scope.entries).toEqual([]);
      expect(harness.getSystemTools).not.toHaveBeenCalled();
      expect(harness.resolveRuntimeTools).not.toHaveBeenCalled();
      expect(harness.dependencies.skills.resolve).not.toHaveBeenCalled();
    },
  );

  test('rejects explicit Skill installation for a model without function calling', async () => {
    const harness = createHarness();
    harness.preflightModel.mockResolvedValue({
      contextWindow: 128_000,
      inputModalities: ['text'],
      maxInputTokens: 120_000,
      maxOutputTokens: 8_000,
      supportsTools: false,
    });
    await expect(
      prepareTurn(
        harness.dependencies,
        { ...textInput(), skillAction: 'find-and-install' },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ view: { code: 'CAPABILITY_UNSUPPORTED' } });
  });
  test.each(['existing', 'initial', 'durable'] as const)(
    'minimal %s turns preserve native web policy without function calling or tool discovery',
    async (kind) => {
      const harness = createHarness();
      const getWebTools = jest.fn();
      harness.dependencies.systemCapabilities.getWebTools = getWebTools;
      const policy: RuntimeWebTools = {
        modelTools: 'preferred',
        clientSearchAvailable: true,
        clientFetchAvailable: true,
      };
      harness.dependencies.webTools = async () => policy;
      const resolveSkills = jest.fn(async () => {
        throw new Error('Skills unavailable');
      });
      harness.dependencies.skills = { resolve: resolveSkills };
      harness.getAgent.mockResolvedValue({ ...AGENT, mode: 'minimal' });
      harness.getSystemTools.mockRejectedValue(new Error('Tools unavailable'));
      harness.resolveRuntimeTools.mockRejectedValue(new Error('Plugin connection unavailable'));
      harness.preflightModel.mockResolvedValue({
        contextWindow: 128_000,
        inputModalities: ['text', 'image'],
        maxInputTokens: 120_000,
        maxOutputTokens: 8_000,
        supportsTools: false,
      });
      const signal = new AbortController().signal;
      const input = textInput();
      const plan =
        kind === 'initial'
          ? await prepareInitialTurn(harness.dependencies, { ...input, agentId: AGENT_ID }, signal)
          : kind === 'durable'
            ? await prepareDurableTurn(harness.dependencies, input, [], signal)
            : await prepareTurn(harness.dependencies, input, signal);

      expect(plan.tools).toEqual([]);
      expect(plan.webTools).toBe(policy);
      expect(plan.mcpNamespaces).toEqual([]);
      expect(getWebTools).not.toHaveBeenCalled();
      expect(plan.pluginGuides).toEqual([]);
      expect(plan.toolDiscoveryWarnings).toEqual([]);
      expect(plan.inferenceSnapshot.tools).toEqual([]);
      expect(harness.getSystemTools).not.toHaveBeenCalled();
      expect(harness.resolveRuntimeTools).not.toHaveBeenCalled();
      expect(resolveSkills).not.toHaveBeenCalled();
      expect(harness.loadSkillActivations).not.toHaveBeenCalled();
      expect(plan.skills.scope.entries).toEqual([]);
    },
  );

  test.each([
    { skillIds: ['00000000-0000-4000-8000-000000000124'] },
    { skillAction: 'find-and-install' as const },
    { skillAction: 'create' as const },
  ])('minimal mode rejects explicit Skill input %j', async (selection) => {
    const harness = createHarness();
    harness.getAgent.mockResolvedValue({ ...AGENT, mode: 'minimal' });
    await expect(
      prepareTurn(
        harness.dependencies,
        { ...textInput(), ...selection },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ view: { code: 'CAPABILITY_UNSUPPORTED' } });
    expect(harness.getSystemTools).not.toHaveBeenCalled();
    expect(harness.resolveRuntimeTools).not.toHaveBeenCalled();
  });

  test('minimal mode accepts direct images and sends OCR text to a model without vision', async () => {
    const harness = createHarness();
    harness.getAgent.mockResolvedValue({ ...AGENT, mode: 'minimal' });
    harness.files.resolveAvailable = async () =>
      new Map([[FILE_ENTRY_ID, fact(FILE_ENTRY_ID, 'photo.png', 'image/png', 3)]]);
    const input = {
      ...textInput(),
      parts: [{ type: 'file' as const, fileEntryId: FILE_ENTRY_ID, mediaType: 'image/png' }],
    };
    const plan = await prepareTurn(harness.dependencies, input, new AbortController().signal);
    expect(plan.userParts).toEqual([
      expect.objectContaining({
        type: 'file',
        attachmentReport: { mode: 'image', sourceTruncated: false, requestTruncated: false },
      }),
    ]);
    expect(plan.tools).toEqual([]);

    harness.preflightModel.mockResolvedValue({
      contextWindow: 128_000,
      inputModalities: ['text'],
      maxInputTokens: 120_000,
      maxOutputTokens: 8_000,
      supportsTools: false,
    });
    harness.files.readImageText = jest.fn(async () => ({ text: 'Total: 42', truncated: false }));
    const ocr = await prepareTurn(harness.dependencies, input, new AbortController().signal);
    expect(ocr.userParts).toEqual([
      expect.objectContaining({
        type: 'file',
        attachmentReport: expect.objectContaining({
          mode: 'image-text',
          parser: 'native-image-ocr',
        }),
      }),
    ]);
  });

  test('standard mode keeps a managed reference alongside readable files and replays it without reading the binary', async () => {
    const harness = createHarness();
    const archive = fact(FILE_ENTRY_ID, 'archive.zip', 'application/zip', 80 * 1024 * 1024);
    const notes = fact('00000000-0000-7000-8000-000000000002', 'notes.txt', 'text/plain', 5);
    const files = [archive, notes];
    harness.files.resolveAvailable = async () =>
      new Map(files.map((file) => [file.fileEntryId, file]));
    const readBytes = jest.fn(async () => new TextEncoder().encode('hello'));
    harness.files.readAsBytes = readBytes;
    const signal = new AbortController().signal;
    const plan = await prepareTurn(
      harness.dependencies,
      {
        ...textInput(),
        parts: files.map(({ fileEntryId, mediaType }) => ({
          type: 'file',
          fileEntryId,
          mediaType,
        })),
      },
      signal,
    );

    expect(plan.resources.fileEntryIds.has(archive.fileEntryId)).toBe(true);
    const reference = plan.runtimeContentAttachments.get(archive.fileEntryId);
    expect(reference).toMatchObject({
      type: 'text-attachment',
      fileEntryId: archive.fileEntryId,
      name: archive.name,
      mediaType: archive.mediaType,
      trust: 'untrusted-user-content',
      text: expect.stringContaining('File reference only'),
    });
    expect(reference).not.toHaveProperty('inlinePdf');
    expect(plan.runtimeContentAttachments.get(notes.fileEntryId)).toMatchObject({ text: 'hello' });
    expect(readBytes).toHaveBeenCalledTimes(1);
    expect(readBytes).toHaveBeenCalledWith(notes, signal);
    const stored = AgentMessagePartSchema.parse(plan.userParts[0]);
    expect(stored).toMatchObject({
      type: 'file',
      fileEntryId: archive.fileEntryId,
      purpose: 'input-attachment',
      attachmentReport: { mode: 'reference' },
    });

    harness.loadRuntimeTurnContext.mockResolvedValue({
      anchorFound: true,
      hasMessages: true,
      history: [{ ...textMessage('old-input', 'old-turn'), parts: [stored] }],
      referencedFileEntryIds: [archive.fileEntryId],
    });
    const next = await prepareTurn(harness.dependencies, textInput(), signal);
    expect(
      toRuntimeHistory(next.history, next.runtimeContentAttachments)[0]?.messages[0]?.parts,
    ).toEqual([reference]);
    expect(readBytes).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['app.log', 'text/plain', 'scan_text'],
    ['orders.csv', 'text/csv', 'query_data'],
    ['orders.sqlite', 'application/octet-stream', 'query_data'],
    ['orders.db', 'application/vnd.sqlite3', 'query_data'],
    ['bundle.zip', 'application/zip', 'read_archive'],
  ])('guides large %s references only to available tools', async (name, mediaType, expected) => {
    const harness = createHarness();
    const file = fact(FILE_ENTRY_ID, name, mediaType, 8 * 1024 * 1024);
    harness.files.resolveAvailable = async () => new Map([[FILE_ENTRY_ID, file]]);
    harness.getSystemTools.mockResolvedValue([
      tool('read_file', 'auto'),
      { ...tool(expected, 'auto'), deferred: true },
    ]);
    const input = {
      ...textInput(),
      parts: [{ type: 'file' as const, fileEntryId: FILE_ENTRY_ID, mediaType }],
    };
    const signal = new AbortController().signal;
    const plan = await prepareTurn(harness.dependencies, input, signal);
    const attachment = plan.runtimeContentAttachments.get(FILE_ENTRY_ID);
    expect(attachment).toMatchObject({ text: expect.stringContaining(expected) });
    expect(attachment).toMatchObject({ text: expect.not.stringContaining('read_file') });
    harness.getSystemTools.mockResolvedValue([tool(expected, 'deny')]);
    const denied = await prepareTurn(harness.dependencies, input, signal);
    expect(denied.runtimeContentAttachments.get(FILE_ENTRY_ID)).toMatchObject({
      text: expect.not.stringContaining(expected),
    });
    expect(harness.files.readAsBytes).not.toHaveBeenCalled();
  });

  test.each([
    [MAX_DOCUMENT_ATTACHMENT_BYTES, 'auto', expect.stringMatching(/query_data.*"sqlite"/)],
    [MAX_DOCUMENT_ATTACHMENT_BYTES + 1, 'auto', expect.stringContaining('MiB SQLite limit')],
    [1024, 'deny', expect.not.stringContaining('query_data')],
  ] as const)(
    'SQLite guidance respects size %i and query permission %s',
    async (size, approval, expectedText) => {
      const harness = createHarness();
      const file = fact(FILE_ENTRY_ID, 'orders.sqlite3', 'application/octet-stream', size);
      harness.files.resolveAvailable = async () => new Map([[FILE_ENTRY_ID, file]]);
      harness.getSystemTools.mockResolvedValue([
        tool('query_data', approval),
        tool('read_file', 'auto'),
        tool('scan_text', 'auto'),
      ]);
      const plan = await prepareTurn(
        harness.dependencies,
        {
          ...textInput(),
          parts: [{ type: 'file', fileEntryId: FILE_ENTRY_ID, mediaType: file.mediaType }],
        },
        new AbortController().signal,
      );
      const part = plan.runtimeContentAttachments.get(FILE_ENTRY_ID);
      expect(part).toMatchObject({ text: expectedText });
      expect(part).toMatchObject({ text: expect.not.stringMatching(/read_file|scan_text/) });
      expect(harness.files.readAsBytes).not.toHaveBeenCalled();
    },
  );

  test('the tool can continue beyond the sent excerpt without another read until the revision changes', async () => {
    const harness = createHarness();
    const body = new TextEncoder().encode('x'.repeat(200_000) + '\ntail');
    const source = { ...fact(FILE_ENTRY_ID, 'large.txt', 'text/plain', body.length), revision: 1 };
    harness.files.resolveAvailable = async () => new Map([[FILE_ENTRY_ID, source]]);
    const read = jest.fn(async () => body);
    harness.files.readAsBytes = read;
    harness.getSystemTools.mockImplementation(async ({ resources, readContent }) => [
      createReadFileTool(harness.files, resources, 'anydoc', undefined, true, readContent),
    ]);
    const signal = new AbortController().signal;
    const plan = await prepareTurn(
      harness.dependencies,
      {
        ...textInput(),
        parts: [{ type: 'file', fileEntryId: FILE_ENTRY_ID, mediaType: source.mediaType }],
      },
      signal,
    );
    expect(plan.runtimeContentAttachments.get(FILE_ENTRY_ID)).toMatchObject({ truncated: true });
    const secondLine = () =>
      plan.tools[0]!.execute({
        input: { file_entry_id: FILE_ENTRY_ID, start_line: 2 },
        signal,
        toolCallId: 'read-' + source.revision,
        turnId: 'turn-1',
      });
    expect((await secondLine()).value).toMatchObject({ text: 'tail', revision: 1 });
    expect(read).toHaveBeenCalledTimes(1);
    source.revision++;
    read.mockResolvedValueOnce(new TextEncoder().encode('first\nupdated'));
    expect((await secondLine()).value).toMatchObject({ text: 'updated', revision: 2 });
  });

  test('a standard-mode tool can read an unclassified text file on demand', async () => {
    const harness = createHarness();
    const file = fact(FILE_ENTRY_ID, 'settings.custom', 'application/octet-stream', 26);
    harness.files.resolveAvailable = async () => new Map([[FILE_ENTRY_ID, file]]);
    harness.getSystemTools.mockImplementation(async ({ resources }) => [
      createReadFileTool(harness.files, resources),
    ]);
    const signal = new AbortController().signal;
    const plan = await prepareTurn(
      harness.dependencies,
      {
        ...textInput(),
        parts: [{ type: 'file', fileEntryId: FILE_ENTRY_ID, mediaType: file.mediaType }],
      },
      signal,
    );
    expect(harness.files.readAsBytes).not.toHaveBeenCalled();
    const result = await plan.tools[0]!.execute({
      input: { file_entry_id: FILE_ENTRY_ID },
      signal,
      toolCallId: 'read-1',
      turnId: 'turn-1',
    });
    expect(result.value).toMatchObject({ status: 'ok', text: 'trusted only as user input' });
  });

  test('minimal mode sends text files without discovering tools', async () => {
    const harness = createHarness();
    harness.getAgent.mockResolvedValue({ ...AGENT, mode: 'minimal' });
    const plan = await prepareTurn(
      harness.dependencies,
      {
        ...textInput(),
        parts: [{ type: 'file', fileEntryId: FILE_ENTRY_ID, mediaType: 'text/plain' }],
      },
      new AbortController().signal,
    );
    expect(plan.runtimeContentAttachments.get(FILE_ENTRY_ID)).toMatchObject({
      type: 'text-attachment',
      attachmentReport: { mode: 'text' },
    });
    expect(plan.tools).toEqual([]);
    expect(harness.getSystemTools).not.toHaveBeenCalled();
    expect(harness.resolveRuntimeTools).not.toHaveBeenCalled();
  });

  test.each([
    ['minimal', true, 100, true],
    ['minimal', false, 100, false],
    ['minimal', true, 3 * 1024 * 1024, false],
    ['standard', true, 100, false],
  ] as const)(
    '%s prepares PDF content with native capability %s and size %s (inline: %s)',
    async (mode, supportsInlinePdf, size, inlinePdf) => {
      const harness = createHarness();
      harness.getAgent.mockResolvedValue({ ...AGENT, mode });
      harness.preflightModel.mockResolvedValue({
        ...(await harness.runtime.preflightModel(BASE_MODEL)),
        supportsInlinePdf,
      });
      const mediaType = 'application/pdf';
      harness.files.resolveAvailable = async () =>
        new Map([[FILE_ENTRY_ID, fact(FILE_ENTRY_ID, 'scan.pdf', mediaType, size)]]);
      const readDocumentText = jest.fn(async () => ({ text: 'Parsed PDF', truncated: false }));
      harness.files.readDocumentText = readDocumentText;
      harness.dependencies.documentParserMode = () => 'builtin';
      const plan = await prepareDurableTurn(
        harness.dependencies,
        {
          ...textInput(),
          parts: [{ type: 'file', fileEntryId: FILE_ENTRY_ID, mediaType }],
        },
        [],
        new AbortController().signal,
      );
      const attachment = plan.runtimeContentAttachments.get(FILE_ENTRY_ID);
      if (inlinePdf) {
        expect(attachment).toMatchObject({ type: 'text-attachment', inlinePdf: true });
        expect(readDocumentText).not.toHaveBeenCalled();
      } else {
        expect(attachment).toMatchObject({ type: 'text-attachment', text: 'Parsed PDF' });
        expect(readDocumentText).toHaveBeenCalledTimes(1);
      }
      expect(plan.userParts[0]).toMatchObject({
        attachmentReport: { mode: inlinePdf ? 'provider-document' : 'document-text' },
      });
      if (mode === 'minimal') {
        expect(plan.tools).toEqual([]);
        expect(harness.getSystemTools).not.toHaveBeenCalled();
      } else {
        expect(plan.tools.map((tool) => tool.providerName)).toContain('system_tool');
      }
    },
  );

  test('a document that needs a file-reading tool fails before sending in minimal mode', async () => {
    const harness = createHarness();
    harness.getAgent.mockResolvedValue({ ...AGENT, mode: 'minimal' });
    const mediaType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    harness.files.resolveAvailable = async () =>
      new Map([[FILE_ENTRY_ID, fact(FILE_ENTRY_ID, 'large.docx', mediaType, 16)]]);
    jest.mocked(parseAnydocDocument).mockResolvedValue({
      status: 'ok',
      ir: { content: 'x'.repeat(210_000) },
      assets: [],
      warnings: [],
    });
    await expect(
      prepareDurableTurn(
        harness.dependencies,
        {
          ...textInput(),
          parts: [{ type: 'file', fileEntryId: FILE_ENTRY_ID, mediaType }],
        },
        [],
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({
      view: { attachmentIssue: { code: 'context', name: 'large.docx' } },
    });
  });

  test('minimal mode rejects explicit image generation before preparing it', async () => {
    const harness = createHarness();
    harness.getAgent.mockResolvedValue({ ...AGENT, mode: 'minimal' });
    const prepare = jest.fn(async () => null);
    harness.dependencies.imageGeneration = { prepare };
    await expect(
      prepareTurn(
        harness.dependencies,
        { ...textInput(), imageGeneration: { mode: 'generate', paramValues: {} } },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ view: { code: 'CAPABILITY_UNSUPPORTED' } });
    expect(prepare).not.toHaveBeenCalled();
  });

  test('minimal mode rejects implicit image generation from a selected image model', async () => {
    const harness = createHarness();
    harness.getAgent.mockResolvedValue({ ...AGENT, mode: 'minimal' });
    const execute = jest.fn(async () => []);
    harness.dependencies.imageGeneration = {
      prepare: async () => ({ settings: { mode: 'generate', paramValues: {} }, execute }),
    };
    await expect(
      prepareTurn(harness.dependencies, textInput(), new AbortController().signal),
    ).rejects.toMatchObject({ view: { code: 'CAPABILITY_UNSUPPORTED' } });
    expect(execute).not.toHaveBeenCalled();
  });

  test('parallel replies reject an implicit image plan before executing it', async () => {
    const harness = createHarness();
    const execute = jest.fn(async () => []);
    harness.dependencies.imageGeneration = {
      prepare: async () => ({ settings: { mode: 'generate', paramValues: {} }, execute }),
    };
    await expect(
      prepareDurableTurn(harness.dependencies, textInput(), [], new AbortController().signal, {
        readOnlyTools: true,
      }),
    ).rejects.toMatchObject({ view: { code: 'CAPABILITY_UNSUPPORTED' } });
    expect(execute).not.toHaveBeenCalled();
  });

  test.each(['auto', 'default'] as const)(
    'parallel replies keep only reads, with connected reads under the %s approval mode',
    async (toolApprovalMode) => {
      const harness = createHarness();
      harness.getAgent.mockResolvedValueOnce({ ...AGENT, toolApprovalMode });
      const mcp = (name: string, effect?: RuntimeTool['effect']): RuntimeTool => ({
        ...tool(name, 'ask'),
        ref: { source: 'mcp', serverId: 'server-1', rawToolName: name },
        ...(effect ? { effect } : {}),
      });
      harness.getSystemTools.mockResolvedValueOnce([
        { ...tool('builtin_read', 'auto'), effect: 'read' },
        { ...tool('ssh_read_file', 'auto'), effect: 'read' },
        { ...tool('ssh_list_files', 'auto'), effect: 'read' },
        { ...tool('builtin_gated_read', 'ask'), effect: 'read', autoApprovalEligible: false },
        { ...tool('builtin_write', 'auto'), effect: 'write' },
      ]);
      harness.resolveRuntimeTools.mockResolvedValueOnce({
        tools: [mcp('search', 'read'), mcp('lookup'), mcp('plugin_write', 'write')],
        pluginGuides: [],
      });

      const plan = await prepareDurableTurn(
        harness.dependencies,
        textInput(),
        [],
        new AbortController().signal,
        { readOnlyTools: true },
      );

      // Unknown and write effects stay out; a read asks only when the Agent's mode says so.
      expect(plan.tools.map((entry) => [entry.providerName, entry.approval])).toEqual([
        ['builtin_read', 'auto'],
        ['search', toolApprovalMode === 'auto' ? 'auto' : 'ask'],
        ['load_workflow', 'auto'],
      ]);
    },
  );

  test.each(['existing', 'initial'] as const)(
    'freezes the parser before %s preparation yields and shares it with read_file',
    async (kind) => {
      const harness = createHarness();
      let mode: DocumentParserMode = 'anydoc';
      harness.dependencies.documentParserMode = () => mode;
      const mediaType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      const document = fact(FILE_ENTRY_ID, 'report.docx', mediaType, 3);
      harness.files.resolveAvailable = async () => new Map([[FILE_ENTRY_ID, document]]);
      harness.files.readDocumentText = async () => ({ text: 'built-in result', truncated: false });
      const ir = { unknownFutureField: { text: '原始结果🍒' } };
      jest
        .mocked(parseAnydocDocument)
        .mockClear()
        .mockResolvedValue({ status: 'ok', ir, assets: [], warnings: ['unchanged'] });
      harness.getAgent.mockImplementationOnce(async () => {
        mode = 'builtin';
        return AGENT;
      });
      harness.getSystemTools.mockImplementation(async (input) => [
        createReadFileTool(
          harness.files,
          input.resources,
          input.documentParserMode,
          undefined,
          true,
          input.readContent,
        ),
      ]);
      const parts = [{ type: 'file' as const, fileEntryId: FILE_ENTRY_ID, mediaType }];
      const plan =
        kind === 'initial'
          ? await prepareInitialTurn(
              harness.dependencies,
              {
                agentId: AGENT_ID,
                sessionId: SESSION_ID,
                userMessageId: 'user-1',
                assistantMessageId: 'assistant-1',
                parts,
              },
              new AbortController().signal,
            )
          : await prepareTurn(
              harness.dependencies,
              {
                sessionId: SESSION_ID,
                userMessageId: 'user-1',
                assistantMessageId: 'assistant-1',
                parts,
              },
              new AbortController().signal,
            );
      expect(mode).toBe('builtin');
      expect(plan.documentParserMode).toBe('anydoc');
      expect(plan.runtimeContentAttachments.get(FILE_ENTRY_ID)).toMatchObject({
        type: 'document-attachment',
        document: { result: { ir } },
      });
      expect(plan.userParts[0]).toMatchObject({
        attachmentReport: { mode: 'document-ir', parser: 'anydoc', delivery: 'complete' },
      });
      expect(JSON.stringify(plan.userParts)).not.toContain('原始结果');
      const read = await plan.tools[0]!.execute({
        input: { file_entry_id: FILE_ENTRY_ID },
        signal: new AbortController().signal,
        toolCallId: 'read-1',
        turnId: 'turn-1',
      });
      expect(read.value).toMatchObject({
        parser: 'anydoc',
        format: 'json-fragment',
        text: JSON.stringify(ir),
      });
      expect(parseAnydocDocument).toHaveBeenCalledTimes(1);

      const history = [{ ...textMessage('old-input', 'old-turn'), parts: plan.userParts }];
      const originalHistory = JSON.parse(JSON.stringify(history));
      harness.loadRuntimeTurnContext.mockResolvedValue({
        anchorFound: true,
        hasMessages: true,
        history,
        referencedFileEntryIds: [FILE_ENTRY_ID],
      });
      const next = await prepareTurn(
        harness.dependencies,
        textInput(),
        new AbortController().signal,
      );
      expect(next.documentParserMode).toBe('builtin');
      expect(next.runtimeContentAttachments.get(FILE_ENTRY_ID)).toMatchObject({
        type: 'text-attachment',
        text: 'built-in result',
      });
      expect(
        toRuntimeHistory(next.history, next.runtimeContentAttachments)[0]?.messages[0]?.parts,
      ).toEqual([
        expect.objectContaining({
          type: 'text-attachment',
          text: 'built-in result',
          attachmentReport: expect.objectContaining({ parser: 'builtin' }),
        }),
      ]);
      expect(history).toEqual(originalHistory);
      expect(history[0]?.parts[0]).toMatchObject({ attachmentReport: { parser: 'anydoc' } });
      expect(
        (
          await next.tools[0]!.execute({
            input: { file_entry_id: FILE_ENTRY_ID },
            signal: new AbortController().signal,
            toolCallId: 'read-2',
            turnId: 'turn-1',
          })
        ).value,
      ).toMatchObject({ parser: 'builtin', text: 'built-in result' });
    },
  );
  test('prepares a Draft first turn without reading a durable Session', async () => {
    const harness = createHarness();

    const plan = await prepareInitialTurn(
      harness.dependencies,
      {
        agentId: AGENT_ID,
        sessionId: SESSION_ID,
        userMessageId: 'user-1',
        assistantMessageId: 'assistant-1',
        parts: [{ text: 'Hello.', type: 'text' }],
      },
      new AbortController().signal,
    );

    expect(plan.hasMessages).toBe(false);
    expect(plan.history).toEqual([]);
    expect(harness.getSession).not.toHaveBeenCalled();
    expect(harness.getLatestContextCheckpoint).not.toHaveBeenCalled();
    expect(harness.loadRuntimeTurnContext).not.toHaveBeenCalled();
  });

  test.each(['default', 'none', 'auto', 'xhigh', 'max'] as const)(
    'preserves the explicit %s reasoning selection over the agent default',
    async (reasoningEffort) => {
      const harness = createHarness();
      const plan = await prepareTurn(
        harness.dependencies,
        {
          ...textInput(),
          reasoningEffort,
        },
        new AbortController().signal,
      );
      expect(plan.agent.options.reasoningEffort).toBe(reasoningEffort);
      expect(AGENT.options.reasoningEffort).toBe('low');
    },
  );

  test.each(['turn', 'session', 'agent'] as const)(
    'tracks %s model provenance even when every level selects the same model',
    async (modelSource) => {
      const modelId = createUniqueModelId(BASE_MODEL.providerId, BASE_MODEL.modelId);
      const harness = createHarness();
      if (modelSource !== 'agent')
        harness.getSession.mockResolvedValue({ ...SESSION, model: modelId });
      const plan = await prepareTurn(
        harness.dependencies,
        { ...textInput(), ...(modelSource === 'turn' ? { modelId } : {}) },
        new AbortController().signal,
      );
      expect(harness.getSystemTools).toHaveBeenCalledWith(
        expect.objectContaining({ model: BASE_MODEL, modelSource }),
      );
      expect(plan.modelSource).toBe(modelSource);
      await prepareDurableTurn(
        harness.dependencies,
        { ...textInput(), modelId },
        [],
        new AbortController().signal,
        { modelSource: plan.modelSource },
        null,
        { recovering: true },
      );
      expect(harness.getSystemTools).toHaveBeenLastCalledWith(
        expect.objectContaining({ modelSource }),
      );
    },
  );

  test('builds a canonical turn plan from frozen model, tool, and attachment facts', async () => {
    const harness = createHarness();
    const input: AgentSubmitMessageInput = {
      sessionId: SESSION_ID,
      userMessageId: 'user-1',
      assistantMessageId: 'assistant-1',
      parts: [
        { type: 'text', text: 'Review this file.' },
        {
          type: 'file',
          fileEntryId: FILE_ENTRY_ID,
          mediaType: 'text/plain',
        },
      ],
      modelId: createUniqueModelId(OVERRIDE_MODEL.providerId, OVERRIDE_MODEL.modelId),
      reasoningEffort: 'default',
    };

    const plan = await prepareTurn(harness.dependencies, input, new AbortController().signal);

    expect(harness.getSystemTools).toHaveBeenCalledWith({
      workspaceTargets: new Map(),
      workspaceFolderId: null,
      sessionId: SESSION_ID,
      agentId: AGENT.id,
      approvedOperationReads: plan.approvedOperationReads,
      approvedLibraryReads: plan.approvedLibraryReads,
      askUser: harness.askUser,
      model: OVERRIDE_MODEL,
      modelSource: 'turn',
      acceptsImages: true,
      resources: plan.resources,
      dispatchedDesktopSessions: [],
      documentParserMode: 'anydoc',
      readContent: expect.objectContaining({ documentParserMode: 'anydoc' }),
      resolveUsageAttribution: plan.usageAttribution.resolve,
    });
    expect(plan.approvedOperationReads).toBeInstanceOf(Map);
    expect(plan.approvedLibraryReads).toBeInstanceOf(Set);
    // Tools read the attribution when they run; the Host binds the message after reservation.
    expect(plan.usageAttribution.resolve()).toEqual({
      source: { type: 'agent', id: AGENT_ID, name: AGENT.name, icon: null },
      messageRef: null,
    });
    const messageRef = { kind: 'agent-session' as const, id: 'assistant-1' };
    plan.usageAttribution.bindMessage(messageRef);
    messageRef.id = 'changed-after-binding';
    const resolvedAttribution = plan.usageAttribution.resolve();
    expect(resolvedAttribution.messageRef).toEqual({
      kind: 'agent-session',
      id: 'assistant-1',
    });
    // Failed writes need not throw in Expo's non-strict test transform.
    expect(Reflect.set(resolvedAttribution.source!, 'name', 'Changed by a tool')).toBe(false);
    expect(Reflect.set(resolvedAttribution.messageRef!, 'id', 'changed-by-a-tool')).toBe(false);
    expect(plan.usageAttribution.resolve()).toEqual({
      source: { type: 'agent', id: AGENT_ID, name: AGENT.name, icon: null },
      messageRef: { kind: 'agent-session', id: 'assistant-1' },
    });
    expect(() =>
      plan.usageAttribution.bindMessage({ kind: 'agent-session', id: 'assistant-2' }),
    ).toThrow('already bound');
    expect(harness.resolveRuntimeTools).toHaveBeenCalledWith(
      AGENT_ID,
      expect.any(Function),
      expect.any(AbortSignal),
      null,
    );
    expect(harness.resolveInferenceModel).toHaveBeenCalledWith(OVERRIDE_MODEL);
    expect(harness.preflightModel).toHaveBeenCalledWith(OVERRIDE_MODEL);

    expect(plan.agent).toEqual({
      ...AGENT,
      model: OVERRIDE_MODEL,
      options: { maxOutputTokens: 512, reasoningEffort: 'default', temperature: 0.2 },
    });
    expect(plan.inputParts).toEqual([
      { type: 'text', text: 'Review this file.' },
      {
        type: 'file',
        fileEntryId: FILE_ENTRY_ID,
        mediaType: 'text/plain',
        filename: 'notes.txt',
      },
    ]);
    expect(plan.userParts).toEqual([
      { id: 'input-0', type: 'text', text: 'Review this file.', state: 'done' },
      {
        id: 'input-1',
        type: 'file',
        fileEntryId: FILE_ENTRY_ID,
        mediaType: 'text/plain',
        filename: 'notes.txt',
        purpose: 'input-attachment',
        attachmentReport: {
          mode: 'text',
          sourceTruncated: false,
          requestTruncated: false,
          includedCharacters: expect.any(Number),
        },
      },
    ]);
    expect(plan.runtimeContentAttachments.get(FILE_ENTRY_ID)).toEqual({
      attachmentReport: {
        mode: 'text',
        sourceTruncated: false,
        requestTruncated: false,
        includedCharacters: expect.any(Number),
      },
      fileEntryId: FILE_ENTRY_ID,
      type: 'text-attachment',
      mediaType: 'text/plain',
      name: 'notes.txt',
      text: 'trusted only as user input',
      truncated: false,
      trust: 'untrusted-user-content',
    });
    expect(plan.tools.map((tool) => tool.approval)).toEqual(['auto', 'deny', 'auto']);
    expect(harness.systemTool.approval).toBe('ask');
    expect(harness.configuredTool.approval).toBe('deny');
    expect(plan.inferenceSnapshot).toMatchObject({
      version: 1,
      model: {
        uniqueModelId: createUniqueModelId(OVERRIDE_MODEL.providerId, OVERRIDE_MODEL.modelId),
      },
      parameters: { maxOutputTokens: 512, temperature: 0.2 },
      tools: [{ approval: 'auto' }, { approval: 'deny' }, { approval: 'auto' }],
    });
    expect(plan.hasMessages).toBe(false);
    expect(plan.runtimeContextCheckpoint).toBeNull();
  });

  test('keeps an auto-ineligible ask unchanged under the auto approval mode', async () => {
    const harness = createHarness();
    harness.getSystemTools.mockResolvedValueOnce([
      { ...harness.systemTool, autoApprovalEligible: false },
    ]);

    const plan = await prepareTurn(harness.dependencies, textInput(), new AbortController().signal);

    // The Agent runs in auto mode, but a consent-bearing ask must survive it.
    expect(plan.tools.map((tool) => tool.approval)).toEqual(['ask', 'deny', 'auto']);
  });

  test('only hints at selecting a local project on supported, interactive turns without a folder', async () => {
    const h = createHarness();
    const supported = jest.fn(() => true);
    h.dependencies.systemCapabilities.supportsWorkspace = supported;
    const prepare = (scope = {}) =>
      prepareTurn(h.dependencies, textInput(), new AbortController().signal, undefined, scope);
    expect((await prepare()).canSelectWorkspace).toBe(true);
    expect((await prepare({ workspaceFolderId: 'folder' })).canSelectWorkspace).toBeUndefined();
    expect((await prepare({ readOnlyTools: true })).canSelectWorkspace).toBeUndefined();
    expect(supported).toHaveBeenCalledTimes(1);
    supported.mockReturnValue(false);
    expect((await prepare()).canSelectWorkspace).toBeUndefined();
  });

  test('tool availability is independent of the spelling or language of a request', async () => {
    const harness = createHarness();
    const catalog = [
      { ...tool('browser_open', 'ask'), deferred: false, autoApprovalEligible: true },
      { ...tool('browser_use', 'auto'), deferred: true },
      { ...tool('browser_capture', 'deny'), deferred: true },
      tool('read_file', 'auto'),
    ];
    harness.getSystemTools.mockResolvedValue(catalog);
    for (const text of ['请帮我浏览这个页面', 'Explain browser_open', 'Read a document']) {
      const plan = await prepareTurn(
        harness.dependencies,
        { ...textInput(), parts: [{ type: 'text', text }] },
        new AbortController().signal,
      );
      expect(plan.tools).toEqual(
        expect.arrayContaining([
          { ...catalog[0], approval: 'auto' },
          ...catalog.slice(1, 3),
          { ...catalog[3], deferred: true },
        ]),
      );
    }
  });

  test('withholds ask_user_question only under the auto approval mode', async () => {
    const question = tool('ask_user_question', 'auto');
    const prepare = async (toolApprovalMode: AgentDefinition['toolApprovalMode']) => {
      const harness = createHarness();
      harness.getSystemTools.mockResolvedValueOnce([question, harness.systemTool]);
      harness.getAgent.mockResolvedValueOnce({ ...AGENT, toolApprovalMode });
      const plan = await prepareTurn(
        harness.dependencies,
        textInput(),
        new AbortController().signal,
      );
      return plan.tools.map((entry) => entry.providerName);
    };

    // Auto mode never blocks on the user, so missing decisions go into the reply.
    expect(await prepare('auto')).toEqual(['system_tool', 'configured_tool', 'load_workflow']);
    expect(await prepare('default')).toEqual([
      'ask_user_question',
      'system_tool',
      'configured_tool',
      'load_workflow',
    ]);
  });

  test.each(['existing', 'initial'] as const)(
    '%s messages preserve explicit plugin intent without restricting the tool snapshot',
    async (kind) => {
      const harness = createHarness();
      harness.getSystemTools.mockResolvedValue([]);
      const prepare = (input: AgentSubmitMessageInput) =>
        kind === 'initial'
          ? prepareInitialTurn(
              harness.dependencies,
              {
                ...input,
                agentId: AGENT_ID,
              },
              new AbortController().signal,
            )
          : prepareTurn(harness.dependencies, input, new AbortController().signal);

      const pluginReferences = [
        { type: 'plugin' as const, pluginId: 'feishu', label: '飞书', offset: 0 },
      ];
      const sshReferences = [{ type: 'ssh' as const, label: 'SSH · guoxu', offset: 8 }];
      const selected = await prepare({
        ...textInput(),
        parts: [
          { type: 'text', text: '飞书 查找文档 SSH · guoxu', pluginReferences, sshReferences },
        ],
      });
      const unselected = await prepare(textInput());
      expect(selected.tools).toEqual([
        harness.configuredTool,
        expect.objectContaining({ providerName: 'load_workflow' }),
      ]);
      expect(selected.inferenceSnapshot.tools).toHaveLength(2);
      expect(unselected.tools.map((t) => t.providerName)).toEqual(
        selected.tools.map((t) => t.providerName),
      );
      expect(unselected.inferenceSnapshot.tools).toEqual(selected.inferenceSnapshot.tools);
      expect(selected.agent).toEqual(AGENT);
      expect(selected.userParts).toEqual([
        {
          id: 'input-0',
          type: 'text',
          text: '飞书 查找文档 SSH · guoxu',
          pluginReferences,
          sshReferences,
          state: 'done',
        },
      ]);
    },
  );

  test('gates plugin tools behind their guide and restores guides loaded in earlier turns', async () => {
    const harness = createHarness();
    const pluginTool: RuntimeTool = {
      ...harness.configuredTool,
      ref: { source: 'mcp', serverId: 'feishu-1', rawToolName: 'fetch-doc' },
      providerName: 'mcp_feishu_fetch_doc',
    };
    harness.resolveRuntimeTools.mockResolvedValue({
      tools: [pluginTool],
      pluginGuides: [
        { pluginId: 'feishu', serverId: 'feishu-1', revision: 5, content: 'Read before edits.' },
      ],
    });
    harness.loadWorkflowLoads.mockResolvedValue(['plugin:feishu-1', 'plugin:removed']);
    const plan = await prepareTurn(harness.dependencies, textInput(), new AbortController().signal);

    expect(plan.tools.map((tool) => [tool.providerName, tool.requiredInstructions?.key])).toEqual([
      ['system_tool', undefined],
      ['mcp_feishu_fetch_doc', 'workflow:plugin:feishu-1'],
      ['load_workflow', undefined],
    ]);
    expect(plan.workflowInstructions).toEqual([
      { key: 'workflow:plugin:feishu-1', text: expect.stringContaining('Read before edits.') },
    ]);
    expect(harness.loadWorkflowLoads).toHaveBeenCalledWith(SESSION_ID, undefined);
  });

  test('restores dispatch receipts at the selected branch boundary for a turn', async () => {
    const harness = createHarness();
    const receipt = { connectionId: 'desktop', sessionId: 'remote' };
    harness.loadDispatchedDesktopSessions.mockResolvedValueOnce([receipt]);
    await prepareTurn(harness.dependencies, textInput(), new AbortController().signal, undefined, {
      through: 'branch-anchor',
    });
    expect(harness.loadDispatchedDesktopSessions).toHaveBeenCalledWith(SESSION_ID, 'branch-anchor');
    expect(harness.getSystemTools).toHaveBeenCalledWith(
      expect.objectContaining({ dispatchedDesktopSessions: [receipt] }),
    );
  });

  test.each(['preferred', 'fallback', 'disabled'] as const)(
    'freezes the same web policy in standard and minimal mode (%s)',
    async (modelTools) => {
      const harness = createHarness();
      const policy: RuntimeWebTools = {
        modelTools,
        clientSearchAvailable: true,
        clientFetchAvailable: false,
      };
      harness.dependencies.webTools = async () => policy;
      const signal = new AbortController().signal;

      const standard = await prepareTurn(harness.dependencies, textInput(), signal);
      harness.getAgent.mockResolvedValue({ ...AGENT, mode: 'minimal' });
      const minimal = await prepareTurn(harness.dependencies, textInput(), signal);
      expect(standard.webTools).toBe(policy);
      expect(minimal.webTools).toBe(standard.webTools);
    },
  );

  test.each(['existing', 'initial', 'durable'] as const)(
    'mounts only the web catalog for a minimal %s turn',
    async (kind) => {
      const harness = createHarness();
      harness.getAgent.mockResolvedValue({ ...AGENT, mode: 'minimal' });
      const web = [tool('web_search', 'auto'), tool('web_fetch', 'auto')];
      const getWebTools = jest.fn(async () => web);
      const resolveSkills = jest.fn();
      harness.dependencies.systemCapabilities.getWebTools = getWebTools;
      harness.dependencies.skills = { resolve: resolveSkills };
      const signal = new AbortController().signal;
      const input = textInput();
      const plan =
        kind === 'initial'
          ? await prepareInitialTurn(harness.dependencies, { ...input, agentId: AGENT_ID }, signal)
          : kind === 'durable'
            ? await prepareDurableTurn(harness.dependencies, input, [], signal)
            : await prepareTurn(harness.dependencies, input, signal);

      expect(plan.tools).toEqual(web);
      expect(plan.mcpNamespaces).toEqual([]);
      expect(plan.pluginGuides).toEqual([]);
      expect(plan.workflowInstructions).toEqual([]);
      expect(plan.skills).toMatchObject({ selected: [], scope: { entries: [] } });
      expect(getWebTools).toHaveBeenCalledTimes(1);
      expect(getWebTools).toHaveBeenCalledWith({ model: BASE_MODEL, resources: plan.resources });
      expect(harness.getSystemTools).not.toHaveBeenCalled();
      expect(harness.resolveRuntimeTools).not.toHaveBeenCalled();
      expect(resolveSkills).not.toHaveBeenCalled();
      expect(harness.loadSkillActivations).not.toHaveBeenCalled();
    },
  );

  test.each(['auto', 'default'] as const)(
    'minimal mode applies the %s approval mode and parallel read-only scope',
    async (toolApprovalMode) => {
      const harness = createHarness();
      harness.getAgent.mockResolvedValue({ ...AGENT, mode: 'minimal', toolApprovalMode });
      const search: RuntimeTool = {
        ...tool('web_search', 'ask'),
        effect: 'read',
        autoApprovalEligible: true,
      };
      const fetch: RuntimeTool = { ...tool('web_fetch', 'auto'), effect: 'write' };
      harness.dependencies.systemCapabilities.getWebTools = async () => [search, fetch];
      const parallel = await prepareDurableTurn(
        harness.dependencies,
        textInput(),
        [],
        new AbortController().signal,
        { readOnlyTools: true },
      );

      const plan = await prepareTurn(
        harness.dependencies,
        textInput(),
        new AbortController().signal,
      );
      expect(plan.tools).toEqual([
        { ...search, approval: toolApprovalMode === 'auto' ? 'auto' : 'ask' },
        fetch,
      ]);
      expect(parallel.tools).toEqual(
        toolApprovalMode === 'auto' ? [{ ...search, approval: 'auto' }] : [],
      );
    },
  );

  test('minimal mode records transient web discovery failures and retains the web policy', async () => {
    const harness = createHarness();
    harness.getAgent.mockResolvedValue({ ...AGENT, mode: 'minimal' });
    const policy: RuntimeWebTools = {
      modelTools: 'preferred',
      clientSearchAvailable: true,
      clientFetchAvailable: true,
    };
    harness.dependencies.webTools = async () => policy;
    harness.dependencies.systemCapabilities.getWebTools = async () => {
      throw new Error('Web catalog unavailable');
    };

    const plan = await prepareTurn(harness.dependencies, textInput(), new AbortController().signal);
    expect(plan.tools).toEqual([]);
    expect(plan.webTools).toBe(policy);
    expect(plan.toolDiscoveryFailures).toMatchObject({ systemCapabilitiesAll: true });
  });

  test('minimal mode propagates cancellation during web discovery', async () => {
    const harness = createHarness();
    harness.getAgent.mockResolvedValue({ ...AGENT, mode: 'minimal' });
    const controller = new AbortController();
    const reason = new Error('Turn cancelled');
    harness.dependencies.systemCapabilities.getWebTools = async () => {
      controller.abort(reason);
      throw reason;
    };
    await expect(prepareTurn(harness.dependencies, textInput(), controller.signal)).rejects.toBe(
      reason,
    );
  });

  test('queues a minimal turn with the active web tools and policy', async () => {
    const harness = createHarness();
    harness.getAgent.mockResolvedValue({ ...AGENT, mode: 'minimal' });
    const getWebTools = jest.fn();
    const resolveWebTools = jest.fn();
    harness.dependencies.systemCapabilities.getWebTools = getWebTools;
    harness.dependencies.webTools = resolveWebTools;
    const configuration: RuntimeConversationConfiguration = {
      ...ACTIVE_CONFIGURATION,
      tools: [tool('web_search', 'auto'), tool('web_fetch', 'auto')],
      webTools: {
        modelTools: 'preferred',
        clientSearchAvailable: true,
        clientFetchAvailable: true,
      },
    };
    const plan = await prepareQueuedTurn(
      harness.dependencies,
      textInput(),
      [],
      configuration,
      new AbortController().signal,
    );
    expect(plan.tools).toBe(configuration.tools);
    expect(plan.webTools).toBe(configuration.webTools);
    expect(getWebTools).not.toHaveBeenCalled();
    expect(resolveWebTools).not.toHaveBeenCalled();
  });

  test.each(['preferred', 'fallback', 'disabled'] as const)(
    'pure mode keeps native web policy (%s), disables external web services, and skips all tool discovery',
    async (modelTools) => {
      const harness = createHarness();
      const getWebTools = jest.fn(async () => [tool('web_search', 'auto')]);
      const resolveSkills = jest.fn();
      harness.dependencies.systemCapabilities.getWebTools = getWebTools;
      harness.dependencies.skills = { resolve: resolveSkills };
      harness.dependencies.webTools = async () => ({
        modelTools,
        clientSearchAvailable: true,
        clientFetchAvailable: true,
      });
      harness.getAgent.mockResolvedValue({ ...AGENT, mode: 'pure' });

      const plan = await prepareTurn(
        harness.dependencies,
        textInput(),
        new AbortController().signal,
      );
      expect(plan.tools).toEqual([]);
      expect(plan.webTools).toEqual({
        modelTools,
        clientSearchAvailable: false,
        clientFetchAvailable: false,
      });
      expect(plan.mcpNamespaces).toEqual([]);
      expect(plan.pluginGuides).toEqual([]);
      expect(plan.skills.scope.entries).toEqual([]);
      expect(plan.subagents).toBeUndefined();
      expect(getWebTools).not.toHaveBeenCalled();
      expect(harness.getSystemTools).not.toHaveBeenCalled();
      expect(harness.resolveRuntimeTools).not.toHaveBeenCalled();
      expect(resolveSkills).not.toHaveBeenCalled();
    },
  );

  test('pure mode rejects Skills, image generation, and mid-turn mode switches across pure boundaries', async () => {
    const harness = createHarness();
    harness.getAgent.mockResolvedValue({ ...AGENT, mode: 'pure' });
    const signal = new AbortController().signal;

    await expect(
      prepareTurn(
        harness.dependencies,
        { ...textInput(), skillIds: ['00000000-0000-4000-8000-000000000124'] },
        signal,
      ),
    ).rejects.toMatchObject({ view: { code: 'CAPABILITY_UNSUPPORTED' } });

    await expect(
      prepareTurn(
        harness.dependencies,
        { ...textInput(), imageGeneration: { mode: 'generate', paramValues: {} } },
        signal,
      ),
    ).rejects.toMatchObject({ view: { code: 'CAPABILITY_UNSUPPORTED' } });

    await expect(
      prepareQueuedTurn(harness.dependencies, textInput(), [], ACTIVE_CONFIGURATION, signal),
    ).rejects.toMatchObject({ view: { code: 'SESSION_BUSY' } });

    const pureConfiguration: RuntimeConversationConfiguration = {
      ...ACTIVE_CONFIGURATION,
      promptMode: 'raw',
      instructions: AGENT.instructions,
      tools: [],
      webTools: {
        modelTools: 'preferred',
        clientSearchAvailable: false,
        clientFetchAvailable: false,
      },
    };
    const queued = await prepareQueuedTurn(
      harness.dependencies,
      textInput(),
      [],
      pureConfiguration,
      signal,
    );
    expect(queued.tools).toEqual([]);
    expect(queued.webTools).toBe(pureConfiguration.webTools);

    harness.getAgent.mockResolvedValue({ ...AGENT, mode: 'pure', instructions: 'Updated prompt.' });
    await expect(
      prepareQueuedTurn(harness.dependencies, textInput(), [], pureConfiguration, signal),
    ).rejects.toMatchObject({ view: { code: 'SESSION_BUSY' } });

    harness.getAgent.mockResolvedValue({ ...AGENT, mode: 'standard' });
    await expect(
      prepareQueuedTurn(harness.dependencies, textInput(), [], pureConfiguration, signal),
    ).rejects.toMatchObject({ view: { code: 'SESSION_BUSY' } });
  });

  test('returning to a mode reuses its previous checkpoint and ignores usage measured in the other mode', async () => {
    const harness = createHarness();
    const checkpoint = { version: 1 as const, anchorTurnId: 'previous', payload: 'managed' };
    harness.getLatestContextCheckpoint
      .mockResolvedValueOnce({
        assistantMessageId: 'new',
        checkpoint: { ...checkpoint, anchorTurnId: 'other', payload: 'raw' },
      })
      .mockResolvedValueOnce({ assistantMessageId: 'old', checkpoint });
    harness.dependencies.runtime.isContextCheckpointCompatible = (saved, mode) =>
      saved.payload === mode;
    harness.dependencies.runtime.projectContextSummary = (saved) => ({
      ...saved,
      replayFromUserMessageId: 'question',
      payload: 'summary',
    });
    harness.dependencies.store.hasTextOnlyPrefix = async () => true;
    const { signal } = new AbortController();
    const result = await loadTurnContext(
      harness.dependencies,
      SESSION_ID,
      signal,
      'retry',
      'branch',
    );
    expect(result.runtimeContextCheckpoint).toEqual(checkpoint);
    expect(result.contextTokensStale).toBe(true);
    expect(harness.getLatestContextCheckpoint).toHaveBeenCalledWith(
      SESSION_ID,
      'retry',
      'branch',
      signal,
      {
        beforeAssistantMessageId: 'new',
        promptMode: 'managed',
        nativeSinceUserMessageId: 'question',
      },
    );
    expect(harness.loadRuntimeTurnContext).toHaveBeenCalledWith(SESSION_ID, 'previous', 'branch');
  });

  test.each([true, false])(
    'cross-mode recovery requires a verified text prefix (%s)',
    async (textOnly) => {
      const harness = createHarness();
      const saved = { version: 1 as const, anchorTurnId: 'last', payload: 'managed history' };
      const summary = { ...saved, payload: 'summary', replayFromUserMessageId: 'keep' };
      harness.getLatestContextCheckpoint.mockResolvedValueOnce({
        assistantMessageId: 'answer',
        checkpoint: saved,
      });
      harness.dependencies.runtime.isContextCheckpointCompatible = () => false;
      harness.dependencies.runtime.projectContextSummary = (_checkpoint, mode) =>
        mode === 'raw' ? summary : null;
      harness.dependencies.store.hasTextOnlyPrefix = async (session, from) =>
        textOnly && session === SESSION_ID && from === 'keep';
      const { signal } = new AbortController();
      const result = await loadTurnContext(
        harness.dependencies,
        SESSION_ID,
        signal,
        undefined,
        'branch',
        { promptMode: 'raw' },
      );
      expect(result.runtimeContextCheckpoint).toEqual(textOnly ? summary : null);
      expect(result.contextTokensStale).toBe(true);
      if (textOnly) {
        expect(harness.loadRuntimeTurnContext).toHaveBeenCalledWith(SESSION_ID, 'last', 'branch', {
          signal,
          replayFromUserMessageId: 'keep',
        });
      } else {
        expect(harness.loadRuntimeTurnContext).toHaveBeenCalledWith(SESSION_ID, null, 'branch');
      }
    },
  );

  test('pure mode ignores an incompatible managed checkpoint and replays full history cleanly', async () => {
    const harness = createHarness();
    const signal = new AbortController().signal;
    const managedCheckpoint = {
      version: 1 as const,
      anchorTurnId: 'turn-1',
      payload: { kind: 'pi-durable-context-v1', messages: [] },
    };
    harness.getAgent.mockResolvedValue({ ...AGENT, mode: 'pure' });
    harness.getLatestContextCheckpoint.mockResolvedValue({
      assistantMessageId: 'assistant-1',
      checkpoint: managedCheckpoint,
    });
    harness.dependencies.runtime = {
      ...harness.dependencies.runtime,
      isContextCheckpointCompatible: (_checkpoint, promptMode) => promptMode === 'managed',
    };

    const plan = await prepareTurn(harness.dependencies, textInput(), signal);

    expect(harness.loadRuntimeTurnContext).toHaveBeenCalledWith(SESSION_ID, null, undefined);
    expect(plan.runtimeContextCheckpoint).toBeNull();
    expect(plan.contextTokensStale).toBe(true);
  });

  test('stops at session admission when the session does not exist', async () => {
    const harness = createHarness();
    harness.getSession.mockResolvedValueOnce(null);

    await expect(
      prepareTurn(harness.dependencies, textInput(), new AbortController().signal),
    ).rejects.toMatchObject({ view: { code: 'SESSION_NOT_FOUND' } });

    expect(harness.getAgent).not.toHaveBeenCalled();
    expect(harness.getLatestContextCheckpoint).not.toHaveBeenCalled();
  });

  test('discovers system and configured tools concurrently with independent fallback', async () => {
    const harness = createHarness();
    const system = Promise.withResolvers<never>();
    const started = Promise.withResolvers<void>();
    harness.getSystemTools.mockImplementationOnce(async () => {
      started.resolve();
      return system.promise;
    });
    const plan = prepareTurn(harness.dependencies, textInput(), new AbortController().signal);
    await started.promise;
    expect(harness.resolveRuntimeTools).toHaveBeenCalledTimes(1);
    system.reject(new Error('unavailable'));
    expect((await plan).tools.map((t) => t.providerName)).toEqual([
      'configured_tool',
      'load_workflow',
    ]);
  });

  test('fails closed when configured tool bindings cannot be resolved', async () => {
    const harness = createHarness();
    harness.resolveRuntimeTools.mockRejectedValueOnce(new Error('private MCP failure'));

    await expect(
      prepareTurn(harness.dependencies, textInput(), new AbortController().signal),
    ).rejects.toMatchObject({
      view: {
        code: 'EXECUTION_UNAVAILABLE',
        message: 'The configured Agent tools are unavailable.',
      },
    });

    expect(harness.resolveInferenceModel).not.toHaveBeenCalled();
    expect(harness.preflightModel).toHaveBeenCalledWith(BASE_MODEL);
  });

  test('retains discovery failures for the current turn while keeping other capabilities usable', async () => {
    const harness = createHarness();
    harness.resolveRuntimeTools.mockImplementationOnce(async (_agentId, onUnavailable) => {
      onUnavailable?.('Feishu document tools could not be loaded (network).');
      return { tools: [], pluginGuides: [] };
    });
    const plan = await prepareTurn(harness.dependencies, textInput(), new AbortController().signal);
    expect(plan.tools.map((t) => t.providerName)).toEqual(['system_tool', 'load_workflow']);
    expect(plan.toolDiscoveryWarnings).toEqual([
      'Feishu document tools could not be loaded (network).',
    ]);
    const next = await prepareTurn(harness.dependencies, textInput(), new AbortController().signal);
    expect(next.toolDiscoveryWarnings).toEqual([]);
  });

  test('replays full history when a valid checkpoint anchor is no longer present', async () => {
    const harness = createHarness();
    const checkpoint = {
      version: 1 as const,
      anchorTurnId: 'turn-anchor',
      payload: { summary: 'Earlier context.' },
    };
    const history = [textMessage('message-after-anchor', 'turn-later')];
    harness.getLatestContextCheckpoint.mockResolvedValueOnce({
      assistantMessageId: 'assistant-anchor',
      checkpoint,
    });
    harness.loadRuntimeTurnContext.mockResolvedValueOnce({
      anchorFound: false,
      hasMessages: true,
      history,
      referencedFileEntryIds: [],
    });

    const plan = await prepareTurn(harness.dependencies, textInput(), new AbortController().signal);

    expect(harness.loadRuntimeTurnContext).toHaveBeenCalledWith(
      SESSION_ID,
      'turn-anchor',
      undefined,
    );
    expect(plan.runtimeContextCheckpoint).toBeNull();
    expect(plan.history).toEqual(history);
    expect(plan.hasMessages).toBe(true);
  });
});

describe('Skill turn preparation', () => {
  const skillId = '00000000-0000-4000-8000-000000000123';
  const activation = {
    skillId,
    name: 'notes',
    contentHash: 'accepted',
    origin: 'automatic' as const,
  };
  const scope: SkillTurnScope = {
    entries: [
      {
        id: skillId,
        name: 'notes',
        description: 'Take notes',
        contentHash: 'accepted',
        folderName: 'notes',
        files: ['SKILL.md'],
        invocation: { modelInvocable: true, userInvocable: true },
        limitations: { scripts: [], unavailableTools: [] },
      },
    ],
    readInstructions: async () => 'Use a concise outline.',
    readFile: async () => null,
  };

  function suggestionHarness(
    name = 'cherry-office',
    choice = 'enable',
    text = '',
    skipped = false,
  ) {
    const harness = createHarness();
    const id = '00000000-0000-4000-8000-000000000321';
    const entry = {
      ...scope.entries[0],
      id,
      name,
      folderName: name,
      files: ['SKILL.md', 'references/presentation.md'],
    };
    const enabled = jest.fn(async () => true);
    const claim = jest.fn(async () => true);
    const getBuiltInOffer = jest.fn(async (_agentId: string, requested: string) =>
      requested === name
        ? {
            id,
            name,
            claim,
            instructionLength: async () => 24,
            contentHash: entry.contentHash,
            checkLibrary: true,
            enable: enabled,
          }
        : null,
    );
    const ask = jest.fn(async () => ({
      answers: [{ questionId: name, selectedOptionIds: skipped ? [] : [choice], text, skipped }],
    }));
    harness.dependencies.askUser = ask;
    harness.dependencies.appLanguage = () => 'zh-CN';
    harness.dependencies.skillWorkflow = { getBuiltInOffer } as unknown as NonNullable<
      typeof harness.dependencies.skillWorkflow
    >;
    harness.dependencies.skills = {
      resolve: async () =>
        !enabled.mock.calls.length
          ? scope
          : {
              entries: [entry, ...scope.entries],
              readInstructions: async () =>
                name === 'cherry-html'
                  ? 'Design a standalone HTML file.'
                  : 'Design an editable deck.',
              readFile: async () => new TextEncoder().encode('Chart example'),
            },
    };
    harness.getSystemTools.mockResolvedValue(
      [
        'run_office_script',
        'create_presentation',
        'create_document',
        'create_workbook',
        'read_office_content',
        'inspect_office_file',
        'edit_document',
      ].map((name) => ({ ...tool(name, 'auto'), deferred: true })),
    );
    const signal = new AbortController().signal;
    const call = { turnId: 'turn', toolCallId: 'read', signal, input: { skill_id: id } };
    const prepare = (message = 'Continue.') =>
      prepareTurn(
        harness.dependencies,
        { ...textInput(), parts: [{ type: 'text', text: message }] },
        signal,
      );
    return { ...harness, ask, enabled, id, claim, getBuiltInOffer, call, prepare };
  }

  test('only deferred Office authoring tools advertise the offer, outside the initial prompt', async () => {
    const h = suggestionHarness();
    const plan = await h.prepare();
    expect(h.claim).not.toHaveBeenCalled();
    const advertising = plan.tools.filter((tool) => tool.description.includes(h.id));
    expect(advertising.map((tool) => tool.providerName)).toEqual([
      'run_office_script',
      'create_presentation',
      'create_document',
      'create_workbook',
    ]);
    for (const tool of advertising) {
      expect(tool.deferred).toBe(true);
      expect(tool.description).toContain('list_installed_skills');
      expect(tool.description).toContain(tool.providerName + ' description');
    }
    const prompt = buildAgentSystemPrompt({
      agentInstructions: '',
      appLanguage: 'zh-CN',
      tools: plan.tools,
      skills: plan.skills,
    });
    expect(prompt).not.toContain(h.id);
    expect(prompt).not.toContain('Cherry Office');
  });

  test.each([
    '帮我用交互卡片比较东站和西站',
    '帮我总结这个网页的内容',
    '打开这个网页看看',
    '这个网页文件里写了什么',
    '读取这个离线网页并提取重点',
    '把这份独立网页转成 PDF',
    '请生成这个离线网页的摘要',
    '帮我导出这个网页文件里的表格为 CSV',
    '写一份关于独立网页的使用说明',
    '帮我生成一个离线网页摘要',
    '请生成一份离线网页使用说明',
    '请生成一份离线网页使用教程',
    '请导出网页文件为 PDF',
    '请生成当前离线网页的摘要',
    'Save the trip planner as notes.md',
    'Summarize https://example.org/report.html',
    'Explain this snippet:\n```html\n<h1>Title</h1>\n```',
    'What does <html> mean in XHTML?',
  ])('keeps HTML out of unrelated file and chat requests: %s', async (message) => {
    const h = suggestionHarness('cherry-html');
    h.getSystemTools.mockResolvedValue([tool('write_file', 'auto')]);
    const plan = await h.prepare(message);
    expect(h.getBuiltInOffer).not.toHaveBeenCalled();
    expect(plan.tools.find((tool) => tool.providerName === 'write_file')?.description).toBe(
      'write_file description',
    );
    const load = plan.tools.find((tool) => tool.providerName === 'load_skill')!;
    expect((await load.execute(h.call)).value).toMatchObject({ status: 'error' });
    expect(h.ask).not.toHaveBeenCalled();
  });

  function mixedFileHarness(html = 'available', answer = 'enable') {
    const h = suggestionHarness('cherry-office', answer);
    const htmlId = '00000000-0000-4000-8000-000000000322';
    const htmlClaim = jest.fn(async () => true);
    const htmlEnable = jest.fn(async () => true);
    const getBuiltInOffer = h.dependencies.skillWorkflow!.getBuiltInOffer;
    h.dependencies.skillWorkflow!.getBuiltInOffer = async (agentId, name) => {
      if (name === 'cherry-office') return getBuiltInOffer(agentId, name);
      if (html === 'unavailable') throw new Error('Package unavailable');
      if (html === 'dismissed') return null;
      return {
        id: htmlId,
        name,
        checkLibrary: false,
        contentHash: 'html-v1',
        instructionLength: async () => 30,
        claim: htmlClaim,
        enable: htmlEnable,
      };
    };
    const resolve = h.dependencies.skills!.resolve;
    h.dependencies.skills!.resolve = async (input) => {
      const current = await resolve(input);
      if (html !== 'bound' && !htmlEnable.mock.calls.length) return current;
      return {
        ...current,
        readInstructions: async (id) =>
          id === htmlId ? 'Design a standalone HTML file.' : current.readInstructions(id),
        entries: [
          ...current.entries,
          { ...scope.entries[0], name: 'cherry-html', id: htmlId, contentHash: 'html-v1' },
        ],
      };
    };
    h.getSystemTools.mockResolvedValue([
      tool('write_file', html === 'writer denied' ? 'deny' : 'auto'),
      { ...tool('create_workbook', 'auto'), deferred: true },
    ]);
    const htmlCall = { ...h.call, toolCallId: 'html', input: { skill_id: htmlId } };
    return { ...h, htmlId, htmlCall, htmlClaim, htmlEnable };
  }

  test.each(['available', 'dismissed', 'bound', 'writer denied', 'unavailable'])(
    'a source HTML file never masks an Excel deliverable when HTML is %s',
    async (html) => {
      const h = mixedFileHarness(html);
      const { htmlId, htmlClaim, htmlEnable } = h;
      const plan = await h.prepare('把 report.html 中的表格转成带公式的 .xlsx，只交 Excel。');
      const workbook = plan.tools.find((tool) => tool.providerName === 'create_workbook')!;
      expect(workbook.description).toContain(h.id);
      expect(workbook.description).not.toContain(htmlId);
      const writer = plan.tools.find((tool) => tool.providerName === 'write_file')!;
      expect(writer.description).not.toContain(h.id);
      expect(writer.description.includes(htmlId)).toBe(html === 'available');
      const load = plan.tools.find((tool) => tool.providerName === 'load_skill')!;
      expect(h.ask).not.toHaveBeenCalled();
      const result = await load.execute(h.call);
      expect(result.value).toMatchObject({ activation: { name: 'cherry-office', skillId: h.id } });
      expect(h.ask).toHaveBeenCalledTimes(1);
      expect(htmlClaim).not.toHaveBeenCalled();
      expect(htmlEnable).not.toHaveBeenCalled();
    },
  );

  test('an unfit HTML entry does not consume the one question available for a fitting Office entry', async () => {
    const h = mixedFileHarness();
    const plan = await h.prepare('Export the sheet as HTML and Excel.');
    const budget = plan.skills.live!.budget;
    budget.set('first', { contentHash: 'one', characters: 24_000 });
    budget.set('second', { contentHash: 'two', characters: 23_975 });
    const load = plan.tools.find((tool) => tool.providerName === 'load_skill')!;
    expect((await load.execute(h.htmlCall)).value).toMatchObject({
      status: 'error',
      message: expect.stringContaining('budget'),
    });
    expect(h.htmlClaim).not.toHaveBeenCalled();
    expect((await load.execute(h.call)).instructions?.text).toContain('Design an editable deck.');
    expect(h.ask).toHaveBeenCalledTimes(1);
  });

  test.each(['cherry-office', 'cherry-html'])(
    'concurrent format requests only ask once and bind the first confirmed output (%s)',
    async (first) => {
      const h = mixedFileHarness();
      const plan = await h.prepare('Export the sheet as HTML and Excel.');
      const load = plan.tools.find((tool) => tool.providerName === 'load_skill')!;
      const officeFirst = first === 'cherry-office';
      h.ask.mockResolvedValueOnce({
        answers: [{ questionId: first, selectedOptionIds: ['enable'], text: '', skipped: false }],
      });
      const calls = officeFirst ? [h.call, h.htmlCall] : [h.htmlCall, h.call];
      const [accepted, other] = await Promise.all(calls.map((call) => load.execute(call)));
      expect(accepted.value).toMatchObject({ activation: { name: first } });
      expect(accepted.instructions?.text).toContain(
        officeFirst ? 'Design an editable deck.' : 'Design a standalone HTML file.',
      );
      expect(other.value).toMatchObject({ status: 'skipped' });
      expect(other.value).not.toHaveProperty('answers');
      expect(other.instructions).toBeUndefined();
      expect(h.ask).toHaveBeenCalledTimes(1);
      expect(h.enabled).toHaveBeenCalledTimes(officeFirst ? 1 : 0);
      expect(h.htmlEnable).toHaveBeenCalledTimes(officeFirst ? 0 : 1);
      expect(h.claim).toHaveBeenCalledTimes(officeFirst ? 1 : 0);
      expect(h.htmlClaim).toHaveBeenCalledTimes(officeFirst ? 0 : 1);
    },
  );

  test('two prepared plans for the same live request share the one user question', async () => {
    const h = mixedFileHarness('available', 'continue');
    const input = {
      ...textInput(),
      parts: [{ type: 'text' as const, text: 'Create Excel and HTML files' }],
    };
    const first = await prepareDurableTurn(h.dependencies, input, [], h.call.signal);
    const second = await prepareDurableTurn(h.dependencies, input, [], h.call.signal, {
      recovering: true,
      liveSkills: first.skills.live,
    });
    expect(second.tools.find((tool) => tool.providerName === 'write_file')?.description).toContain(
      h.htmlId,
    );
    const [office, html] = [first, second].map((plan) =>
      plan.tools.find((tool) => tool.providerName === 'load_skill')!,
    );
    await Promise.all([office.execute(h.call), html.execute(h.htmlCall)]);
    expect(h.ask).toHaveBeenCalledTimes(1);
    expect(h.claim.mock.calls.length + h.htmlClaim.mock.calls.length).toBe(1);
    expect(h.enabled).not.toHaveBeenCalled();
    expect(h.htmlEnable).not.toHaveBeenCalled();
  });

  test('declining one format cannot prompt for another, even after refreshing the live turn', async () => {
    const h = mixedFileHarness('available', 'continue');
    const input = {
      ...textInput(),
      parts: [{ type: 'text' as const, text: 'Create an Excel and HTML report' }],
    };
    const first = await prepareDurableTurn(h.dependencies, input, [], h.call.signal);
    const load = first.tools.find((tool) => tool.providerName === 'load_skill')!;
    expect((await load.execute(h.call)).value).toMatchObject({ status: 'skipped' });
    expect((await load.execute(h.htmlCall)).value).toMatchObject({ status: 'skipped' });
    const refreshed = await prepareDurableTurn(h.dependencies, input, [], h.call.signal, {
      recovering: true,
      liveSkills: first.skills.live,
    });
    const second = refreshed.tools.find((tool) => tool.providerName === 'load_skill')!;
    expect((await second.execute(h.htmlCall)).instructions).toBeUndefined();
    expect(h.ask).toHaveBeenCalledTimes(1);
    expect(h.htmlClaim).not.toHaveBeenCalled();
    expect(h.htmlEnable).not.toHaveBeenCalled();
    expect(h.enabled).not.toHaveBeenCalled();
  });

  test('keeps HTML out of read-only and write-denied turns', async () => {
    const h = suggestionHarness('cherry-html');
    h.getSystemTools.mockResolvedValue([
      tool('write_file', 'deny'),
      tool('read_file', 'auto'),
      tool('edit_file', 'auto'),
      { ...tool('create_presentation', 'auto'), deferred: true },
    ]);
    const plan = await h.prepare('Create a portable HTML file');
    expect(h.getBuiltInOffer).not.toHaveBeenCalledWith(AGENT_ID, 'cherry-html');
    expect(plan.tools.some((tool) => tool.description.includes(h.id))).toBe(false);
  });

  test.each([
    '帮我保存为单文件HTML网页',
    '帮我生成一个独立网页，展示季度销售数据',
    '请把这份报告保存成网页文件',
    '帮我做个可分享的离线网页',
    '写一份带筛选器的单页网页',
    '帮我做一个关于旅行的独立网页',
    '请生成一个显示当前时间的独立网页',
    '帮我做一个独立网页为用户展示产品',
    '帮我做一个独立网页为 VIP 用户展示产品',
    '请生成一个介绍这款产品的独立网页',
    'Create report.HTML',
    'Save a web deck as slides.htm',
  ])(
    'advertises one HTML option on the writer, then loads only after confirmation: %s',
    async (message) => {
      const h = suggestionHarness('cherry-html');
      h.getSystemTools.mockResolvedValue([
        tool('write_file', 'auto'),
        tool('edit_file', 'auto'),
        { ...tool('create_presentation', 'auto'), deferred: true },
      ]);
      const plan = await h.prepare(message);
      expect(h.getBuiltInOffer).toHaveBeenCalledWith(AGENT_ID, 'cherry-html');
      const advertising = plan.tools.filter((tool) => tool.description.includes(h.id));
      expect(advertising.map((tool) => tool.providerName)).toEqual(['write_file']);
      expect(advertising[0].description).toContain('Cherry HTML');
      expect(advertising[0].description).toContain(
        'Skip chat cards, code examples and explanations',
      );
      expect(advertising[0].description).toContain('list_installed_skills');
      expect(h.claim).not.toHaveBeenCalled();
      expect(h.ask).not.toHaveBeenCalled();
      expect(plan.skills.scope.entries).toEqual(scope.entries);
      const load = plan.tools.find((tool) => tool.providerName === 'load_skill')!;
      const result = await load.execute(h.call);
      expect(h.ask).toHaveBeenCalledWith(
        expect.objectContaining({
          questions: [
            expect.objectContaining({
              id: 'cherry-html',
              question: expect.stringContaining('Cherry HTML'),
            }),
          ],
        }),
        expect.anything(),
      );
      expect(h.enabled).toHaveBeenCalledTimes(1);
      expect(result.instructions?.text).toContain('Design a standalone HTML file.');
      expect(result.value).toMatchObject({ activation: { name: 'cherry-html', skillId: h.id } });
    },
  );

  test('declining HTML leaves the original writer, input and approval policy intact', async () => {
    const h = suggestionHarness('cherry-html', 'continue');
    const writer = { ...tool('write_file', 'ask'), autoApprovalEligible: false };
    h.getSystemTools.mockResolvedValue([writer]);
    const plan = await h.prepare('Save an HTML report and a CSV file');
    const load = plan.tools.find((tool) => tool.providerName === 'load_skill')!;
    expect((await load.execute(h.call)).value).toMatchObject({ status: 'skipped' });
    const offered = plan.tools.find((tool) => tool.providerName === 'write_file')!;
    expect(offered.description).toContain('Consider the optional Cherry HTML Skill only');
    expect(offered.description).toContain(writer.description);
    expect(offered.execute).toBe(writer.execute);
    expect(offered.inputSchema).toBe(writer.inputSchema);
    expect(offered.approval).toBe('ask');
    expect(h.enabled).not.toHaveBeenCalled();
  });

  test('offers cherry-miniapp when mini_app_pack is present without keyword matching', async () => {
    const h = suggestionHarness('cherry-miniapp');
    h.getSystemTools.mockResolvedValue([{ ...tool('mini_app_pack', 'auto'), deferred: true }]);
    const plan = await h.prepare('帮我做一个番茄钟');
    expect(h.getBuiltInOffer).toHaveBeenCalledWith(AGENT_ID, 'cherry-miniapp');
    expect(plan.tools.find((item) => item.providerName === 'mini_app_pack')?.description).toContain(
      'Consider the optional Cherry MiniApp Skill only',
    );
  });

  test('an Office answer cannot authorize HTML', async () => {
    const h = suggestionHarness('cherry-html');
    h.getSystemTools.mockResolvedValue([tool('write_file', 'auto')]);
    h.ask.mockResolvedValueOnce({
      answers: [
        { questionId: 'cherry-office', selectedOptionIds: ['enable'], text: '', skipped: false },
      ],
    });
    const plan = await h.prepare('Create a standalone HTML file');
    const load = plan.tools.find((tool) => tool.providerName === 'load_skill')!;
    expect((await load.execute(h.call)).value).toMatchObject({ status: 'skipped' });
    expect(h.enabled).not.toHaveBeenCalled();
    expect(plan.skills.scope.entries).toEqual(scope.entries);
  });

  test('a confirmed offer binds only this Agent, adds a normal receipt and opens resources in this turn', async () => {
    const h = suggestionHarness();
    const plan = await h.prepare();
    const load = plan.tools.find((tool) => tool.providerName === 'load_skill')!;
    expect(h.getBuiltInOffer).toHaveBeenCalledWith(AGENT_ID, 'cherry-office');
    expect(h.ask).not.toHaveBeenCalled();
    expect(plan.skills.scope.entries).toEqual(scope.entries);
    const read = plan.tools.find((tool) => tool.providerName === 'read_skill_file')!;
    const resource = { ...h.call, input: { ...h.call.input, path: 'references/presentation.md' } };
    expect((await read.execute(resource)).value).toMatchObject({ status: 'error' });
    const [result] = await Promise.all([load.execute(h.call), load.execute(h.call)]);
    expect(h.ask).toHaveBeenCalledTimes(1);
    expect(h.ask).toHaveBeenCalledWith(
      expect.objectContaining({
        questions: [
          expect.objectContaining({
            id: 'cherry-office',
            question: expect.stringContaining('启用'),
          }),
        ],
      }),
      expect.objectContaining({ turnId: 'turn' }),
    );
    expect(h.enabled).toHaveBeenCalledTimes(1);
    expect(result.instructions?.text).toContain('Design an editable deck.');
    expect(result.value).toMatchObject({
      activation: { skillId: h.id, origin: 'automatic', contentHash: 'accepted' },
    });
    expect((await read.execute(resource)).value).toMatchObject({
      status: 'ok',
      text: 'Chart example',
    });
    expect(plan.skills.scope.entries).toHaveLength(2);
    await load.execute(h.call);
    expect(h.ask).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['continue', '', false],
    ['enable', 'only once', false],
    ['enable', '', true],
  ] as const)(
    'continues without binding on an unconfirmed answer (%s, %s, %s)',
    async (choice, text, skipped) => {
      const h = suggestionHarness('cherry-office', choice, text, skipped);
      const plan = await h.prepare();
      const load = plan.tools.find((tool) => tool.providerName === 'load_skill')!;
      for (let n = 0; n < 2; n++) {
        const result = await load.execute(h.call);
        expect(result.value).toMatchObject({ status: 'skipped' });
        expect(result.instructions).toBeUndefined();
      }
      expect(h.ask).toHaveBeenCalledTimes(1);
      expect(h.enabled).not.toHaveBeenCalled();
      expect(plan.skills.scope.entries).toEqual(scope.entries);
    },
  );

  test.each([
    'disabled tool',
    'explicit',
    'live child',
    'stored child',
    'recovery',
    'missing library',
  ] as const)('does not offer or bind Cherry Office on an ineligible turn (%s)', async (reason) => {
    const h = suggestionHarness();
    if (reason === 'disabled tool')
      h.getSystemTools.mockResolvedValue([
        { ...tool('run_office_script', 'deny'), deferred: true },
      ]);
    if (reason === 'live child')
      h.dependencies.inheritedTask = () => ({
        fork: false,
        parentId: 'parent',
        originId: 'original',
      });
    if (reason === 'stored child')
      h.dependencies.store = {
        ...h.dependencies.store,
        subagents: { parentId: async () => 'parent' },
      };
    if (reason === 'missing library')
      h.getBuiltInOffer.mockRejectedValueOnce(new Error('unavailable'));
    const plan = await prepareDurableTurn(
      h.dependencies,
      {
        ...textInput(),
        ...(reason === 'explicit' ? { skillIds: [skillId] } : {}),
      },
      [],
      h.call.signal,
      { recovering: reason === 'recovery' },
    );
    const load = plan.tools.find((tool) => tool.providerName === 'load_skill')!;
    expect(plan.tools.some((tool) => tool.description.includes(h.id))).toBe(false);
    expect((await load.execute(h.call)).value).toMatchObject({ status: 'error' });
    expect(h.ask).not.toHaveBeenCalled();
    expect(h.enabled).not.toHaveBeenCalled();
  });

  test.each(['already offered', 'cannot record'])(
    'continues silently when a prepared suggestion is %s',
    async (reason) => {
      const h = suggestionHarness();
      if (reason === 'cannot record') h.claim.mockRejectedValueOnce(new Error('Unavailable'));
      else h.claim.mockResolvedValueOnce(false);
      const plan = await h.prepare();
      const load = plan.tools.find((tool) => tool.providerName === 'load_skill')!;
      const result = await load.execute(h.call);
      expect(result.value).toMatchObject({ status: 'skipped' });
      expect(result.instructions).toBeUndefined();
      expect(h.ask).not.toHaveBeenCalled();
      expect(h.enabled).not.toHaveBeenCalled();
      expect(plan.skills.scope.entries).toEqual(scope.entries);
    },
  );

  test.each(['changed agent', 'not originally offered', 'new personal package'])(
    'a live refresh cannot extend what the original tools offered (%s)',
    async (reason) => {
      const h = suggestionHarness();
      const first = await h.prepare();
      const live = first.skills.live!;
      const initial = live.offers[0];
      const rebuilt = await prepareDurableTurn(h.dependencies, textInput(), [], h.call.signal, {
        recovering: true,
        liveSkills: {
          ...live,
          agentId: reason === 'changed agent' ? 'other' : live.agentId,
          offers:
            reason === 'not originally offered'
              ? []
              : [
                  {
                    ...initial,
                    checkLibrary: reason === 'new personal package' ? false : initial.checkLibrary,
                  },
                ],
        },
      });
      const load = rebuilt.tools.find((tool) => tool.providerName === 'load_skill')!;
      expect((await load.execute(h.call)).value).toMatchObject({ status: 'error' });
      expect(h.claim).not.toHaveBeenCalled();
      expect(h.ask).not.toHaveBeenCalled();
      expect(h.enabled).not.toHaveBeenCalled();
    },
  );

  test('does not save an answer after the user cancels the turn', async () => {
    const h = suggestionHarness();
    const controller = new AbortController();
    h.ask.mockImplementationOnce(async () => {
      controller.abort();
      return {
        answers: [
          { questionId: 'cherry-office', selectedOptionIds: ['enable'], text: '', skipped: false },
        ],
      };
    });
    const plan = await h.prepare();
    const load = plan.tools.find((tool) => tool.providerName === 'load_skill')!;
    await expect(load.execute({ ...h.call, signal: controller.signal })).rejects.toThrow();
    expect(plan.skills.live?.budget.has(h.id)).toBe(false);
    expect(h.ask).toHaveBeenCalledTimes(1);
    expect(h.enabled).not.toHaveBeenCalled();
    expect(plan.skills.scope.entries).toEqual(scope.entries);
  });

  test('keeps a stale offer outside the turn even after an affirmative answer', async () => {
    const h = suggestionHarness();
    h.enabled.mockResolvedValue(false);
    const plan = await h.prepare();
    const load = plan.tools.find((tool) => tool.providerName === 'load_skill')!;
    const stale = await load.execute(h.call);
    expect(stale.value).toMatchObject({ status: 'error' });
    expect(stale.instructions).toBeUndefined();
    expect(plan.skills.scope.entries).toEqual(scope.entries);
  });

  test.each(['different revision', 'unreadable entry'])(
    'reports a saved binding without a load after consent (%s)',
    async (reason) => {
      const h = suggestionHarness();
      const plan = await h.prepare();
      h.dependencies.skills!.resolve = async () => ({
        ...scope,
        entries: [
          {
            ...scope.entries[0],
            id: h.id,
            contentHash: reason === 'different revision' ? 'different' : 'accepted',
          },
        ],
        readInstructions: async () => null,
      });
      const load = plan.tools.find((tool) => tool.providerName === 'load_skill')!;
      const result = await load.execute(h.call);
      expect(result.value).toMatchObject({
        status: 'error',
        message: expect.stringContaining('was enabled'),
      });
      expect(h.enabled).toHaveBeenCalledTimes(1);
      expect(result.instructions).toBeUndefined();
      expect(plan.skills.live?.budget.has(h.id)).toBe(false);
      if (reason === 'different revision') expect(plan.skills.scope.entries).toEqual(scope.entries);
      const list = plan.tools.find((tool) => tool.providerName === 'list_skill_files')!;
      expect((await list.execute(h.call)).value).toMatchObject({ status: 'error' });
    },
  );

  test('enabled Skills expose metadata without eagerly reading entry instructions', async () => {
    const harness = createHarness();
    const readInstructions = jest.fn(scope.readInstructions);
    harness.dependencies.skills = { resolve: async () => ({ ...scope, readInstructions }) };
    const plan = await prepareDurableTurn(
      harness.dependencies,
      textInput(),
      [],
      new AbortController().signal,
    );
    expect(plan.skills.scope.entries).toHaveLength(1);
    expect(plan.skills.selected).toHaveLength(0);
    expect(plan.skills.active?.size).toBe(0);
    expect(readInstructions).not.toHaveBeenCalled();
  });

  test('repeated activation receipts consume the restoration budget only once per Skill', async () => {
    const harness = createHarness();
    const otherId = '00000000-0000-4000-8000-000000000124';
    const other = {
      ...scope.entries[0]!,
      id: otherId,
      name: 'other-notes',
      folderName: 'other-notes',
    };
    const readInstructions = jest.fn(async (id: string) =>
      (id === skillId ? 'a' : 'b').repeat(24_000),
    );
    harness.dependencies.skills = {
      resolve: async () => ({ ...scope, entries: [...scope.entries, other], readInstructions }),
    };
    harness.loadSkillActivations.mockResolvedValue([
      {
        messageId: 'older-other',
        activation: { ...activation, skillId: otherId, name: other.name },
      },
      { messageId: 'first-read', activation },
      { messageId: 'repeat-read', activation },
    ]);
    const plan = await prepareDurableTurn(
      harness.dependencies,
      textInput(),
      [],
      new AbortController().signal,
    );
    expect(plan.skills.active?.get(skillId)?.instructions).toBe('a'.repeat(24_000));
    expect(plan.skills.active?.get(otherId)?.instructions).toBe('b'.repeat(24_000));
    expect(readInstructions).toHaveBeenCalledTimes(2);
  });

  test.each([
    [undefined, true],
    ['create' as const, false],
  ])(
    'offers create_skill upfront only for the explicit workflow (%s)',
    async (action, deferred) => {
      const harness = createHarness();
      harness.dependencies.skills = { resolve: async () => scope };
      harness.dependencies.skillWorkflow = {
        create: jest.fn(),
      } as unknown as NonNullable<typeof harness.dependencies.skillWorkflow>;
      const plan = await prepareTurn(
        harness.dependencies,
        { ...textInput(), ...(action ? { skillAction: action } : {}) },
        new AbortController().signal,
      );
      expect(plan.tools.find((tool) => tool.providerName === 'create_skill')?.deferred).toBe(
        deferred,
      );
    },
  );

  test('persists explicit selection receipts and rejects out-of-scope selection', async () => {
    const harness = createHarness();
    harness.dependencies.skills = { resolve: async () => scope };
    const plan = await prepareTurn(
      harness.dependencies,
      {
        ...textInput(),
        skillIds: [skillId],
        parts: [
          {
            type: 'text',
            text: 'notes',
            skillReferences: [{ type: 'skill', skillId, label: 'notes', offset: 0 }],
          },
        ],
      },
      new AbortController().signal,
    );
    expect(plan.userParts[0]).toMatchObject({
      skillSelections: [{ ...activation, origin: 'explicit' }],
      skillReferences: [{ type: 'skill', skillId, label: 'notes', offset: 0 }],
    });
    expect(plan.skills.selected[0]?.instructions).toBe('Use a concise outline.');
    await expect(
      prepareTurn(
        harness.dependencies,
        { ...textInput(), skillIds: ['00000000-0000-4000-8000-000000000124'] },
        new AbortController().signal,
      ),
    ).rejects.toThrow('The selected Skill is not usable by this Agent');
  });

  test.each([
    { isCurrent: true, origin: 'automatic' as const },
    { isCurrent: true, origin: 'explicit' as const },
    { isCurrent: false, origin: 'automatic' as const },
  ])(
    'restores compacted activations only while their scope is valid: %j',
    async ({ isCurrent, origin }) => {
      const harness = createHarness();
      const checkpoint = {
        version: 1 as const,
        anchorTurnId: 'old-turn',
        payload: { summary: 'Prior summary.' },
      };
      harness.getLatestContextCheckpoint.mockResolvedValue({
        assistantMessageId: 'old-answer',
        checkpoint,
      });
      harness.dependencies.skills = {
        resolve: async () => (isCurrent ? scope : { ...scope, entries: [] }),
      };
      harness.loadRuntimeTurnContext.mockResolvedValue({
        ...EMPTY_CONTEXT,
        hasMessages: true,
      });
      harness.loadSkillActivations.mockResolvedValue([
        { messageId: 'old-answer', activation: { ...activation, origin } },
      ]);
      const plan = await prepareTurn(
        harness.dependencies,
        textInput(),
        new AbortController().signal,
      );
      // A Skill that is no longer usable simply stops contributing; compaction is kept.
      expect(plan.skills.active?.get(skillId)?.instructions).toBe(
        isCurrent ? 'Use a concise outline.' : undefined,
      );
      expect(plan.runtimeContextCheckpoint).toEqual(checkpoint);
    },
  );

  test('a native Pi turn restores activations from the Cherry transcript', async () => {
    const harness = createHarness();
    harness.dependencies.skills = { resolve: async () => scope };
    harness.loadSkillActivations.mockResolvedValue([{ messageId: 'old-answer', activation }]);
    const plan = await prepareDurableTurn(
      harness.dependencies,
      textInput(),
      [],
      new AbortController().signal,
    );
    // Pi holds the model history, so no transcript is loaded; receipts still are.
    expect(harness.loadRuntimeTurnContext).not.toHaveBeenCalled();
    expect(plan.skills.active?.get(skillId)?.instructions).toBe('Use a concise outline.');
  });

  test('prepareInitialTurn uses parsed.modelId fallback when sessionModelId is omitted and rejects disallowed pool models', async () => {
    const harness = createHarness();
    const fallbackModelId = createUniqueModelId(OVERRIDE_MODEL.providerId, OVERRIDE_MODEL.modelId);
    harness.getAgent.mockImplementationOnce(async (_agentId, fallback) => ({
      ...AGENT,
      model: fallback === fallbackModelId ? OVERRIDE_MODEL : BASE_MODEL,
      allowedModelIds: [fallbackModelId],
    }));

    const plan = await prepareInitialTurn(
      harness.dependencies,
      {
        ...textInput(),
        agentId: AGENT_ID,
        modelId: fallbackModelId,
      },
      new AbortController().signal,
    );
    expect(harness.getAgent).toHaveBeenCalledWith(AGENT_ID, fallbackModelId);
    expect(plan.agent.model).toEqual(OVERRIDE_MODEL);

    harness.getAgent.mockResolvedValueOnce({
      ...AGENT,
      allowedModelIds: [createUniqueModelId(BASE_MODEL.providerId, BASE_MODEL.modelId)],
    });
    await expect(
      prepareInitialTurn(
        harness.dependencies,
        {
          ...textInput(),
          agentId: AGENT_ID,
          modelId: fallbackModelId,
        },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ view: { code: 'CAPABILITY_UNSUPPORTED' } });
  });

  test('delegated turns strip main-conversation tools, keep bound read-only skills, and prime deferred tools after policy filters', async () => {
    const harness = createHarness();
    const skillEntry: SkillTurnEntry = {
      id: 'skill-1',
      name: 'Research',
      description: 'Research workflow',
      contentHash: 'abc123',
      folderName: 'research',
      invocation: { modelInvocable: true, userInvocable: true },
      files: ['SKILL.md'],
      limitations: { scripts: [], unavailableTools: [] },
    };
    harness.dependencies.skills = {
      resolve: async () => ({
        entries: [skillEntry],
        readInstructions: async () => 'Skill instructions',
        readFile: async () => null,
      }),
    };
    harness.dependencies.skillWorkflow = {
      previewAdaptation: jest.fn(),
      adapt: jest.fn(),
      createSkill: jest.fn(),
      searchRegistry: jest.fn(),
      installSkill: jest.fn(),
    } as never;
    harness.getSystemTools.mockResolvedValueOnce([
      { ...tool('read_file', 'auto'), effect: 'read' },
      { ...tool('write_file', 'auto'), effect: 'write' },
      { ...tool('run_js', 'auto'), effect: 'write' },
      { ...tool('inspect_office_file', 'auto'), effect: 'read', deferred: true },
      { ...tool('create_workbook', 'auto'), effect: 'write', deferred: true },
      { ...tool('ask_user_question', 'auto'), effect: 'write' },
      { ...tool('desktop_dispatch_task', 'ask'), effect: 'write', deferred: true },
      { ...tool('ssh_list_connections', 'auto'), effect: 'read', deferred: true },
      { ...tool('agent_update', 'ask'), effect: 'write', deferred: true },
    ]);
    harness.resolveRuntimeTools.mockResolvedValueOnce({
      tools: [
        {
          ...tool('mcp_feishu_read', 'ask'),
          ref: { source: 'mcp', serverId: 'feishu-1', rawToolName: 'read' },
          effect: 'read',
        },
        {
          ...tool('mcp_feishu_search', 'ask'),
          ref: { source: 'mcp', serverId: 'feishu-1', rawToolName: 'search' },
          effect: 'read',
          deferred: true,
        },
        {
          ...tool('mcp_feishu_write', 'ask'),
          ref: { source: 'mcp', serverId: 'feishu-1', rawToolName: 'write' },
          effect: 'write',
          deferred: true,
        },
        {
          ...tool('mcp_writer_only', 'ask'),
          ref: { source: 'mcp', serverId: 'writer-1', rawToolName: 'send' },
          effect: 'write',
          deferred: true,
        },
      ],
      pluginGuides: [
        { pluginId: 'feishu', serverId: 'feishu-1', revision: 1, content: 'Feishu guide' },
        { pluginId: 'writer', serverId: 'writer-1', revision: 1, content: 'Writer guide' },
      ],
      mcpNamespaces: [
        { serverId: 'feishu-1', name: 'feishu', description: 'Feishu' },
        { serverId: 'writer-1', name: 'writer', description: 'Writer' },
      ],
    });

    const plan = await prepareTurn(
      harness.dependencies,
      textInput(),
      new AbortController().signal,
      undefined,
      {
        delegated: true,
        readOnlyTools: true,
        authorizedFileEntryIds: [FILE_ENTRY_ID],
        primedTools: [
          'inspect_office_file',
          'mcp_feishu_read',
          'create_workbook',
          'desktop_dispatch_task',
        ],
      },
    );

    expect(harness.loadDispatchedDesktopSessions).not.toHaveBeenCalled();
    expect(harness.getSystemTools).toHaveBeenCalledWith(
      expect.objectContaining({ delegated: true }),
    );
    expect(harness.resolveRuntimeTools).toHaveBeenCalledWith(
      AGENT_ID,
      expect.any(Function),
      expect.any(AbortSignal),
      null,
      { readOnly: true },
    );
    expect(plan.delegated).toBe(true);
    expect(plan.readOnlyTools).toBe(true);
    expect(plan.subagents).toBeUndefined();
    expect(plan.resources.fileEntryIds.has(FILE_ENTRY_ID)).toBe(true);
    expect(plan.resources.availableFiles.has(FILE_ENTRY_ID)).toBe(true);
    expect(plan.sharedFiles).toEqual([
      expect.objectContaining({ fileEntryId: FILE_ENTRY_ID, name: 'notes.txt' }),
    ]);
    const names = plan.tools.map((item) => item.providerName);
    expect(names).toEqual(
      expect.arrayContaining([
        'read_file',
        'run_js',
        'inspect_office_file',
        'mcp_feishu_read',
        'list_local_skills',
        'load_skill',
        'list_skill_files',
        'read_skill_file',
        'load_workflow',
      ]),
    );
    for (const omitted of [
      'write_file',
      'create_workbook',
      'ask_user_question',
      'desktop_dispatch_task',
      'ssh_list_connections',
      'agent_update',
      'adapt_skill',
      'create_skill',
      'find_skills',
      'install_skill',
      'mcp_feishu_write',
      'mcp_writer_only',
    ]) {
      expect(names).not.toContain(omitted);
    }
    expect(plan.tools.find((item) => item.providerName === 'inspect_office_file')?.deferred).toBe(
      false,
    );
    expect(plan.tools.find((item) => item.providerName === 'mcp_feishu_read')?.deferred).toBe(
      false,
    );
    expect(plan.tools.find((item) => item.providerName === 'mcp_feishu_search')?.deferred).toBe(
      true,
    );
    expect(plan.pluginGuides.map((guide) => guide.serverId)).toEqual(['feishu-1']);
    expect(plan.mcpNamespaces.map((ns) => ns.serverId)).toEqual(['feishu-1']);
  });

  test('forked subagents inherit parent compaction checkpoint, skill activations, and workflow loads', async () => {
    const harness = createHarness();
    const parentId = 'parent-session';
    const originId = 'parent-answer';
    const questionId = 'parent-question';
    const checkpoint = {
      version: 1 as const,
      anchorTurnId: 'turn-0',
      payload: { kind: 'pi', messages: [] },
    };
    const skillEntry: SkillTurnEntry = {
      id: 'skill-1',
      name: 'Research',
      description: 'Research workflow',
      contentHash: 'abc123',
      folderName: 'research',
      invocation: { modelInvocable: true, userInvocable: true },
      files: ['SKILL.md'],
      limitations: { scripts: [], unavailableTools: [] },
    };
    harness.dependencies.skills = {
      resolve: async () => ({
        entries: [skillEntry],
        readInstructions: async () => 'Inherited skill body',
        readFile: async () => null,
      }),
    };
    harness.dependencies.inheritedTask = () => ({
      fork: true,
      parentId,
      originId,
    });
    harness.dependencies.store.getMessage = jest.fn(async (sid, mid) =>
      sid === parentId && mid === originId
        ? ({
            id: originId,
            parentId: questionId,
            role: 'assistant',
            status: 'streaming',
            parts: [],
          } as unknown as AgentMessageView)
        : null,
    );
    harness.getLatestContextCheckpoint.mockImplementation(async (sid) =>
      sid === parentId ? { assistantMessageId: 'older-answer', checkpoint } : null,
    );
    harness.loadRuntimeTurnContext.mockImplementation(async (sid, afterTurnId) =>
      sid === parentId && afterTurnId === 'turn-0'
        ? {
            anchorFound: true,
            hasMessages: true,
            history: [
              {
                id: questionId,
                sessionId: parentId,
                parentId: null,
                turnId: 'turn-1',
                role: 'user',
                status: 'success',
                parts: [{ id: 'p1', type: 'text', text: 'Parent question', state: 'done' }],
                createdAt: '2026-01-01T00:00:00.000Z',
                updatedAt: '2026-01-01T00:00:00.000Z',
                modelId: null,
                inferenceSnapshot: null,
                stats: null,
              },
            ],
            referencedFileEntryIds: [FILE_ENTRY_ID],
          }
        : EMPTY_CONTEXT,
    );
    harness.loadSkillActivations.mockImplementation(async (sid, through) =>
      sid === parentId && through === questionId
        ? [
            {
              messageId: 'older-answer',
              activation: {
                skillId: 'skill-1',
                name: 'Research',
                contentHash: 'abc123',
                origin: 'automatic',
              },
            },
          ]
        : [],
    );
    harness.loadWorkflowLoads.mockImplementation(async (sid, through) =>
      sid === parentId && through === questionId ? ['plugin:feishu-1'] : [],
    );
    harness.resolveRuntimeTools.mockResolvedValue({
      tools: [
        {
          ...tool('mcp_feishu_read', 'ask'),
          ref: { source: 'mcp', serverId: 'feishu-1', rawToolName: 'read' },
          effect: 'read',
        },
      ],
      pluginGuides: [
        { pluginId: 'feishu', serverId: 'feishu-1', revision: 2, content: 'Feishu workflow body' },
      ],
    });

    const plan = await prepareTurn(
      harness.dependencies,
      textInput(),
      new AbortController().signal,
      undefined,
      { delegated: true },
    );
    expect(plan.runtimeContextCheckpoint).toEqual(checkpoint);
    expect(plan.history.map((m) => m.id)).toEqual([questionId]);
    expect(plan.resources.fileEntryIds.has(FILE_ENTRY_ID)).toBe(true);
    expect(plan.skills.active?.get('skill-1')?.instructions).toBe('Inherited skill body');
    expect(plan.workflowInstructions).toEqual([
      { key: 'workflow:plugin:feishu-1', text: expect.stringContaining('Feishu workflow body') },
    ]);

    // A fork must also evaluate the parent's checkpoint in the receiving agent's mode.
    harness.getAgent.mockResolvedValueOnce({ ...AGENT, mode: 'pure' });
    const pure = await prepareTurn(
      harness.dependencies,
      textInput(),
      new AbortController().signal,
      undefined,
      { delegated: true },
    );
    expect(pure.runtimeContextCheckpoint).toBeNull();

    // Follow-up turns on the native lane also restore parent workflow & skill instructions.
    const followUp = await prepareDurableTurn(
      harness.dependencies,
      textInput(),
      [FILE_ENTRY_ID],
      new AbortController().signal,
      { delegated: true },
    );
    expect(followUp.skills.active?.get('skill-1')?.instructions).toBe('Inherited skill body');
    expect(followUp.workflowInstructions).toEqual([
      { key: 'workflow:plugin:feishu-1', text: expect.stringContaining('Feishu workflow body') },
    ]);

    // When the child later has its own compaction checkpoint, rebuilding skips parent history
    // replay but still retains parent-inherited file grants.
    const childCheckpoint = {
      version: 1 as const,
      anchorTurnId: 'child-turn-1',
      payload: { kind: 'pi', messages: [] },
    };
    harness.getLatestContextCheckpoint.mockImplementation(async (sid) =>
      sid === SESSION_ID
        ? { assistantMessageId: 'child-answer-1', checkpoint: childCheckpoint }
        : { assistantMessageId: 'older-answer', checkpoint },
    );
    harness.loadRuntimeTurnContext.mockImplementation(async (sid, afterTurnId) =>
      sid === parentId && afterTurnId === null
        ? {
            anchorFound: true,
            hasMessages: true,
            history: [],
            referencedFileEntryIds: [FILE_ENTRY_ID],
          }
        : sid === SESSION_ID
          ? { anchorFound: true, hasMessages: true, history: [], referencedFileEntryIds: [] }
          : EMPTY_CONTEXT,
    );
    const rebuiltAfterCompaction = await prepareTurn(
      harness.dependencies,
      textInput(),
      new AbortController().signal,
      undefined,
      { delegated: true },
    );
    expect(rebuiltAfterCompaction.runtimeContextCheckpoint).toEqual(childCheckpoint);
    expect(rebuiltAfterCompaction.history).toEqual([]);
    expect(rebuiltAfterCompaction.resources.fileEntryIds.has(FILE_ENTRY_ID)).toBe(true);
  });

  test('exposes progressive built-in workflow loading on standard non-delegated turns and restores prior loads', async () => {
    const harness = createHarness();
    harness.loadWorkflowLoads.mockResolvedValueOnce(['builtin:openui', 'builtin:files']);
    const plan = await prepareTurn(harness.dependencies, textInput(), new AbortController().signal);
    expect(plan.tools.find((item) => item.providerName === 'load_workflow')?.description).toContain(
      'builtin:files',
    );
    expect(plan.workflowInstructions).toEqual([
      {
        key: 'workflow:builtin:openui',
        text: expect.stringContaining('### Components'),
      },
      {
        key: 'workflow:builtin:files',
        text: expect.stringContaining('query_data'),
        whenOffered: expect.arrayContaining(['read_file', 'query_data', 'process_pdf']),
      },
    ]);

    harness.loadWorkflowLoads.mockResolvedValueOnce(['builtin:openui', 'builtin:files']);
    const delegated = await prepareTurn(
      harness.dependencies,
      textInput(),
      new AbortController().signal,
      undefined,
      { delegated: true },
    );
    expect(delegated.tools.some((item) => item.providerName === 'load_workflow')).toBe(false);
    expect(delegated.workflowInstructions).toEqual([]);
  });

  test('a restored file guide alone keeps plain chat resource tools deferred', async () => {
    const harness = createHarness();
    harness.loadWorkflowLoads.mockResolvedValueOnce(['builtin:files', 'builtin:files']);
    harness.getSystemTools.mockResolvedValueOnce([tool('read_file', 'auto')]);
    const plan = await prepareTurn(harness.dependencies, textInput(), new AbortController().signal);
    expect(plan.tools.find((item) => item.providerName === 'read_file')?.deferred).toBe(true);
    expect(plan.workflowInstructions).toHaveLength(1);
    expect(plan.workflowInstructions[0]!.text).not.toContain('```js');
  });

  test('applies progressive Skill tool exposure tiers and detects existing subagent history', async () => {
    const harness = createHarness();
    const listSubagents = jest.fn(async () => [{ id: 'child-1', callId: 'call-1' }]);
    harness.dependencies.store.subagents = {
      parentId: async () => null,
      list: listSubagents,
    };
    const makeEntry = (id: string): SkillTurnEntry => ({
      id,
      name: id,
      description: `${id} workflow`,
      contentHash: 'hash-1',
      folderName: id,
      invocation: { modelInvocable: true, userInvocable: true },
      files: ['SKILL.md'],
      limitations: { scripts: [], unavailableTools: [] },
    });
    const fewEntries = [makeEntry('skill-a')];
    harness.dependencies.skills = {
      resolve: async () => ({
        entries: fewEntries,
        readInstructions: async () => 'Skill body',
        readFile: async () => null,
      }),
    };

    const plan = await prepareTurn(harness.dependencies, textInput(), new AbortController().signal);
    const deferredOf = (name: string) =>
      plan.tools.find((item) => item.providerName === name)?.deferred;
    expect(deferredOf('load_skill')).toBe(false);
    expect(deferredOf('list_local_skills')).toBe(true);
    expect(deferredOf('list_skill_files')).toBe(true);
    expect(deferredOf('read_skill_file')).toBe(true);
    expect(plan.hasSubagentHistory).toBe(true);
    expect(listSubagents).toHaveBeenCalledWith(SESSION_ID);

    listSubagents.mockResolvedValueOnce([]);
    const activePlan = await prepareTurn(
      harness.dependencies,
      { ...textInput(), skillIds: ['skill-a'] },
      new AbortController().signal,
    );
    expect(
      activePlan.tools.find((item) => item.providerName === 'list_skill_files')?.deferred,
    ).toBe(false);
    expect(activePlan.tools.find((item) => item.providerName === 'read_skill_file')?.deferred).toBe(
      false,
    );
    expect(activePlan.hasSubagentHistory).toBeUndefined();
  });
});

function createHarness() {
  const textFact = fact(FILE_ENTRY_ID, 'notes.txt', 'text/plain', 26);
  const getSession = jest.fn(
    async (_sessionId: string): Promise<AgentSessionView | null> => SESSION,
  );
  const getAgent = jest.fn(
    async (_agentId: string, _fallbackModelId?: string | null): Promise<AgentDefinition | null> =>
      AGENT,
  );
  const getLatestContextCheckpoint = jest.fn(
    async (_sessionId: string): Promise<StoredRuntimeContextCheckpoint | null> => null,
  );
  const loadRuntimeTurnContext = jest.fn(
    async (_sessionId: string, _anchorTurnId: string | null): Promise<StoredRuntimeTurnContext> =>
      EMPTY_CONTEXT,
  );
  const loadSkillActivations = jest.fn(
    async (_sessionId: string, _through?: string | null): Promise<StoredSkillActivation[]> => [],
  );
  const loadWorkflowLoads = jest.fn(
    async (_sessionId: string, _through?: string | null): Promise<string[]> => [],
  );
  const loadDispatchedDesktopSessions = jest.fn(
    async (
      _sessionId: string,
      _through?: string | null,
    ): Promise<DesktopDispatchSessionRef[]> => [],
  );
  const resolveAvailable = jest.fn(async (fileEntryIds: readonly FileEntryId[]) =>
    fileEntryIds.includes(FILE_ENTRY_ID) ? new Map([[FILE_ENTRY_ID, textFact]]) : new Map(),
  );
  const readAsBytes = jest.fn(async () => new TextEncoder().encode('trusted only as user input'));
  const files: ManagedFileResolver = {
    resolveAvailable,
    readAsBytes,
    readDocumentText: jest.fn(async () => undefined),
    readImageText: jest.fn(async () => undefined),
    readAsDataUrl: jest.fn(async () => undefined),
  };
  const systemTool = tool('system_tool', 'ask');
  const configuredTool = tool('configured_tool', 'deny');
  const getSystemTools = jest.fn(
    async (_input: Parameters<SystemCapabilitySource['getTools']>[0]) => [systemTool],
  );
  const resolveRuntimeTools = jest.fn(
    async (
      _agentId: string,
      _onUnavailable?: (warning: string) => void,
      _signal?: AbortSignal,
      _workspaceFolderId?: string | null,
      _options?: { readOnly?: boolean },
    ): Promise<{
      tools: RuntimeTool[];
      pluginGuides: PluginGuideSnapshot[];
      mcpNamespaces?: RuntimeMcpNamespace[];
    }> => ({
      tools: [configuredTool],
      pluginGuides: [] as PluginGuideSnapshot[],
    }),
  );
  const resolveInferenceModel = jest.fn(
    async (model: RuntimeModel): Promise<AgentInferenceModelSnapshot> => ({
      uniqueModelId: createUniqueModelId(model.providerId, model.modelId),
      providerId: model.providerId,
      modelId: model.modelId,
      apiModelId: `${model.modelId}-api`,
      name: 'Selected Model',
    }),
  );
  const runtime = new FakeRuntime({
    modelPreflight: {
      contextWindow: 128_000,
      inputModalities: ['text', 'image'],
      maxInputTokens: 120_000,
      maxOutputTokens: 8_000,
      supportsTools: true,
    },
  });
  const preflightModel = jest.spyOn(runtime, 'preflightModel');
  const askUser = jest.fn(async () => {
    throw new Error('Preparation never asks the user.');
  });
  const dependencies: TurnPreparationDependencies = {
    agents: { getAgent },
    askUser,
    documentParserMode: () => 'anydoc',
    files,
    inferenceModel: resolveInferenceModel,
    runtime,
    runtimeTools: { resolve: resolveRuntimeTools },
    store: {
      getLatestContextCheckpoint,
      getSession,
      loadRuntimeTurnContext,
      loadSkillActivations,
      loadWorkflowLoads,
      loadDispatchedDesktopSessions,
    },
    systemCapabilities: { getTools: getSystemTools },
  };

  return {
    askUser,
    configuredTool,
    dependencies,
    files,
    getAgent,
    getLatestContextCheckpoint,
    getSession,
    getSystemTools,
    loadRuntimeTurnContext,
    loadSkillActivations,
    loadWorkflowLoads,
    loadDispatchedDesktopSessions,
    preflightModel,
    resolveInferenceModel,
    resolveRuntimeTools,
    runtime,
    systemTool,
  };
}

function textInput(): AgentSubmitMessageInput {
  return {
    sessionId: SESSION_ID,
    userMessageId: 'user-1',
    assistantMessageId: 'assistant-1',
    parts: [{ type: 'text', text: 'Continue.' }],
  };
}

function fact(
  fileEntryId: FileEntryId,
  name: string,
  mediaType: string,
  size: number,
): ManagedFileFact {
  return { fileEntryId, mediaType, name, size };
}

function tool(providerName: string, approval: RuntimeTool['approval']): RuntimeTool {
  return {
    ref: { source: 'builtin', capabilityId: providerName },
    providerName,
    displayName: providerName,
    description: `${providerName} description`,
    inputSchema: { type: 'object' },
    approval,
    execute: async () => ({ value: null, artifacts: [] }),
  };
}

function textMessage(id: string, turnId: string): AgentMessageView {
  return {
    id,
    sessionId: SESSION_ID,
    turnId,
    role: 'user',
    status: 'success',
    parts: [{ id: `${id}-part`, type: 'text', text: 'Later message.', state: 'done' }],
    stats: null,
    modelId: null,
    inferenceSnapshot: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

describe('Auto model routing', () => {
  function autoCloudState(enabled = true, maxContext = 16_000): CloudState {
    return {
      phase: 'ready',
      account: {
        measured_at: NOW,
        account: { id: 'u1', status: 'active' },
        device: { id: 'd1' },
        entitlements: [],
        quota_pools: [],
      },
      plans: null,
      isRefreshing: false,
      models: callableCloudModels('auto-primary', 'auto-backup', 'small-window', 'large-window'),
      autoPolicy: parseCloudAutoModelPolicy({
        schema_version: 1,
        enabled,
        router_mode: 'policy',
        scope: 'plan',
        plan_id: 'p1',
        revision: 2,
        auto_model: {
          id: CLOUD_AUTO_MODEL_ID,
          display_name: '默认',
          description: '',
          is_default: true,
          is_free: false,
          capabilities: ['function-call'],
          available_features: ['agent'],
          context_window: maxContext,
          max_output_tokens: 4_096,
        },
        default_profile: 'agent',
        session_stickiness: { mode: 'upgrade_only', reset_on_policy_revision_change: false },
        fallback: { max_attempts: 2, retry_on_errors: ['timeout'], only_before_first_token: true },
        profiles: {
          agent: {
            candidates: [
              {
                model_id: 'auto-primary',
                display_name: 'Auto Primary',
                endpoint_type: 'anthropic-messages',
                health: 'healthy',
                is_free: false,
                capabilities: ['function-call', 'reasoning'],
                context_window: maxContext,
                max_output_tokens: 4_096,
              },
              {
                model_id: 'auto-backup',
                display_name: 'Auto Backup',
                endpoint_type: 'openai-chat-completions',
                health: 'healthy',
                is_free: false,
                capabilities: ['function-call', 'reasoning'],
                context_window: maxContext,
                max_output_tokens: 4_096,
              },
            ],
            fallback_model_ids: [],
          },
        },
      }),
    };
  }

  test('validates Auto eligibility pre-submit, sets virtual auto placeholder, and attaches compact autoRouting', async () => {
    const harness = createHarness();
    const autoAgent: AgentDefinition = {
      ...AGENT,
      model: { providerId: CLOUD_PROVIDER_ID, modelId: CLOUD_AUTO_MODEL_ID },
      options: { reasoningEffort: 'high', maxOutputTokens: 2_048 },
    };
    harness.getAgent.mockResolvedValue(autoAgent);
    const getSessionAutoModelChoice = jest.fn(async () => ({
      identityKey: 'account:u1',
      modelId: 'auto-backup',
      version: 'plan/p1/2',
    }));
    const refreshAutoPolicy = jest.fn(async () => {});
    const cloudState = autoCloudState(true);
    const deps: TurnPreparationDependencies = {
      ...harness.dependencies,
      cloud: {
        getState: () => cloudState,
        refreshAutoPolicy,
        getAutoIdentityKey: () => 'account:u1',
        getAutoModelEpoch: () => 3,
      },
      store: {
        ...harness.dependencies.store,
        getSessionAutoModelChoice,
      },
    };

    const plan = await prepareTurn(deps, textInput(), new AbortController().signal);
    expect(refreshAutoPolicy).toHaveBeenCalledWith('if-stale');
    // Sticky lookup and full context routing run once in Pi with real context.messages.
    expect(getSessionAutoModelChoice).not.toHaveBeenCalled();
    expect(plan.autoRouting).toEqual({
      identityKey: 'account:u1',
      epoch: 3,
      sendsFiles: false,
      reasoningPreference: 'required',
      maxOutputTokens: 2_048,
    });
    expect(plan.inferenceSnapshot.model).toMatchObject({
      providerId: CLOUD_PROVIDER_ID,
      modelId: CLOUD_AUTO_MODEL_ID,
      uniqueModelId: `${CLOUD_PROVIDER_ID}::${CLOUD_AUTO_MODEL_ID}`,
      name: '默认',
    });
  });

  test('rejects oversized immediate input before reservation when no candidate window fits', async () => {
    const harness = createHarness();
    const autoAgent: AgentDefinition = {
      ...AGENT,
      model: { providerId: CLOUD_PROVIDER_ID, modelId: CLOUD_AUTO_MODEL_ID },
      options: {},
    };
    harness.getAgent.mockResolvedValue(autoAgent);
    const enabledState = autoCloudState(true, 8_192);
    await expect(
      prepareTurn(
        {
          ...harness.dependencies,
          cloud: { getState: () => enabledState, getAutoIdentityKey: () => 'guest' },
        },
        { ...textInput(), parts: [{ type: 'text', text: 'a'.repeat(30_000) }] },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ view: { code: 'CAPABILITY_UNSUPPORTED' } });
  });

  test('rejects before reservation when Auto policy is disabled or no candidate fits', async () => {
    const harness = createHarness();
    const autoAgent: AgentDefinition = {
      ...AGENT,
      model: { providerId: CLOUD_PROVIDER_ID, modelId: CLOUD_AUTO_MODEL_ID },
      options: { maxOutputTokens: 100_000 },
    };
    harness.getAgent.mockResolvedValue(autoAgent);

    const disabledState = autoCloudState(false);
    await expect(
      prepareTurn(
        {
          ...harness.dependencies,
          cloud: { getState: () => disabledState, getAutoIdentityKey: () => 'guest' },
        },
        textInput(),
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ view: { code: 'EXECUTION_UNAVAILABLE' } });

    const enabledState = autoCloudState(true);
    await expect(
      prepareTurn(
        {
          ...harness.dependencies,
          cloud: { getState: () => enabledState, getAutoIdentityKey: () => 'guest' },
        },
        textInput(),
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ view: { code: 'CAPABILITY_UNSUPPORTED' } });
  });
});

describe('cross-turn root write_file reuse through prepareDurableTurn', () => {
  test('reuses a historical authorized root file even when availableFiles is empty', async () => {
    const harness = createHarness();
    const plan = await prepareDurableTurn(
      harness.dependencies,
      textInput(),
      [FILE_ENTRY_ID],
      new AbortController().signal,
    );
    expect(plan.resources.fileEntryIds.has(FILE_ENTRY_ID)).toBe(true);
    expect(plan.resources.availableFiles.has(FILE_ENTRY_ID)).toBe(false);

    const library = {
      contains: jest.fn(async () => false),
      fileForEntry: jest.fn(async () => ({
        id: FILE_ENTRY_ID,
        name: 'report.md',
        nameKey: 'report.md',
        folderId: null,
        currentEntryId: FILE_ENTRY_ID,
      })),
      resolvePath: jest.fn(),
    };
    const nextEntry = FileEntrySchema.parse({
      id: '00000000-0000-7000-8000-000000000099',
      filename: 'report.md',
      mediaType: 'text/markdown',
      size: 2,
      provenance: 'generated',
      createdAt: 2,
      updatedAt: 2,
    });
    const content = {
      createFileEntry: jest.fn(),
      createTextEntry: jest.fn(async () => nextEntry),
      rewriteTextEntry: jest.fn(),
    };
    const resolver = {
      readAsBytes: jest.fn(),
      resolveAvailable: jest.fn(
        async () =>
          new Map([
            [
              FILE_ENTRY_ID,
              {
                fileEntryId: FILE_ENTRY_ID,
                name: 'report.md',
                size: 2,
                mediaType: 'text/markdown',
                revision: 7,
              },
            ],
          ]),
      ),
    };
    const access = new WorkspaceFileAccess(
      null,
      plan.resources,
      library as unknown as FileLibraryService,
      content,
      resolver,
    );
    const result = await access.write(
      { name: 'report.md', data: 'v2', mediaType: 'text/markdown' },
      new AbortController().signal,
    );
    expect(result).toMatchObject({
      effect: 'version_created',
      sourceFileEntryId: FILE_ENTRY_ID,
      previousRevision: 7,
    });
    expect(content.createTextEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        baseFileEntryId: FILE_ENTRY_ID,
        baseUpdatedAt: 7,
        folderId: null,
        expectedName: 'report.md',
      }),
      expect.any(AbortSignal),
    );
  });
});
