import ToolCaseIcon from '@cherrystudio/app-icons/icons/tool-case';
import { Catalog, ContentState, EmptyIllustration } from '@cherrystudio/ui/components';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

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
    <Catalog.Library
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
      state={
        library.isLoading ? (
          <ContentState.Loading layout="row" title={t('skills.loading')} />
        ) : library.error ? (
          <ContentState.Error
            layout="leading"
            primaryAction={{ children: t('common.retry'), onPress: () => void library.refetch() }}
            title={t('skills.loadFailed')}
          />
        ) : (
          <ContentState.Empty
            icon={<EmptyIllustration scene="collection" size="panel" />}
            title={t('skills.installedEmpty')}
          />
        )
      }
      testID="marketplace-my-skills"
      title={t('skills.library')}
    />
  );
}
