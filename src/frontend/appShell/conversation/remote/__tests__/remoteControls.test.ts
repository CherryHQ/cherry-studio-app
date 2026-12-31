import type {
  RemoteAgentDetail,
  RemoteAgentSource,
  RemoteSessionSnapshot,
  RemoteSessionView,
  RemoteSourceState,
} from '@/shared/contracts/remoteAgent';

import type { AgentRef, AgentSummary } from '../../contracts';
import { createRemoteConversationSession } from '../createRemoteConversationSession';
import { createRemoteConversationSource } from '../createRemoteConversationSource';
import {
  buildDraftEffortSelection,
  buildFallbackRemoteAgentDetail,
  getRemoteAgentControlCapabilities,
  isFullAccessPermissionMode,
  resolveRemoteEffortSelection,
} from '../remoteControls';

describe('remoteControls helpers', () => {
  it('detects full-access permission mode accurately', () => {
    expect(isFullAccessPermissionMode('bypassPermissions')).toBe(true);
    expect(isFullAccessPermissionMode('auto')).toBe(false);
    expect(isFullAccessPermissionMode('plan')).toBe(false);
    expect(isFullAccessPermissionMode(undefined)).toBe(false);
  });

  it('derives agent control capabilities from agentType consistently across local, built-in, and legacy hosts', () => {
    expect(getRemoteAgentControlCapabilities('local')).toEqual({
      supportsDraftEffort: true,
      supportsAgentLevelEffort: false,
      supportsAgentServiceTier: false,
      supportsResetToCliDefault: true,
    });
    expect(getRemoteAgentControlCapabilities('claude-code')).toEqual({
      supportsDraftEffort: false,
      supportsAgentLevelEffort: true,
      supportsAgentServiceTier: true,
      supportsResetToCliDefault: false,
    });
    expect(getRemoteAgentControlCapabilities('pi-durable')).toEqual({
      supportsDraftEffort: false,
      supportsAgentLevelEffort: true,
      supportsAgentServiceTier: true,
      supportsResetToCliDefault: false,
    });
    expect(getRemoteAgentControlCapabilities(undefined)).toEqual({
      supportsDraftEffort: false,
      supportsAgentLevelEffort: false,
      supportsAgentServiceTier: false,
      supportsResetToCliDefault: false,
    });
  });

  it('clamps effort values cleanly across models and falls back to model defaults', () => {
    const codexCatalog = {
      controlId: 'codex-effort',
      defaultValue: 'medium',
      options: [
        { value: 'low', name: 'Low' },
        { value: 'medium', name: 'Medium' },
        { value: 'high', name: 'High' },
        { value: 'xhigh', name: 'Extra High' },
      ],
    };

    expect(resolveRemoteEffortSelection(codexCatalog, 'high')).toBe('high');
    expect(resolveRemoteEffortSelection(codexCatalog, 'HIGH')).toBe('high');
    expect(resolveRemoteEffortSelection(codexCatalog, 'max')).toBe('xhigh');
    expect(resolveRemoteEffortSelection(codexCatalog, 'unknown-custom')).toBe('medium');
    expect(
      resolveRemoteEffortSelection(
        {
          defaultValue: 'medium',
          options: [
            { value: 'none', name: 'None' },
            { value: 'medium', name: 'Medium' },
          ],
        },
        'off',
      ),
    ).toBe('none');
    expect(
      resolveRemoteEffortSelection(
        {
          defaultValue: 'medium',
          options: [
            { value: 'off', name: 'Off' },
            { value: 'low', name: 'Low' },
            { value: 'medium', name: 'Medium' },
          ],
        },
        'none',
      ),
    ).toBe('off');
    expect(resolveRemoteEffortSelection(codexCatalog, undefined)).toBe('medium');

    expect(buildDraftEffortSelection(codexCatalog, 'xhigh', 'gpt-5.4')).toEqual({
      controlId: 'codex-effort',
      value: 'xhigh',
      modelId: 'gpt-5.4',
    });
    expect(
      buildDraftEffortSelection(
        { options: [{ value: 'default', name: 'Default' }] },
        'default',
        'gpt-5.4',
      ),
    ).toBeUndefined();
  });

  it('builds a read-only fallback RemoteAgentDetail from AgentSummary', () => {
    const agent: AgentSummary = {
      id: 'a1',
      ref: 'agent:a1' as AgentRef,
      name: 'Claude Code',
      agentType: 'local',
      presetId: 'claude',
      permissionMode: 'plan',
      configuration: 'available',
      modelName: 'Claude Sonnet',
      modelIdentity: { providerId: 'local-agent:claude', modelId: 'sonnet' },
      modelSource: 'local-native',
      modelIconId: 'claude-sonnet-4-6',
      modelProviderIconHint: 'anthropic',
    };

    expect(buildFallbackRemoteAgentDetail(agent)).toEqual({
      id: 'a1',
      agentType: 'local',
      name: 'Claude Code',
      presetId: 'claude',
      modelDefaultKind: 'explicit',
      permission: {
        status: 'unavailable',
        currentMode: 'plan',
        options: [],
      },
      model: {
        providerId: 'local-agent:claude',
        modelId: 'sonnet',
        name: 'Claude Sonnet',
        source: 'local-native',
        iconModelId: 'claude-sonnet-4-6',
        providerIconHint: 'anthropic',
      },
    });
  });
});

describe('createRemoteConversationSession control actions', () => {
  function createHarness(state: RemoteSourceState, initial: RemoteSessionView) {
    let observer: ((snapshot: RemoteSessionSnapshot) => void) | undefined;
    const setSessionModel = jest.fn(async (_sessionId, model) => ({
      ...initial,
      controls: {
        ...initial.controls,
        modelSelection: 'selectable' as const,
        modelOverride: model !== null,
        model: model ? { ...model, name: 'GPT-5.4' } : null,
      },
    }));
    const setSessionEffort = jest.fn(async ({ value }) => ({
      ...initial,
      controls: {
        ...initial.controls,
        effort: initial.controls?.effort
          ? { ...initial.controls.effort, currentValue: value }
          : undefined,
      },
    }));

    const source = {
      scope: 'scope-1',
      draftScope: 'draft-1',
      tasks: {} as RemoteAgentSource['tasks'],
      getState: () => state,
      subscribeState: () => () => {},
      subscribeOperations: () => () => {},
      getCommands: () => [],
      getStarts: () => [],
      getDispatch: () => undefined,
      peekSession: () => undefined,
      subscribeReads: () => () => {},
      readSession: jest.fn(async () => initial),
      observe: (_sessionId: string, listener: (snapshot: RemoteSessionSnapshot) => void) => {
        observer = listener;
        listener({
          session: initial,
          current: true,
          messages: [],
          executions: [],
          interactions: [],
        });
        return () => {
          observer = undefined;
        };
      },
      setSessionModel,
      setSessionEffort,
    } as unknown as RemoteAgentSource;

    const session = createRemoteConversationSession(
      source,
      { source: { kind: 'desktop', connectionId: 'd1' }, sessionId: initial.id },
      initial,
      () => {},
      () => {},
    );
    const release = session.activate();
    return {
      session,
      release,
      setSessionModel,
      setSessionEffort,
      emit: (s: RemoteSessionSnapshot) => observer?.(s),
    };
  }

  it('omits session control actions when desktop controls are unavailable or absent', () => {
    const initial: RemoteSessionView = {
      id: 's1',
      agentId: 'a1',
      workspaceId: 'w1',
      title: 'Chat',
      updatedAt: '2026-12-28T00:00:00.000Z',
      historyVersion: '1',
    };
    const { session, release } = createHarness({ status: 'ready', agentControls: false }, initial);
    const snapshot = session.state.getSnapshot();
    expect(snapshot.agentControls).toBe(false);
    expect(snapshot.actions.setModel).toBeUndefined();
    expect(snapshot.actions.setEffort).toBeUndefined();
    release();
    session.dispose();
  });

  it('enables idle-gated session control mutations when session.controls is present and supports clearing model override', async () => {
    const initial: RemoteSessionView = {
      id: 's1',
      agentId: 'a1',
      workspaceId: 'w1',
      title: 'Chat',
      updatedAt: '2026-12-28T00:00:00.000Z',
      historyVersion: '1',
      controls: {
        modelSelection: 'selectable',
        model: { providerId: 'local-agent:codex', modelId: 'gpt-5.3', name: 'GPT-5.3' },
        effort: {
          controlId: 'codex-effort',
          modelId: 'gpt-5.3',
          currentValue: 'medium',
          application: 'session',
          options: [
            { value: 'low', name: 'Low' },
            { value: 'medium', name: 'Medium' },
            { value: 'high', name: 'High' },
          ],
        },
      },
    };
    const { session, release, setSessionModel, setSessionEffort, emit } = createHarness(
      { status: 'ready' },
      initial,
    );

    expect(session.state.getSnapshot().actions.setModel?.availability).toEqual({
      state: 'enabled',
    });

    const modelOutcome = await session.state
      .getSnapshot()
      .actions.setModel!.execute({ providerId: 'local-agent:codex', modelId: 'gpt-5.4' });
    expect(modelOutcome).toEqual({ state: 'applied', value: undefined });
    expect(setSessionModel).toHaveBeenCalledWith('s1', {
      providerId: 'local-agent:codex',
      modelId: 'gpt-5.4',
    });
    expect(session.state.getSnapshot().controls?.model?.modelId).toBe('gpt-5.4');

    const clearOutcome = await session.state.getSnapshot().actions.setModel!.execute(null);
    expect(clearOutcome).toEqual({ state: 'applied', value: undefined });
    expect(setSessionModel).toHaveBeenLastCalledWith('s1', null);
    expect(session.state.getSnapshot().controls?.modelOverride).toBe(false);

    const effortOutcome = await session.state
      .getSnapshot()
      .actions.setEffort!.execute({ controlId: 'codex-effort', value: 'high', modelId: 'gpt-5.3' });
    expect(effortOutcome).toEqual({ state: 'applied', value: undefined });
    expect(setSessionEffort).toHaveBeenCalledWith({
      sessionId: 's1',
      controlId: 'codex-effort',
      value: 'high',
      modelId: 'gpt-5.3',
    });
    expect(session.state.getSnapshot().controls?.effort?.currentValue).toBe('high');

    // While an execution is running, idle-gated control actions become disabled.
    emit({
      session: initial,
      current: true,
      messages: [],
      executions: [{ id: 'exec-1', state: 'running' }],
      interactions: [],
    });
    expect(session.state.getSnapshot().actions.setModel?.availability).toEqual({
      state: 'disabled',
      reason: 'busy',
    });
    expect(session.state.getSnapshot().actions.setEffort?.availability).toEqual({
      state: 'disabled',
      reason: 'busy',
    });

    release();
    session.dispose();
  });

  it('exposes session lifecycle preview actions, search filter, and guards concurrent row mutations', async () => {
    const updateSession = jest.fn(
      async (patch: {
        sessionId: string;
        title?: string;
        pinned?: boolean;
        completed?: boolean;
      }): Promise<RemoteSessionView> => ({
        id: patch.sessionId,
        agentId: 'a1',
        workspaceId: 'w1',
        title: patch.title ?? 'Chat',
        updatedAt: '2026-12-28T00:00:00.000Z',
        historyVersion: '1',
        pinned: patch.pinned,
      }),
    );
    const deleteSession = jest.fn(async () => undefined);
    const listSessions = jest.fn(async () => ({
      items: [
        {
          id: 's1',
          agentId: 'a1',
          workspaceId: 'w1',
          title: 'Pinned chat',
          updatedAt: '2026-12-28T00:00:00.000Z',
          historyVersion: '1',
          pinned: true,
          completedAt: '2026-12-28T01:00:00.000Z',
        },
      ],
    }));

    const remote = {
      scope: 'scope-1',
      draftScope: 'draft-1',
      tasks: {} as RemoteAgentSource['tasks'],
      getState: () => ({ status: 'ready' as const, sessionManagement: true }),
      subscribeState: () => () => {},
      subscribeOperations: () => () => {},
      getCommands: () => [],
      getStarts: () => [],
      getDispatch: () => undefined,
      dispose: jest.fn(),
      listSessions,
      updateSession,
      deleteSession,
    } as unknown as RemoteAgentSource;

    // Before sessionManagement is confirmed true (e.g. older v0.14.1 desktop), previewSession
    // exposes no row mutations and supportsSessionManagement() returns false.
    const unconfirmedSource = createRemoteConversationSource('d0', {
      ...remote,
      getState: () => ({ status: 'ready' as const }),
    });
    expect(unconfirmedSource.catalog.supportsSessionManagement?.()).toBe(false);
    expect(unconfirmedSource.catalog.searchSupported?.getSnapshot()).toBe(false);
    expect(unconfirmedSource.catalog.sessionActionsRevision?.getSnapshot()).toBe(0);
    expect(
      unconfirmedSource.catalog.previewSession?.({
        source: { kind: 'desktop', connectionId: 'd0' },
        sessionId: 's1',
      }),
    ).toEqual({});
    unconfirmedSource.dispose();

    const source = createRemoteConversationSource('d1', remote);
    expect(source.catalog.supportsSessionManagement?.()).toBe(true);
    expect(source.catalog.searchSupported?.getSnapshot()).toBe(true);
    expect(source.catalog.sessionActionsRevision?.getSnapshot()).toBe(0);
    const catalogEvents: string[] = [];
    source.catalog.subscribe?.((kind) => catalogEvents.push(kind));

    const controller = new AbortController();
    const listed = await source.catalog.listSessions(
      { search: 'Pinned' },
      undefined,
      controller.signal,
    );
    expect(listSessions).toHaveBeenCalledWith(undefined, undefined, expect.any(AbortSignal), {
      search: 'Pinned',
    });
    expect(listed.items[0]).toMatchObject({
      pinned: true,
      completedAt: '2026-12-28T01:00:00.000Z',
    });

    const preview = source.catalog.previewSession!({
      source: { kind: 'desktop', connectionId: 'd1' },
      sessionId: 's1',
    });
    expect(await preview.rename!.execute({ title: 'Renamed' })).toEqual({
      state: 'applied',
      value: undefined,
    });
    const pinInFlight = Promise.withResolvers<RemoteSessionView>();
    updateSession.mockReturnValueOnce(pinInFlight.promise);
    const firstPin = preview.pin!.execute({ pinned: true });
    await expect(preview.pin!.execute({ pinned: false })).resolves.toMatchObject({
      state: 'rejected',
      failure: { code: 'conflict' },
    });
    pinInFlight.resolve({
      id: 's1',
      agentId: 'a1',
      workspaceId: 'w1',
      title: 'Renamed',
      updatedAt: '2026-12-28T00:00:00.000Z',
      historyVersion: '1',
      pinned: true,
    });
    expect(await firstPin).toEqual({ state: 'applied', value: undefined });
    expect(await preview.setCompleted!.execute({ completed: true })).toEqual({
      state: 'applied',
      value: undefined,
    });
    expect(await preview.remove!.execute(undefined)).toEqual({
      state: 'applied',
      value: undefined,
    });

    expect(updateSession).toHaveBeenCalledWith({ sessionId: 's1', title: 'Renamed' });
    expect(updateSession).toHaveBeenCalledWith({ sessionId: 's1', pinned: true });
    expect(updateSession).toHaveBeenCalledWith({ sessionId: 's1', completed: true });
    expect(deleteSession).toHaveBeenCalledWith('s1');
    expect(catalogEvents).toEqual(['sessions', 'sessions', 'sessions', 'sessions']);
    source.dispose();
  });

  it('projects cross-session attention items into live session and collapsed agent preview statuses', async () => {
    const listAgents = jest.fn(async () => ({
      items: [
        { id: 'a1', name: 'Agent 1' },
        { id: 'a2', name: 'Agent 2' },
      ],
    }));
    const listAttention = jest.fn(async () => ({
      items: [
        {
          kind: 'interaction' as const,
          sessionId: 's-approval',
          agentId: 'a1',
          sessionTitle: 'Approval Session',
          updatedAt: '2026-12-28T00:00:00.000Z',
          requestedAt: '2026-12-28T00:00:00.000Z',
          interaction: {
            id: 'i1',
            revision: '1',
            executionId: 'e1',
            toolCallId: 'tc1',
            status: 'pending' as const,
            summary: 'Run command',
            kind: 'decision' as const,
            inputDigest: 'a'.repeat(64),
          },
        },
        {
          kind: 'execution' as const,
          sessionId: 's-running',
          agentId: 'a1',
          sessionTitle: 'Running Session',
          updatedAt: '2026-12-28T00:00:00.000Z',
          executionId: 'e2',
          status: 'running' as const,
        },
        {
          kind: 'execution' as const,
          sessionId: 's-other',
          agentId: 'a2',
          sessionTitle: 'Other Agent Session',
          updatedAt: '2026-12-28T00:00:00.000Z',
          executionId: 'e3',
          status: 'running' as const,
        },
      ],
      catalogEpoch: 'ep-1',
      catalogRevision: '10',
      attentionRevision: '4',
      summary: { pendingInteractionCount: 1, activeExecutionCount: 2 },
    }));
    const syncCatalog = jest.fn(async () => ({
      catalogEpoch: 'ep-1',
      catalogRevision: '11',
      attentionRevision: '5',
      changed: true,
      domains: ['agents', 'sessions', 'attention'] as const,
      pendingInteractionCount: 1,
      activeExecutionCount: 2,
    }));

    const remote = {
      scope: 'scope-2',
      draftScope: 'draft-2',
      tasks: {} as RemoteAgentSource['tasks'],
      getState: () => ({ status: 'ready' as const, attention: true }),
      subscribeState: () => () => {},
      subscribeOperations: () => () => {},
      getCommands: () => [],
      getStarts: () => [],
      getDispatch: () => undefined,
      dispose: jest.fn(),
      listAgents,
      listAttention,
      syncCatalog,
    } as unknown as RemoteAgentSource;

    const source = createRemoteConversationSource('d1', remote);
    const {
      items: [agent1, agent2],
    } = await source.catalog.listAgents(undefined, new AbortController().signal);
    const agent1Status = source.catalog.previewAgent!(agent1!.ref);
    const agent2Status = source.catalog.previewAgent!(agent2!.ref);
    const agent1Changes = jest.fn();
    const unsubscribeAgent1 = agent1Status.subscribe(agent1Changes);
    const approvalPreview = source.catalog.previewSession!({
      source: { kind: 'desktop', connectionId: 'd1' },
      sessionId: 's-approval',
    });
    const runningPreview = source.catalog.previewSession!({
      source: { kind: 'desktop', connectionId: 'd1' },
      sessionId: 's-running',
    });

    expect(approvalPreview.status?.getSnapshot()).toBeUndefined();
    expect(agent1Status.getSnapshot()).toBeUndefined();
    // reconcile: false lets coordinators collect paginated results before applying statuses.
    await source.catalog.listAttention!(
      { reconcile: false },
      undefined,
      new AbortController().signal,
    );
    expect(approvalPreview.status?.getSnapshot()).toBeUndefined();
    expect(agent1Status.getSnapshot()).toBeUndefined();

    await source.catalog.listAttention!({}, undefined, new AbortController().signal);
    expect(approvalPreview.status?.getSnapshot()).toBe('awaiting-approval');
    expect(runningPreview.status?.getSnapshot()).toBe('running');
    expect(agent1Status.getSnapshot()).toBe('awaiting-approval');
    expect(agent2Status.getSnapshot()).toBe('running');
    expect(agent1Changes).toHaveBeenCalledTimes(1);

    // A concrete question interaction takes precedence over its own execution's coarse awaiting-approval status.
    source.catalog.reconcileAttentionStatuses?.([
      {
        kind: 'execution',
        sessionId: 's-approval',
        agentId: 'a1',
        sessionTitle: 'Question Session',
        updatedAt: '2026-12-28T00:00:00.000Z',
        executionId: 'e-question',
        status: 'awaiting-approval',
      },
      {
        kind: 'interaction',
        sessionId: 's-approval',
        agentId: 'a1',
        sessionTitle: 'Question Session',
        updatedAt: '2026-12-28T00:00:00.000Z',
        requestedAt: '2026-12-28T00:00:00.000Z',
        interaction: {
          id: 'i-q1',
          revision: '1',
          executionId: 'e-question',
          toolCallId: 't-q1',
          status: 'pending',
          summary: 'Choose directory',
          kind: 'question',
          inputDigest: 'd'.repeat(64),
        },
      },
    ]);
    expect(approvalPreview.status?.getSnapshot()).toBe('awaiting-input');
    expect(agent1Status.getSnapshot()).toBe('awaiting-input');

    source.catalog.reconcileAttentionStatuses?.([]);
    expect(agent1Status.getSnapshot()).toBeUndefined();
    expect(agent2Status.getSnapshot()).toBeUndefined();
    unsubscribeAgent1();

    const notified: string[] = [];
    source.catalog.subscribe?.((kind) => notified.push(kind));
    const synced = await source.catalog.syncCatalog!({}, new AbortController().signal);
    source.catalog.notifyCatalogChanged?.(synced.domains);
    expect(notified).toEqual(['agents', 'sessions']);
    source.dispose();
  });

  it('serializes updateAgentControls per agent at the source layer and ignores stale listSessions summary hints', async () => {
    const updateDeferred = Promise.withResolvers<RemoteAgentDetail>();
    const listSessionsDeferred = Promise.withResolvers<{ items: RemoteSessionView[] }>();
    const remote = {
      scope: 'scope-3',
      draftScope: 'draft-3',
      tasks: {} as RemoteAgentSource['tasks'],
      getState: () => ({ status: 'ready' as const, attention: true, agentControls: true }),
      subscribeState: () => () => {},
      subscribeOperations: () => () => {},
      getCommands: () => [],
      getStarts: () => [],
      getDispatch: () => undefined,
      dispose: jest.fn(),
      listAgents: jest.fn(async () => ({
        items: [{ id: 'a1', name: 'Codex' }],
      })),
      listSessions: jest.fn(() => listSessionsDeferred.promise),
      listAttention: jest.fn(),
      updateAgentControls: jest.fn(() => updateDeferred.promise),
    } as unknown as RemoteAgentSource;

    const source = createRemoteConversationSource('d3', remote);
    const {
      items: [agent],
    } = await source.catalog.listAgents(undefined, new AbortController().signal);
    const updatingReadable = source.catalog.observeAgentControlsUpdating!(agent!.ref);
    const updatingEvents = jest.fn();
    const unsubUpdating = updatingReadable.subscribe(updatingEvents);

    expect(updatingReadable.getSnapshot()).toBe(false);
    const firstUpdate = source.catalog.updateAgentControls!(agent!.ref, {
      permissionMode: 'plan',
    });
    expect(updatingReadable.getSnapshot()).toBe(true);
    await expect(
      source.catalog.updateAgentControls!(agent!.ref, { permissionMode: 'auto' }),
    ).rejects.toMatchObject({ failure: { code: 'conflict' } });
    // Rejected duplicate must keep the lock held until the first update finishes.
    expect(updatingReadable.getSnapshot()).toBe(true);

    updateDeferred.resolve({
      id: 'a1',
      agentType: 'local',
      name: 'Codex',
      model: null,
      modelDefaultKind: 'native-default',
      permission: { status: 'available', currentMode: 'plan', options: [] },
    });
    await expect(firstUpdate).resolves.toMatchObject({ id: 'a1' });
    expect(updatingReadable.getSnapshot()).toBe(false);
    expect(updatingEvents).toHaveBeenCalledTimes(2);
    unsubUpdating();

    // Start a listSessions read, then receive fresher attention while listSessions is still in flight.
    const sessionPreview = source.catalog.previewSession!({
      source: { kind: 'desktop', connectionId: 'd3' },
      sessionId: 's-race',
    });
    const pendingList = source.catalog.listSessions({}, undefined, new AbortController().signal);
    source.catalog.reconcileAttentionStatuses?.([
      {
        kind: 'interaction',
        sessionId: 's-race',
        agentId: 'a1',
        sessionTitle: 'Needs answer',
        updatedAt: '2026-12-30T00:00:00.000Z',
        requestedAt: '2026-12-30T00:00:00.000Z',
        interaction: {
          id: 'i-race',
          revision: '1',
          executionId: 'e-race',
          toolCallId: 'tc-race',
          status: 'pending',
          summary: 'Choose option',
          kind: 'question',
          inputDigest: 'e'.repeat(64),
        },
      },
    ]);
    expect(sessionPreview.status?.getSnapshot()).toBe('awaiting-input');

    listSessionsDeferred.resolve({
      items: [
        {
          id: 's-race',
          agentId: 'a1',
          workspaceId: 'w1',
          title: 'Needs answer',
          updatedAt: '2026-12-29T00:00:00.000Z',
          historyVersion: '1',
          pendingInteractionCount: 0,
        },
      ],
    });
    await pendingList;
    expect(sessionPreview.status?.getSnapshot()).toBe('awaiting-input');
    source.dispose();
  });

  it('keeps the session followup mutex held when a duplicate or overlapping mutation is rejected', async () => {
    const withdrawDeferred = Promise.withResolvers<void>();
    const initial: RemoteSessionView = {
      id: 's-lock',
      agentId: 'a1',
      workspaceId: 'w1',
      title: 'Queue lock',
      updatedAt: '2026-12-30T00:00:00.000Z',
      historyVersion: '1',
      followups: {
        revision: '1',
        count: 2,
        paused: false,
        persistence: 'durable',
        canPause: false,
        canSteer: true,
      },
    };
    const remote = {
      scope: 'scope-lock',
      draftScope: 'draft-lock',
      tasks: {} as RemoteAgentSource['tasks'],
      getState: () => ({ status: 'ready' as const, followups: true }),
      subscribeState: () => () => {},
      subscribeOperations: () => () => {},
      getCommands: () => [],
      getStarts: () => [],
      getDispatch: () => undefined,
      peekSession: () => undefined,
      subscribeReads: () => () => {},
      readSession: jest.fn(async () => initial),
      observe: (_sessionId: string, listener: (snapshot: RemoteSessionSnapshot) => void) => {
        listener({
          session: initial,
          current: true,
          messages: [],
          executions: [],
          interactions: [],
        });
        return () => {};
      },
      enqueueFollowup: jest.fn(async () => undefined),
      steerFollowup: jest.fn(async () => undefined),
      reorderFollowups: jest.fn(async () => undefined),
      withdrawFollowup: jest.fn(() => withdrawDeferred.promise),
    } as unknown as RemoteAgentSource;

    const session = createRemoteConversationSession(
      remote,
      { source: { kind: 'desktop', connectionId: 'd-lock' }, sessionId: initial.id },
      initial,
      () => {},
      () => {},
    );
    const release = session.activate();
    const firstWithdraw = session.state
      .getSnapshot()
      .actions.followups!.withdraw.execute({ followupId: 'f1' });

    // Duplicate withdraw and overlapping steer are both rejected without clearing the active lock.
    await expect(
      session.state.getSnapshot().actions.followups!.withdraw.execute({ followupId: 'f2' }),
    ).resolves.toMatchObject({ state: 'rejected', failure: { code: 'conflict' } });
    await expect(
      session.state.getSnapshot().actions.followups!.steer.execute({
        followupId: 'f2',
        expectedRevision: '1',
        expectedExecutionId: 'e1',
      }),
    ).resolves.toMatchObject({ state: 'rejected', failure: { code: 'conflict' } });
    expect(session.state.getSnapshot().actions.followups!.withdraw.availability).toEqual({
      state: 'disabled',
      reason: 'busy',
    });
    expect(session.state.getSnapshot().actions.followups!.reorder.availability).toEqual({
      state: 'disabled',
      reason: 'busy',
    });

    withdrawDeferred.resolve(undefined);
    await expect(firstWithdraw).resolves.toEqual({ state: 'applied', value: undefined });
    expect(session.state.getSnapshot().actions.followups!.withdraw.availability).toEqual({
      state: 'enabled',
    });

    release();
    session.dispose();
  });
});
