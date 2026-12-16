import { ContentState } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useRootNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';
import { EmptyIllustration } from '@/frontend/components/EmptyIllustration';
import { formatSkillError, type SkillFeedbackMessage } from '@/frontend/utils/skillFeedback';
import { isSkillsError } from '@/shared/contracts/skills';

import { MarketplaceList } from '../components/MarketplaceList';
import { MarketplaceSection } from '../components/MarketplaceSection';
import {
  isSkillLink,
  type SkillDiscoverySource,
  useSettledQuery,
  useSkillDiscovery,
} from './useSkillDiscovery';

export const SKILL_SOURCE_TITLES = {
  cherryin: 'CherryIN',
  'skills-sh': 'skills.sh',
} as const satisfies Record<SkillDiscoverySource, string>;

/** Each source previews as a section; a pasted link resolves to its package on its own. */
export function MarketplaceSkills({
  browseHeader,
  query,
  topHeader,
}: {
  browseHeader: ReactNode;
  query: string;
  topHeader?: ReactElement | null;
}) {
  const router = useRouter();
  const { bottom } = useSafeAreaInsets();
  const dockClearance = useRootNavigationDockClearance();
  const bottomInset = Platform.OS === 'ios' ? 0 : bottom;
  const search = useSettledQuery(query);
  const isSettling = query.trim() !== search;
  const isLink = isSkillLink(search);
  const discoveries = {
    cherryin: useSkillDiscovery('cherryin', search),
    'skills-sh': useSkillDiscovery('skills-sh', isLink ? '' : search),
  };

  if (isLink)
    return (
      <MarketplaceList
        contentInsetAdjustmentBehavior="automatic"
        empty={<SkillDiscoveryState discovery={discoveries.cherryin} isSettling={isSettling} />}
        entries={isSettling ? [] : discoveries.cherryin.entries}
        header={topHeader ?? null}
        testID="marketplace-skills"
      />
    );

  return (
    <ScrollView
      alwaysBounceVertical={false}
      className="flex-1"
      contentContainerClassName="gap-4"
      contentContainerStyle={{ paddingBottom: bottomInset + dockClearance + 24 }}
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      testID="marketplace-skills"
    >
      {topHeader}
      {browseHeader}
      {(Object.keys(SKILL_SOURCE_TITLES) as SkillDiscoverySource[]).map((source) => (
        <MarketplaceSection
          entries={isSettling ? [] : discoveries[source].entries}
          hasNextPage={!isSettling && discoveries[source].query.hasNextPage}
          key={source}
          onOpen={() =>
            router.push({
              pathname: '/skills/browse',
              params: { kind: 'skills', id: source, query: search },
            })
          }
          state={<SkillDiscoveryState discovery={discoveries[source]} isSettling={isSettling} />}
          testID={`marketplace-source-${source}`}
          title={SKILL_SOURCE_TITLES[source]}
        />
      ))}
    </ScrollView>
  );
}

/** Loading, failure or nothing found for one source. */
export function SkillDiscoveryState({
  discovery,
  isSettling = false,
}: {
  discovery: ReturnType<typeof useSkillDiscovery>;
  isSettling?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { hasQuery, query } = discovery;
  const language = i18n.resolvedLanguage ?? i18n.language;
  if (query.isPending || isSettling) return <ContentState.Loading title={t('skills.loading')} />;
  if (query.isError) {
    const message: SkillFeedbackMessage = isSkillsError(query.error)
      ? formatSkillError(query.error, t, language)
      : { title: t('skills.error.search-unavailable') };
    return (
      <ContentState.Error
        title={message.title}
        description={message.description}
        primaryAction={{ children: t('common.retry'), onPress: () => void query.refetch() }}
      />
    );
  }
  return (
    <ContentState.Empty
      icon={<EmptyIllustration scene={hasQuery ? 'search' : 'collection'} size="panel" />}
      title={t('skills.discover.empty')}
    />
  );
}
