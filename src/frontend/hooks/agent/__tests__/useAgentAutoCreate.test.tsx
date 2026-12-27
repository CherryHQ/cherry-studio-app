import { MODEL_CAPABILITY } from '@cherrystudio/provider-registry';
import { act, create } from 'react-test-renderer';

import type {
  AgentAutoConfigureModule,
  AgentAutoConfigureResult,
} from '@/shared/contracts/agentAutoConfigure';
import type { McpServer } from '@/shared/data/types/mcpServer';
import { type Model, createUniqueModelId } from '@/shared/data/types/model';
import type { SkillListItem } from '@/shared/data/types/skill';

import { useAgentAutoCreate, useCelebrationHold } from '../useAgentAutoCreate';

const chatModel: Model = {
  id: createUniqueModelId('openai', 'gpt-5'),
  providerId: 'openai',
  modelId: 'gpt-5',
  name: 'GPT-5',
  capabilities: [],
  isEnabled: true,
  isHidden: false,
  isDeprecated: false,
  supportsStreaming: true,
};

const mockGenerate = jest.fn<
  ReturnType<AgentAutoConfigureModule['generate']>,
  Parameters<AgentAutoConfigureModule['generate']>
>();
const mockCreateAgent = jest.fn();
const mockSetAgentAvatar = jest.fn();
const mockReplaceAgentToolBindings = jest.fn();
const mockReplaceAgentSkills = jest.fn();
const mockHapticsSuccess = jest.fn();

jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({
    generate: (...args: Parameters<AgentAutoConfigureModule['generate']>) => mockGenerate(...args),
  }),
}));

jest.mock('@cherrystudio/ui/haptics', () => ({
  haptics: {
    selection: jest.fn(),
    success: (...args: unknown[]) => mockHapticsSuccess(...args),
  },
}));

jest.mock('../useAgents', () => ({
  useAgentMutations: () => ({
    createAgent: (...args: unknown[]) => mockCreateAgent(...args),
    setAgentAvatar: (...args: unknown[]) => mockSetAgentAvatar(...args),
  }),
}));

jest.mock('../useAgentToolBindings', () => ({
  useAgentToolBindingMutations: () => ({
    replaceAgentToolBindings: (...args: unknown[]) => mockReplaceAgentToolBindings(...args),
  }),
}));

jest.mock('@/frontend/hooks/skill', () => ({
  useSkillMutations: () => ({
    replaceAgentSkills: (...args: unknown[]) => mockReplaceAgentSkills(...args),
  }),
}));

const servers = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'GitHub',
    isEnabled: true,
    origin: 'remote',
    endpointUrl: 'https://example.com/mcp',
    disabledTools: [],
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
] as unknown as McpServer[];

const skills = [
  {
    id: '22222222-2222-4222-8222-222222222222',
    name: 'code-review',
    description: 'Review diffs',
    isEnabled: true,
    isPackageMissing: false,
  },
] as unknown as SkillListItem[];

const savedAgent = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  name: 'Reviewer',
  avatar: 'cherry-ip:fox:cobalt',
  avatarUri: null,
  model: 'openai::gpt-5',
  mode: 'standard',
  toolApprovalMode: 'default',
};

const emojiDraft = {
  avatar: '👩🏽‍💻',
  avatarUri: null,
  name: 'Reviewer',
  purpose: 'Review PRs',
  model: chatModel,
};

function mountAutoCreate(onAvatarSaveFailed?: () => void) {
  let api!: ReturnType<typeof useAgentAutoCreate>;
  function Harness() {
    api = useAgentAutoCreate({ servers, skills, onAvatarSaveFailed });
    return null;
  }
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(<Harness />);
  });
  return {
    getApi: () => api,
    unmount: () => {
      act(() => {
        tree.unmount();
      });
    },
  };
}

describe('useAgentAutoCreate', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCreateAgent.mockResolvedValue(savedAgent);
    mockSetAgentAvatar.mockResolvedValue({
      ...savedAgent,
      avatar: 'agent-avatar-file:saved.webp',
      avatarUri: 'file:///documents/agent-avatars/saved.webp',
    });
    mockReplaceAgentToolBindings.mockResolvedValue({
      items: [{ enabled: true, serverId: servers[0].id }],
    });
    mockReplaceAgentSkills.mockResolvedValue({
      items: [{ isEnabled: true, skillId: skills[0].id }],
    });
  });

  it('creates agent with generated config, binds tools/skills, and uploads custom avatar URI', async () => {
    mockGenerate.mockResolvedValueOnce({
      status: 'generated',
      draft: {
        description: 'Reviews diffs concisely.',
        instructions: '# Reviewer\nInspect diffs carefully.',
        mode: 'standard',
        toolApprovalMode: 'default',
        mcpServerIds: ['11111111-1111-4111-8111-111111111111'],
        skillIds: ['22222222-2222-4222-8222-222222222222'],
      },
    });

    const { getApi, unmount } = mountAutoCreate();
    let result!: Awaited<ReturnType<ReturnType<typeof useAgentAutoCreate>['start']>>;

    await act(async () => {
      result = await getApi().start({
        avatar: 'cherry-ip:fox:cobalt',
        avatarUri: 'file:///picked-photo.png',
        name: 'Reviewer',
        purpose: 'Review PRs',
        model: chatModel,
      });
    });

    expect(mockCreateAgent).toHaveBeenCalledWith({
      instructions: '# Reviewer\nInspect diffs carefully.',
      mode: 'standard',
      model: 'openai::gpt-5',
      name: 'Reviewer',
      toolApprovalMode: 'default',
    });
    expect(mockSetAgentAvatar).toHaveBeenCalledWith(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'file:///picked-photo.png',
    );
    expect(mockReplaceAgentToolBindings).toHaveBeenCalledWith(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      [
        {
          approval: 'ask',
          enabled: true,
          serverId: '11111111-1111-4111-8111-111111111111',
          source: 'mcp',
        },
      ],
    );
    expect(mockReplaceAgentSkills).toHaveBeenCalledWith('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', [
      { isEnabled: true, skillId: '22222222-2222-4222-8222-222222222222' },
    ]);
    expect(mockHapticsSuccess).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      status: 'created',
      summary: {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        name: 'Reviewer',
        avatar: 'agent-avatar-file:saved.webp',
        avatarUri: 'file:///documents/agent-avatars/saved.webp',
        description: 'Reviews diffs concisely.',
        instructionsState: 'generated',
        model: 'openai::gpt-5',
        mode: 'standard',
        toolApprovalMode: 'default',
        mcpServerNames: ['GitHub'],
        skillNames: ['code-review'],
        usedFallback: false,
      },
    });
    unmount();
  });

  it('keeps an explicitly selected image model in standard mode when the generated mode is text-only', async () => {
    mockGenerate.mockResolvedValueOnce({
      status: 'generated',
      draft: {
        description: 'Images',
        instructions: 'Draw',
        mode: 'pure',
        toolApprovalMode: 'default',
        mcpServerIds: [],
        skillIds: [],
      },
    });
    const { getApi, unmount } = mountAutoCreate();
    const id = createUniqueModelId('openai', 'image');
    mockCreateAgent.mockResolvedValueOnce({
      ...savedAgent,
      id: 'agent',
      name: 'Images',
      model: id,
    });
    await act(async () => {
      const result = await getApi().start({
        avatar: 'cherry-ip:fox:cobalt',
        avatarUri: null,
        name: 'Images',
        purpose: 'Draw',
        model: {
          ...chatModel,
          id,
          modelId: 'image',
          capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
        },
      });
      expect(result).toMatchObject({ status: 'created', summary: { mode: 'standard', model: id } });
    });
    expect(mockCreateAgent).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'standard', model: id }),
    );
    unmount();
  });

  it('silently falls back to user purpose and default settings when backend falls back', async () => {
    mockGenerate.mockResolvedValueOnce({ status: 'fallback', reason: 'model-unavailable' });

    const { getApi, unmount } = mountAutoCreate();
    let result!: Awaited<ReturnType<ReturnType<typeof useAgentAutoCreate>['start']>>;

    await act(async () => {
      result = await getApi().start({
        avatar: 'cherry-ip:sprout:emerald',
        avatarUri: null,
        name: 'Writer',
        purpose: 'Help draft clear emails.',
        model: chatModel,
      });
    });

    expect(mockCreateAgent).toHaveBeenCalledWith({
      avatar: 'cherry-ip:sprout:emerald',
      instructions: 'Help draft clear emails.',
      mode: 'standard',
      model: 'openai::gpt-5',
      name: 'Writer',
      toolApprovalMode: 'auto',
    });
    expect(mockReplaceAgentToolBindings).not.toHaveBeenCalled();
    expect(mockReplaceAgentSkills).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      status: 'created',
      summary: {
        instructionsState: 'filled',
        usedFallback: true,
        mcpServerNames: [],
        skillNames: [],
      },
    });
    unmount();
  });

  it('creates a joined emoji directly and reports failed bindings separately from no bindings', async () => {
    mockGenerate.mockResolvedValueOnce({
      status: 'generated',
      draft: {
        description: 'Reviews diffs.',
        instructions: 'Review the code.',
        mode: 'standard',
        toolApprovalMode: 'default',
        mcpServerIds: [servers[0].id],
        skillIds: [skills[0].id],
      },
    });
    mockCreateAgent.mockResolvedValueOnce({ ...savedAgent, avatar: emojiDraft.avatar });
    mockReplaceAgentToolBindings.mockRejectedValueOnce(new Error('unavailable'));
    mockReplaceAgentSkills.mockResolvedValueOnce({ items: [] });
    const { getApi, unmount } = mountAutoCreate();
    await act(async () => {
      expect(await getApi().start(emojiDraft)).toMatchObject({
        status: 'created',
        summary: {
          avatar: emojiDraft.avatar,
          avatarUri: null,
          mcpServerNames: null,
          skillNames: [],
        },
      });
    });
    expect(mockCreateAgent).toHaveBeenCalledWith(
      expect.objectContaining({ avatar: emojiDraft.avatar }),
    );
    expect(mockSetAgentAvatar).not.toHaveBeenCalled();
    unmount();
  });

  it('keeps the saved avatar instead of showing a temporary image after upload failure', async () => {
    mockGenerate.mockResolvedValueOnce({ status: 'fallback', reason: 'model-unavailable' });
    mockCreateAgent.mockResolvedValueOnce({ ...savedAgent, avatar: null });
    mockSetAgentAvatar.mockRejectedValueOnce(new Error('file unavailable'));
    const onFailure = jest.fn();
    const { getApi, unmount } = mountAutoCreate(onFailure);
    await act(async () => {
      const result = await getApi().start({ ...emojiDraft, avatarUri: 'file:///temporary.jpg' });
      expect(result).toMatchObject({
        status: 'created',
        summary: { avatar: null, avatarUri: null },
      });
    });
    expect(onFailure).toHaveBeenCalledTimes(1);
    expect(mockCreateAgent).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('ignores a late generation result after cancel and an immediate retry', async () => {
    let finishFirst!: (value: AgentAutoConfigureResult) => void;
    mockGenerate
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishFirst = resolve;
          }),
      )
      .mockResolvedValueOnce({ status: 'fallback', reason: 'model-unavailable' });
    const { getApi, unmount } = mountAutoCreate();
    await act(async () => {
      const first = getApi().start({ ...emojiDraft, name: 'Cancelled' });
      expect(getApi().cancel()).toBe(true);
      const retry = getApi().start(emojiDraft);
      finishFirst({ status: 'fallback', reason: 'failed' });
      expect(await first).toEqual({ status: 'cancelled' });
      expect(await retry).toMatchObject({ status: 'created' });
    });
    expect(mockCreateAgent).toHaveBeenCalledTimes(1);
    expect(mockCreateAgent).toHaveBeenCalledWith(
      expect.objectContaining({ name: emojiDraft.name }),
    );
    expect(getApi().progress.phase).toBe('ready');
    unmount();
  });

  it('rejects duplicate starts and late cancellation once the create request is in flight', async () => {
    mockGenerate.mockResolvedValueOnce({ status: 'fallback', reason: 'model-unavailable' });
    let finishSave!: (value: typeof savedAgent) => void;
    mockCreateAgent.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSave = resolve;
        }),
    );
    const { getApi, unmount } = mountAutoCreate();
    let pending!: ReturnType<ReturnType<typeof useAgentAutoCreate>['start']>;
    await act(async () => {
      pending = getApi().start(emojiDraft);
    });
    expect(getApi().progress.phase).toBe('saving');
    await act(async () => {
      expect(getApi().cancel()).toBe(false);
      expect(await getApi().start(emojiDraft)).toEqual({ status: 'cancelled' });
      finishSave(savedAgent);
      expect(await pending).toMatchObject({ status: 'created' });
    });
    expect(mockGenerate).toHaveBeenCalledTimes(1);
    expect(mockCreateAgent).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('aborts cleanly on cancel and never creates an Agent', async () => {
    mockGenerate.mockImplementationOnce(
      (_input, opts) =>
        new Promise((_resolve, reject) => {
          opts?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );

    const { getApi, unmount } = mountAutoCreate();
    let result!: Awaited<ReturnType<ReturnType<typeof useAgentAutoCreate>['start']>>;

    const pending = act(async () => {
      const startPromise = getApi().start({
        avatar: 'cherry-ip:sprout:emerald',
        avatarUri: null,
        name: 'Writer',
        purpose: '',
        model: chatModel,
      });
      getApi().cancel();
      result = await startPromise;
    });

    await pending;
    expect(result).toEqual({ status: 'cancelled' });
    expect(mockCreateAgent).not.toHaveBeenCalled();
    unmount();
  });

  it('returns save-failed when local createAgent persistence rejects', async () => {
    mockGenerate.mockResolvedValueOnce({ status: 'fallback', reason: 'failed' });
    mockCreateAgent.mockRejectedValueOnce(new Error('db write error'));

    const { getApi, unmount } = mountAutoCreate();
    let result!: Awaited<ReturnType<ReturnType<typeof useAgentAutoCreate>['start']>>;

    await act(async () => {
      result = await getApi().start({
        avatar: 'cherry-ip:sprout:emerald',
        avatarUri: null,
        name: 'Writer',
        purpose: '',
        model: chatModel,
      });
    });

    expect(result).toEqual({ status: 'save-failed' });
    unmount();
  });
});

describe('useCelebrationHold', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('holds true for the configured duration and then settles to false', () => {
    let latest = false;
    function Harness({ active }: { active: boolean }) {
      latest = useCelebrationHold(active, 3500);
      return null;
    }

    let tree!: ReturnType<typeof create>;
    act(() => {
      tree = create(<Harness active={false} />);
    });
    expect(latest).toBe(false);

    act(() => {
      tree.update(<Harness active />);
    });
    expect(latest).toBe(true);

    act(() => {
      jest.advanceTimersByTime(3500);
    });
    expect(latest).toBe(false);
    act(() => {
      tree.unmount();
    });
  });
});
