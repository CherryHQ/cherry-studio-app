import ToolCaseIcon from '@cherrystudio/app-icons/icons/tool-case';
import { ContentState, Catalog, EmptyIllustration } from '@cherrystudio/ui/components';
import { avatarMetrics } from '@cherrystudio/ui/layout';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { destinations } from '@/frontend/appShell/navigation/destinations';
import { AgentAvatar } from '@/frontend/components/Avatar';
import { useAgentsApi } from '@/frontend/hooks/agent';
import { useSkillsApi } from '@/frontend/hooks/skill';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';

const PREVIEW_SIZE = 4;

export function MarketplaceSkillLibraryPreview() {
  const { t } = useTranslation();
  const router = useRouter();
  const { agentId, sessionId } = useLocalSearchParams<{
    agentId?: string | string[];
    sessionId?: string | string[];
  }>();
  const library = useSkillsApi({ scope: 'library', limit: PREVIEW_SIZE });

  return (
    <LibraryPreview
      copy={{
        empty: t('skills.installedEmpty'),
        failed: t('skills.loadFailed'),
        loading: t('skills.loading'),
      }}
      items={library.skills.slice(0, PREVIEW_SIZE).map((skill) => (
        <Catalog.LibraryItem
          key={skill.id}
          name={skill.name}
          onPress={() =>
            router.push({ pathname: '/skills/[skillId]', params: { skillId: skill.id } })
          }
          testID={`marketplace-installed-skill-${skill.id}`}
        >
          <Catalog.Mark icon={ToolCaseIcon} />
        </Catalog.LibraryItem>
      ))}
      onOpen={() =>
        router.push({
          pathname: '/skills/library',
          params: {
            agentId: getSingleRouteParam(agentId),
            sessionId: getSingleRouteParam(sessionId),
          },
        })
      }
      state={library}
      testID="marketplace-my-skills"
      title={t('skills.library')}
    />
  );
}

export function MarketplaceAgentLibraryPreview() {
  const { t } = useTranslation();
  const router = useRouter();
  const library = useAgentsApi();

  return (
    <LibraryPreview
      copy={{
        empty: t('agent.list.emptyTitle'),
        failed: t('agent.list.loadFailed'),
        loading: t('agent.list.loading'),
      }}
      items={library.agents.slice(0, PREVIEW_SIZE).map((agent) => (
        <Catalog.LibraryItem
          key={agent.id}
          name={agent.name}
          onPress={() => router.push(destinations.agentEditor({ agentId: agent.id }))}
          testID={`marketplace-owned-agent-${agent.id}`}
        >
          <AgentAvatar
            avatar={agent.avatar}
            name={agent.name}
            size={avatarMetrics.featured}
            uri={agent.avatarUri}
          />
        </Catalog.LibraryItem>
      ))}
      onOpen={() => router.push({ pathname: '/agents', params: { tab: 'local' } })}
      state={library}
      testID="marketplace-my-agents"
      title={t('marketplace.myAgents')}
    />
  );
}

function LibraryPreview({
  copy,
  items,
  onOpen,
  state,
  testID,
  title,
}: {
  copy: { empty: string; failed: string; loading: string };
  items: readonly ReactElement[];
  onOpen(): void;
  state: { error: unknown; isLoading: boolean; refetch(): unknown };
  testID: string;
  title: string;
}) {
  const { t } = useTranslation();

  return (
    <Catalog.Library
      items={items}
      onOpen={onOpen}
      state={
        state.isLoading ? (
          <ContentState.Loading layout="row" title={copy.loading} />
        ) : state.error ? (
          <ContentState.Error
            layout="leading"
            primaryAction={{ children: t('common.retry'), onPress: () => void state.refetch() }}
            title={copy.failed}
          />
        ) : (
          <ContentState.Empty
            icon={<EmptyIllustration scene="collection" size="panel" />}
            title={copy.empty}
          />
        )
      }
      testID={testID}
      title={title}
    />
  );
}
