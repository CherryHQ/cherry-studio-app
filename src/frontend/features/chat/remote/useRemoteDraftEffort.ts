import { useCallback, useMemo, useState } from 'react';

import type { AgentRef, AgentSummary } from '@/frontend/appShell/conversation';
import {
  buildDraftEffortSelection,
  getRemoteAgentControlCapabilities,
  resolveRemoteEffortSelection,
} from '@/frontend/appShell/conversation/remote';
import type { RemoteModelOption } from '@/shared/contracts/remoteAgent';

/**
 * Owns draft-only thinking effort selection scoped by `agent.ref`, gated by the single remote
 * agent control capability matrix so non-local agents never attach `effort` to `sessions.create`.
 */
export function useRemoteDraftEffort(
  agent: AgentSummary | undefined,
  selectedModel: RemoteModelOption | undefined,
) {
  const agentRef = agent?.ref;
  const [selectionState, setSelectionState] = useState<{
    agentRef?: AgentRef;
    value?: string;
  }>(() => ({ agentRef }));

  const supportsDraftEffort = getRemoteAgentControlCapabilities(
    agent?.agentType,
  ).supportsDraftEffort;
  const catalog = supportsDraftEffort ? selectedModel?.effort : undefined;
  const preferredValue = selectionState.agentRef === agentRef ? selectionState.value : undefined;
  const value = resolveRemoteEffortSelection(catalog, preferredValue);
  const modelId = selectedModel?.modelId;

  const selection = useMemo(
    () => buildDraftEffortSelection(catalog, value, modelId),
    [catalog, modelId, value],
  );

  const select = useCallback(
    (nextValue: string) => {
      setSelectionState({ agentRef, value: nextValue });
    },
    [agentRef],
  );

  return {
    catalog,
    value,
    selection,
    select,
  };
}
