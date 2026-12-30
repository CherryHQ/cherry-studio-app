import { useCallback, useMemo, useState } from 'react';

import {
  TeamAgentDetailSheet,
  TeamCatalogErrorNotice,
  useTeamAgentState,
} from '@/frontend/appShell/conversation/team';
import { AgentAvatar } from '@/frontend/components/Avatar';
import { CloudMark } from '@/frontend/components/CloudMark';
import { useI18n } from '@/frontend/i18n';
import type { TeamAgent } from '@/shared/contracts/teamAgent';

import { ExternalAgentDirectoryList } from '../ExternalAgentDirectoryList';

const STATUS_LABELS = {
  preparing: 'teamAgent.statusPreparing',
  stopped: 'teamAgent.statusStopped',
  failed: 'teamAgent.statusFailed',
} as const;

type TeamAgentListSectionProps = {
  bottomInset: number;
  isFiltering: boolean;
  onSelectAgent: (agentId: string) => void;
  query: string;
};

/** Readonly directory of enterprise Team Agents shown under the Agents tab when signed in. */
export function TeamAgentListSection({
  bottomInset,
  isFiltering,
  onSelectAgent,
  query,
}: TeamAgentListSectionProps) {
  const { t } = useI18n();
  const { module, state } = useTeamAgentState();
  const [detailAgentId, setDetailAgentId] = useState<string>();
  const selectedDetailAgent = state.agents.find((agent) => agent.id === detailAgentId);
  const retry = useCallback(() => void module.refresh().catch(() => {}), [module]);

  const normalizedQuery = query.trim().toLowerCase();
  const filteredAgents = useMemo(() => {
    if (!normalizedQuery) return [...state.agents];
    return state.agents.filter((agent) =>
      [agent.name, agent.groupName, agent.description].some((field) =>
        field?.toLowerCase().includes(normalizedQuery),
      ),
    );
  }, [normalizedQuery, state.agents]);

  const cloudLabel = t('teamAgent.cloudExecution');
  const renderRow = useCallback(
    (item: TeamAgent, label: string) => {
      const status =
        !item.canCreateSession && item.status && item.status !== 'ready'
          ? t(STATUS_LABELS[item.status])
          : undefined;
      const subtitle = [
        item.groupName && item.groupName !== item.name ? item.groupName : undefined,
        item.description,
      ]
        .filter(Boolean)
        .join(' · ');

      return {
        accessibilityLabel: [item.name, label, status].filter(Boolean).join(', '),
        avatar: <AgentAvatar name={item.name} uri={item.avatarUri} />,
        description: subtitle || undefined,
        detailAction: {
          label: t('teamAgent.details'),
          onPress: () => setDetailAgentId(item.id),
          testID: `team-agent-detail-${item.id}`,
        },
        mark: <CloudMark />,
        rowTestID: `team-agent-list-${item.id}`,
        status,
        title: item.name,
      };
    },
    [t],
  );

  return (
    <>
      <ExternalAgentDirectoryList
        bottomInset={bottomInset}
        context={cloudLabel}
        emptyTitle={t('teamAgent.noAgents')}
        errorTitle={t('teamAgent.unavailable')}
        isError={state.phase === 'error' && !state.agents.length}
        isFiltering={isFiltering}
        isLoading={state.phase === 'loading' && !state.agents.length}
        items={filteredAgents}
        listHeader={
          state.phase === 'error' && state.agents.length ? (
            <TeamCatalogErrorNotice onRetry={retry} />
          ) : undefined
        }
        loadingAccessibilityLabel={t('remoteAgent.loading')}
        onRetry={retry}
        onSelectAgent={onSelectAgent}
        renderRow={renderRow}
        testID="team-agent-list"
      />
      {selectedDetailAgent ? (
        <TeamAgentDetailSheet
          module={module}
          agent={selectedDetailAgent}
          onClose={() => setDetailAgentId(undefined)}
        />
      ) : null}
    </>
  );
}
