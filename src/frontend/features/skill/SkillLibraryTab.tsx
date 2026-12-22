import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import {
  Button,
  ContentState,
  Section,
  Typography,
  EmptyIllustration,
  Glyph,
  Catalog,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useAppSearch } from '@/frontend/appShell/search';
import { ManagedMark, useManagedLabel, withResourcePolicy } from '@/frontend/components/Policy';
import { useApiClient } from '@/frontend/data';
import { useSkillsApi } from '@/frontend/hooks/skill';
import { formatSkillDescription, matchingBuiltInSkills } from '@/frontend/utils/skillFeedback';
import { managedResourcePolicy } from '@/shared/data/managedPolicy';
import type { SkillListItem } from '@/shared/data/types/skill';

function useOpenSkill() {
  const router = useRouter();
  return (skill: SkillListItem) =>
    router.push({ pathname: '/skills/[skillId]', params: { skillId: skill.id } });
}

export function useSkillLibrarySearch() {
  const { t } = useTranslation();
  const { open: openSearch } = useAppSearch();
  const apiClient = useApiClient();
  const openSkill = useOpenSkill();

  return () =>
    void openSearch<SkillListItem>({
      emptyIcon: <EmptyIllustration scene="search" size="section" />,
      emptyText: t('skills.searchEmpty'),
      getAccessibilityLabel: (skill) => skill.name,
      keyExtractor: (skill) => skill.id,
      loadRecent: async ({ signal }) => {
        const page = await apiClient.get('/skills', {
          query: { scope: 'library', limit: 10 },
          signal,
        });
        return { groups: [{ key: 'installed', items: page.items }] };
      },
      placeholder: t('skills.search'),
      renderItem: (skill) => (
        <Catalog.Result title={skill.name} description={formatSkillDescription(skill, t)} />
      ),
      search: async ({ cursor, query, signal }) => {
        const page = await apiClient.get('/skills', {
          query: {
            scope: 'library',
            search: query,
            localizedBuiltIns: matchingBuiltInSkills(query, t),
            cursor,
          },
          signal,
        });
        return { groups: [{ key: 'installed', items: page.items }], nextCursor: page.nextCursor };
      },
    }).then((outcome) => {
      if (outcome.type === 'selected') openSkill(outcome.item);
    });
}

export function SkillLibraryTab({ onDiscover }: { onDiscover: () => void }) {
  const { t } = useTranslation();
  const openSkill = useOpenSkill();
  const { error, isLoading, refetch, skills, hasNext, loadNext, isLoadingMore } = useSkillsApi({
    scope: 'library',
  });

  return (
    <>
      {isLoading ? (
        <ContentStack justify="center" size="fill">
          <ContentState.Loading title={t('skills.loading')} />
        </ContentStack>
      ) : error ? (
        <ContentStack justify="center" size="fill">
          <ContentState.Error
            primaryAction={{ children: t('common.retry'), onPress: () => void refetch() }}
            title={t('skills.loadFailed')}
          />
        </ContentStack>
      ) : skills.length === 0 ? (
        <ContentStack justify="center" size="fill">
          <ContentState.Empty
            icon={<EmptyIllustration scene="collection" />}
            title={t('skills.installedEmpty')}
            primaryAction={{ children: t('skills.discover.title'), onPress: onDiscover }}
          />
        </ContentStack>
      ) : (
        <Section>
          {skills.map((skill) => (
            <InstalledSkillRow key={skill.id} onPress={() => openSkill(skill)} skill={skill} />
          ))}
        </Section>
      )}
      {hasNext ? (
        <Button disabled={isLoadingMore} onPress={() => void loadNext()} variant="ghost">
          {t('skills.loadMore')}
        </Button>
      ) : null}
    </>
  );
}

function InstalledSkillRowView({ onPress, skill }: { onPress: () => void; skill: SkillListItem }) {
  const { t } = useTranslation();
  return (
    <Section.Item
      accessibilityLabel={useManagedLabel(skill.name)}
      description={
        <ContentStack gap="detail">
          <Typography.Description numberOfLines={2}>
            {formatSkillDescription(skill, t)}
          </Typography.Description>
          {skill.isPackageMissing ? (
            <Typography.Caption tone="warning">{t('skills.packageMissing')}</Typography.Caption>
          ) : null}
        </ContentStack>
      }
      label={
        <Inline gap="compact" size="bounded">
          <Typography.Body fit="shrink">{skill.name}</Typography.Body>
          <ManagedMark />
        </Inline>
      }
      onPress={onPress}
      testID={`skill-${skill.id}`}
      trailing={<Glyph icon={ChevronRightIcon} size="control" tone="muted" />}
    />
  );
}

/** Each row follows its own Skill's policy. */
const InstalledSkillRow = withResourcePolicy(InstalledSkillRowView, ({ skill }) =>
  managedResourcePolicy(skill),
);
