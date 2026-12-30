import { useToast } from '@cherrystudio/ui/components';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import type { AgentSummary, WorkspaceSummary } from '@/frontend/appShell/conversation';
import {
  getRemoteAgentControlCapabilities,
  type RemoteConversationSnapshot,
  resolveRemoteComposerEffortState,
  resolveRemoteComposerModelState,
  type useConversationDraft,
  type useRemoteDraftModel,
} from '@/frontend/appShell/conversation/remote';
import { useI18n } from '@/frontend/i18n';
import type { RemoteModelOption } from '@/shared/contracts/remoteAgent';

type ScopedFlag = { scopeKey: string; active: boolean };
type ScopedEffort = { scopeKey: string; controlId: string; value: string };
type QueuedEffortRequest = {
  scopeKey: string;
  controlId: string;
  value: string;
  modelId?: string;
};

/**
 * Owns remote composer model, thinking-effort, and ACP session config control state, scoped by
 * `draftKey` so in-flight optimistic updates never leak across conversation switches.
 */
export function useRemoteComposerControls({
  existing,
  draftKey,
  agent,
  selectedModel,
  boundTargetModel,
  hasBoundTarget,
  draftState,
  draftEffortValue,
  onSelectDraftEffort,
  draftDisabled,
  controls,
  setSessionModel,
  setSessionEffort,
  setSessionConfigOption,
  setSessionWorkspace,
  onSelectDraftWorkspace,
  onCloseModelPicker,
}: {
  existing: boolean;
  draftKey: string;
  agent?: AgentSummary;
  selectedModel: ReturnType<typeof useRemoteDraftModel>['model'];
  boundTargetModel?: { providerId: string; modelId: string };
  hasBoundTarget: boolean;
  draftState?: ReturnType<typeof useConversationDraft>['state'];
  draftEffortValue?: string;
  onSelectDraftEffort?: (value: string) => void;
  draftDisabled: boolean;
  controls?: RemoteConversationSnapshot['controls'];
  setSessionModel?: RemoteConversationSnapshot['actions']['setModel'];
  setSessionEffort?: RemoteConversationSnapshot['actions']['setEffort'];
  setSessionConfigOption?: RemoteConversationSnapshot['actions']['setConfigOption'];
  setSessionWorkspace?: RemoteConversationSnapshot['actions']['setWorkspace'];
  onSelectDraftWorkspace: (workspace: WorkspaceSummary) => void;
  onCloseModelPicker: () => void;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const [updatingModelState, setUpdatingModelState] = useState<ScopedFlag>();
  const [updatingConfigState, setUpdatingConfigState] = useState<ScopedFlag>();
  const [updatingWorkspaceState, setUpdatingWorkspaceState] = useState<ScopedFlag>();
  const [pendingEffortState, setPendingEffortState] = useState<ScopedEffort>();
  const effortInFlightRef = useRef(false);
  const queuedEffortRef = useRef<QueuedEffortRequest | null>(null);
  const effortContextRef = useRef({ draftKey, setSessionEffort });
  useLayoutEffect(() => {
    effortContextRef.current = { draftKey, setSessionEffort };
  }, [draftKey, setSessionEffort]);

  const isUpdatingModel = Boolean(
    updatingModelState?.active && updatingModelState.scopeKey === draftKey,
  );
  const isUpdatingConfigOption = Boolean(
    updatingConfigState?.active && updatingConfigState.scopeKey === draftKey,
  );
  const isUpdatingWorkspace = Boolean(
    updatingWorkspaceState?.active && updatingWorkspaceState.scopeKey === draftKey,
  );
  const pendingEffort =
    pendingEffortState?.scopeKey === draftKey
      ? { controlId: pendingEffortState.controlId, value: pendingEffortState.value }
      : undefined;

  const modelState = resolveRemoteComposerModelState({
    existing,
    agent,
    selectedModel,
    boundTargetModel,
    hasBoundTarget,
    draftCanSelect: draftState?.sessionModelSelection === true,
    draftDisabled,
    controls,
    setSessionModel,
    isUpdatingModel,
  });

  const effortState = resolveRemoteComposerEffortState({
    existing,
    agentId: agent?.id,
    agentType: agent?.agentType,
    sessionScopeKey: draftKey,
    selectedModel,
    draftState,
    draftEffortCatalog: getRemoteAgentControlCapabilities(agent?.agentType).supportsDraftEffort
      ? selectedModel?.effort
      : undefined,
    draftEffortValue,
    draftDisabled,
    controls,
    setSessionEffort,
    pendingEffort,
  });

  const modelIdentity = modelState.identity;
  const handleSelectSessionModel = async (model: RemoteModelOption) => {
    onCloseModelPicker();
    if (!setSessionModel || setSessionModel.availability.state !== 'enabled') return;
    if (
      modelIdentity?.providerId === model.providerId &&
      modelIdentity?.modelId === model.modelId
    ) {
      return;
    }
    setUpdatingModelState({ scopeKey: draftKey, active: true });
    try {
      const result = await setSessionModel.execute({
        providerId: model.providerId,
        modelId: model.modelId,
      });
      if (result.state === 'rejected' || result.state === 'interrupted') {
        toast.show({ label: t('remoteAgent.controls.updateFailed'), variant: 'danger' });
      }
    } finally {
      setUpdatingModelState((current) =>
        current?.scopeKey === draftKey ? { scopeKey: draftKey, active: false } : current,
      );
    }
  };

  const effortControl = controls?.effort;
  const localState = controls?.localState;
  const handleEffortChange = useCallback(
    async (value: string) => {
      if (!existing) {
        onSelectDraftEffort?.(value);
        return;
      }
      if (
        !effortControl ||
        !setSessionEffort ||
        setSessionEffort.availability.state !== 'enabled' ||
        localState === 'connecting' ||
        localState === 'unavailable'
      ) {
        return;
      }
      if (!effortInFlightRef.current && value === effortControl.currentValue) return;
      const nextRequest: QueuedEffortRequest = {
        scopeKey: draftKey,
        controlId: effortControl.controlId,
        value,
        ...(effortControl.modelId ? { modelId: effortControl.modelId } : {}),
      };
      setPendingEffortState({ scopeKey: draftKey, controlId: effortControl.controlId, value });
      if (effortInFlightRef.current) {
        queuedEffortRef.current = nextRequest;
        return;
      }
      effortInFlightRef.current = true;
      let current: QueuedEffortRequest | null = nextRequest;
      let lastFinishedScope = nextRequest.scopeKey;
      try {
        while (current) {
          lastFinishedScope = current.scopeKey;
          const { draftKey: latestDraftKey, setSessionEffort: latestSetEffort } =
            effortContextRef.current;
          if (!latestSetEffort || latestDraftKey !== current.scopeKey) break;
          const result = await latestSetEffort.execute({
            controlId: current.controlId,
            value: current.value,
            ...(current.modelId ? { modelId: current.modelId } : {}),
          });
          const queued = queuedEffortRef.current;
          queuedEffortRef.current = null;
          const sameRequest =
            queued !== null &&
            queued.scopeKey === current.scopeKey &&
            queued.controlId === current.controlId &&
            queued.modelId === current.modelId &&
            queued.value === current.value;
          if (queued && queued.scopeKey === effortContextRef.current.draftKey && !sameRequest) {
            current = queued;
            continue;
          }
          if (
            effortContextRef.current.draftKey === current.scopeKey &&
            (result.state === 'rejected' || result.state === 'interrupted')
          ) {
            toast.show({ label: t('remoteAgent.controls.updateFailed'), variant: 'danger' });
          }
          current = null;
        }
      } finally {
        effortInFlightRef.current = false;
        queuedEffortRef.current = null;
        setPendingEffortState((currentState) =>
          currentState && currentState.scopeKey === lastFinishedScope ? undefined : currentState,
        );
      }
    },
    [
      draftKey,
      effortControl,
      existing,
      localState,
      onSelectDraftEffort,
      setSessionEffort,
      t,
      toast,
    ],
  );

  const handleSelectConfigOption = useCallback(
    async (input: { configId: string; value: string | boolean; confirmedRisk?: boolean }) => {
      if (!setSessionConfigOption || setSessionConfigOption.availability.state !== 'enabled') {
        return;
      }
      setUpdatingConfigState({ scopeKey: draftKey, active: true });
      try {
        const result = await setSessionConfigOption.execute(input);
        if (result.state === 'rejected' || result.state === 'interrupted') {
          toast.show({ label: t('remoteAgent.controls.updateFailed'), variant: 'danger' });
        }
      } finally {
        setUpdatingConfigState((current) =>
          current?.scopeKey === draftKey ? { scopeKey: draftKey, active: false } : current,
        );
      }
    },
    [draftKey, setSessionConfigOption, t, toast],
  );

  const handleSelectWorkspace = useCallback(
    async (workspace: WorkspaceSummary) => {
      if (!existing) {
        onSelectDraftWorkspace(workspace);
        return;
      }
      if (!setSessionWorkspace || setSessionWorkspace.availability.state !== 'enabled') return;
      setUpdatingWorkspaceState({ scopeKey: draftKey, active: true });
      try {
        const result = await setSessionWorkspace.execute(
          workspace.kind === 'system'
            ? { kind: 'system' }
            : { kind: 'registered', id: workspace.id },
        );
        if (result.state === 'rejected' || result.state === 'interrupted') {
          toast.show({
            label: t('remoteAgent.session.workspaceUpdateFailed'),
            variant: 'danger',
          });
        }
      } finally {
        setUpdatingWorkspaceState((current) =>
          current?.scopeKey === draftKey ? { scopeKey: draftKey, active: false } : current,
        );
      }
    },
    [draftKey, existing, onSelectDraftWorkspace, setSessionWorkspace, t, toast],
  );

  const configOptions = existing ? controls?.configOptions : undefined;
  const canChangeConfigOptions = Boolean(
    setSessionConfigOption &&
    setSessionConfigOption.availability.state === 'enabled' &&
    !isUpdatingConfigOption,
  );

  return {
    modelState,
    effortState,
    configOptions,
    canChangeConfigOptions,
    isUpdatingWorkspace,
    handleSelectSessionModel,
    handleEffortChange,
    handleSelectConfigOption,
    handleSelectWorkspace,
  };
}
