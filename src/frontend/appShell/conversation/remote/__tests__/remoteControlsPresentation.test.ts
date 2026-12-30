import type { Translate } from '@/frontend/i18n';
import type {
  RemoteModelOption,
  RemotePermissionOption,
  RemoteSessionControls,
} from '@/shared/contracts/remoteAgent';

import type { AgentRef, AgentSummary } from '../../contracts';
import type { RemoteConversationSnapshot } from '../remoteContracts';
import {
  dedupeRemotePermissionOptions,
  getRemoteEffortLabel,
  getRemoteModelPickerBadges,
  getRemotePermissionModeDescription,
  getRemotePermissionModeLabel,
  getRemoteServiceTierLabel,
  resolveRemoteComposerEffortState,
  resolveRemoteComposerModelState,
} from '../remoteControlsPresentation';

const t = ((key: string) => key) as unknown as Translate;

describe('remoteControlsPresentation', () => {
  test('maps effort labels to existing chat.reasoning keys and falls back to custom labels', () => {
    expect(getRemoteEffortLabel({ value: 'off' }, t)).toBe('chat.reasoning.off');
    expect(getRemoteEffortLabel({ value: 'none' }, t)).toBe('chat.reasoning.off');
    expect(getRemoteEffortLabel({ value: 'HIGH' }, t)).toBe('chat.reasoning.high');
    expect(getRemoteEffortLabel({ value: 'xhigh' }, t)).toBe('chat.reasoning.xhigh');
    expect(getRemoteEffortLabel({ value: 'custom', name: 'Deep' }, t)).toBe('Deep');
    expect(getRemoteEffortLabel({ value: 'custom' }, t)).toBe('custom');
  });

  test('maps permission modes and service tiers with optional desktop label overrides', () => {
    expect(getRemotePermissionModeLabel('default', t)).toBe(
      'remoteAgent.permission.mode.default.label',
    );
    expect(getRemotePermissionModeLabel('plan', t, 'Read-only Plan')).toBe('Read-only Plan');
    expect(getRemotePermissionModeDescription('bypassPermissions', t)).toBe(
      'remoteAgent.permission.mode.bypassPermissions.description',
    );
    expect(getRemotePermissionModeDescription('auto', t, 'Custom description')).toBe(
      'Custom description',
    );
    expect(getRemoteServiceTierLabel('fast', t)).toBe('remoteAgent.serviceTier.fast');
  });

  test('projects only ModelPicker-supported capability badges in stable order', () => {
    expect(getRemoteModelPickerBadges(undefined)).toBeUndefined();
    expect(getRemoteModelPickerBadges(['reasoning', 'function-call'])).toBeUndefined();
    expect(getRemoteModelPickerBadges(['image-recognition', 'reasoning'])).toEqual(['vision']);
  });

  test('dedupes permission options by canonical mode while preferring active native value', () => {
    const options: RemotePermissionOption[] = [
      { value: 'acp-ask-1', mode: 'default', name: 'Ask 1' },
      { value: 'acp-ask-2', mode: 'default', name: 'Ask 2' },
      { value: 'acp-plan', mode: 'plan', name: 'Plan' },
      { value: 'custom-unmapped', name: 'Custom' },
    ];
    expect(dedupeRemotePermissionOptions(options, 'acp-ask-2')).toEqual([
      { value: 'acp-ask-2', mode: 'default', name: 'Ask 2' },
      { value: 'acp-plan', mode: 'plan', name: 'Plan' },
    ]);
  });

  test('resolves composer model state for draft and existing sessions with icon metadata', () => {
    const agent: AgentSummary = {
      id: 'agent-1',
      ref: 'agent-ref' as AgentRef,
      name: 'Claude',
      configuration: 'available',
      modelName: 'Default Sonnet',
      modelIdentity: { providerId: 'local-agent:claude', modelId: 'sonnet' },
      modelSource: 'local-native',
      modelIconId: 'claude',
    };
    const gatewayChoice: RemoteModelOption = {
      providerId: 'custom-oa',
      providerName: 'OpenAI',
      modelId: 'gpt-5.4',
      name: 'GPT-5.4',
      source: 'cherry',
      providerIconHint: 'openai',
    };

    const draftState = resolveRemoteComposerModelState({
      existing: false,
      agent,
      selectedModel: gatewayChoice,
      hasBoundTarget: false,
      draftCanSelect: true,
      draftDisabled: false,
      isUpdatingModel: false,
    });
    expect(draftState).toEqual({
      canSelect: true,
      disabled: false,
      identity: gatewayChoice,
      name: 'GPT-5.4',
      displayModel: {
        providerId: 'custom-oa',
        modelId: 'gpt-5.4',
        name: 'GPT-5.4',
        source: 'cherry',
        providerIconHint: 'openai',
      },
    });

    const controls: RemoteSessionControls = {
      modelSelection: 'selectable',
      model: {
        providerId: 'local-agent:codex',
        modelId: 'gpt-5.4',
        name: 'GPT-5.4',
        source: 'local-native',
        iconModelId: 'gpt-5',
      },
    };
    const setSessionModel: RemoteConversationSnapshot['actions']['setModel'] = {
      availability: { state: 'enabled' },
      execute: jest.fn(),
    };
    const sessionState = resolveRemoteComposerModelState({
      existing: true,
      agent,
      hasBoundTarget: false,
      draftCanSelect: false,
      draftDisabled: false,
      controls,
      setSessionModel,
      isUpdatingModel: false,
    });
    expect(sessionState.canSelect).toBe(true);
    expect(sessionState.disabled).toBe(false);
    expect(sessionState.displayModel).toEqual({
      providerId: 'local-agent:codex',
      modelId: 'gpt-5.4',
      name: 'GPT-5.4',
      source: 'local-native',
      iconModelId: 'gpt-5',
    });

    const busySessionState = resolveRemoteComposerModelState({
      existing: true,
      agent,
      hasBoundTarget: false,
      draftCanSelect: false,
      draftDisabled: false,
      controls: { modelSelection: 'current-only', model: controls.model },
      setSessionModel,
      isUpdatingModel: false,
    });
    expect(busySessionState.canSelect).toBe(false);

    // Built-in agents and idle local agents omit `modelSelection` on Desktop 0.15.0; both remain selectable.
    const builtinSessionState = resolveRemoteComposerModelState({
      existing: true,
      agent,
      hasBoundTarget: false,
      draftCanSelect: false,
      draftDisabled: false,
      controls: { model: controls.model, permissionMode: 'default' },
      setSessionModel,
      isUpdatingModel: false,
    });
    expect(builtinSessionState.canSelect).toBe(true);

    const idleLocalSessionState = resolveRemoteComposerModelState({
      existing: true,
      agent,
      hasBoundTarget: false,
      draftCanSelect: false,
      draftDisabled: false,
      controls: { model: controls.model, localState: 'idle' },
      setSessionModel,
      isUpdatingModel: false,
    });
    expect(idleLocalSessionState.canSelect).toBe(true);

    const unavailableLocalSessionState = resolveRemoteComposerModelState({
      existing: true,
      agent,
      hasBoundTarget: false,
      draftCanSelect: false,
      draftDisabled: false,
      controls: { model: controls.model, localState: 'unavailable' },
      setSessionModel,
      isUpdatingModel: false,
    });
    expect(unavailableLocalSessionState.canSelect).toBe(false);

    const unloadedSessionState = resolveRemoteComposerModelState({
      existing: true,
      agent,
      hasBoundTarget: false,
      draftCanSelect: false,
      draftDisabled: false,
      controls: undefined,
      setSessionModel,
      isUpdatingModel: false,
    });
    expect(unloadedSessionState.canSelect).toBe(false);
  });

  test('resolves composer effort state for drafts and sessions with optimistic and runtime-state handling', () => {
    const effortOptions = [
      { value: 'low', name: 'Low' },
      { value: 'medium', name: 'Medium' },
      { value: 'high', name: 'High' },
    ];
    expect(
      resolveRemoteComposerEffortState({
        existing: false,
        agentType: 'local',
        sessionScopeKey: 'draft:1',
        draftState: {
          sessionModelSelection: true,
          agentControls: false,
          inputPolicy: { attachments: false, pluginReferences: false, modelSelection: true },
          start: { availability: { state: 'enabled' }, execute: jest.fn() },
        },
        draftEffortCatalog: { options: effortOptions, defaultValue: 'medium' },
        draftDisabled: false,
      }),
    ).toBeUndefined();

    // Built-in agents do not support draft `effort` on `agent.sessions.create`.
    expect(
      resolveRemoteComposerEffortState({
        existing: false,
        agentId: 'agent-builtin',
        agentType: 'claude-code',
        sessionScopeKey: 'draft:builtin',
        draftState: {
          sessionModelSelection: true,
          agentControls: true,
          inputPolicy: { attachments: false, pluginReferences: false, modelSelection: true },
          start: { availability: { state: 'enabled' }, execute: jest.fn() },
        },
        draftEffortCatalog: { options: effortOptions, defaultValue: 'medium' },
        draftDisabled: false,
      }),
    ).toBeUndefined();

    const draftEffort = resolveRemoteComposerEffortState({
      existing: false,
      agentId: 'agent-1',
      agentType: 'local',
      sessionScopeKey: 'draft:1',
      draftState: {
        sessionModelSelection: true,
        agentControls: true,
        inputPolicy: { attachments: false, pluginReferences: false, modelSelection: true },
        start: { availability: { state: 'enabled' }, execute: jest.fn() },
      },
      draftEffortCatalog: { options: effortOptions, defaultValue: 'medium' },
      draftEffortValue: 'high',
      draftDisabled: false,
    });
    expect(draftEffort).toMatchObject({
      value: 'high',
      enabled: true,
      options: effortOptions,
    });

    const setSessionEffort: RemoteConversationSnapshot['actions']['setEffort'] = {
      availability: { state: 'enabled' },
      execute: jest.fn(),
    };
    const optimisticSessionEffort = resolveRemoteComposerEffortState({
      existing: true,
      sessionScopeKey: 'session:1',
      draftDisabled: false,
      controls: {
        effort: {
          controlId: 'thought-level',
          currentValue: 'medium',
          application: 'session',
          options: effortOptions,
        },
      },
      setSessionEffort,
      pendingEffort: { controlId: 'thought-level', value: 'high' },
    });
    expect(optimisticSessionEffort).toMatchObject({
      value: 'high',
      enabled: true,
    });

    const connectingSessionEffort = resolveRemoteComposerEffortState({
      existing: true,
      sessionScopeKey: 'session:1',
      draftDisabled: false,
      controls: {
        localState: 'connecting',
        effort: {
          controlId: 'thought-level',
          currentValue: 'medium',
          application: 'session',
          options: effortOptions,
        },
      },
      setSessionEffort,
    });
    expect(connectingSessionEffort?.enabled).toBe(false);

    const boundAgentModelState = resolveRemoteComposerModelState({
      existing: false,
      agent: {
        ref: 'agent:1' as AgentRef,
        id: 'agent-1',
        name: 'Codex',
        configuration: 'available',
        modelIdentity: { providerId: 'openai', modelId: 'gpt-5.4-codex' },
        modelName: 'GPT-5.4 Codex',
      },
      boundTargetModel: { providerId: 'openai', modelId: 'gpt-5.4-codex' },
      hasBoundTarget: true,
      draftCanSelect: true,
      draftDisabled: true,
      isUpdatingModel: false,
    });
    expect(boundAgentModelState.name).toBe('GPT-5.4 Codex');
  });
});
