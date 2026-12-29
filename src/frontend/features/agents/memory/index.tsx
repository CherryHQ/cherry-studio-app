import { ContentState, useToast } from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';
import { useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';

import { RouteHeader } from '@/frontend/appShell/header';
import { AgentMemoryManager } from '@/frontend/components/AgentMemoryManager';
import { useAgentApiById, useAgentMutations } from '@/frontend/hooks/agent';
import { useI18n } from '@/frontend/i18n';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';

export function AgentMemoryScreen() {
  const { t } = useI18n();
  const { toast } = useToast();
  const params = useLocalSearchParams<{ agentId?: string | string[] }>();
  const agentId = getSingleRouteParam(params.agentId);
  const { agent, error, isLoading, refetch } = useAgentApiById(agentId);
  const { updateAgent } = useAgentMutations();

  const handleToggleEnabled = useCallback(
    (memoryEnabled: boolean) => {
      if (!agentId) return;
      void updateAgent(agentId, { memoryEnabled }).catch(() => {
        toast.show({ label: t('agent.toast.saveFailed'), variant: 'danger' });
      });
    },
    [agentId, t, toast, updateAgent],
  );

  if (!agentId || isLoading) {
    return (
      <>
        <RouteHeader title={t('agent.memory.title')} />
        <StateRegion spacing="card">
          <ContentState.Loading title={t('agent.memory.loading')} />
        </StateRegion>
      </>
    );
  }

  if (error || !agent) {
    return (
      <>
        <RouteHeader title={t('agent.memory.title')} />
        <StateRegion spacing="card">
          <ContentState.Error
            primaryAction={{
              children: t('common.retry'),
              onPress: () => {
                void refetch();
              },
            }}
            title={t('agent.memory.loadFailed')}
          />
        </StateRegion>
      </>
    );
  }

  if (agent.mode === 'pure') {
    return (
      <>
        <RouteHeader title={t('agent.memory.title')} />
        <StateRegion spacing="card">
          <ContentState.Empty
            description={t('agent.mode.pure.description')}
            title={t('agent.memory.pureUnavailable')}
          />
        </StateRegion>
      </>
    );
  }

  return (
    <>
      <RouteHeader title={t('agent.memory.title')} />
      <AgentMemoryManager
        agentId={agent.id}
        memoryEnabled={agent.memoryEnabled}
        onToggleEnabled={handleToggleEnabled}
      />
    </>
  );
}
