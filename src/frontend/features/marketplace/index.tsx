import { Tabs, Catalog } from '@cherrystudio/ui/components';
import { ContentStack, PageContainer, useReadingWidthConstrained } from '@cherrystudio/ui/layout';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';

import { RouteHeader } from '@/frontend/appShell/header';
import { InlineSearch } from '@/frontend/components/InlineSearch';
import { useI18n } from '@/frontend/i18n';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';

import {
  MarketplaceAgentLibraryPreview,
  MarketplaceSkillLibraryPreview,
} from './components/MarketplaceLibraryPreview';
import { MarketplaceSkills } from './skills/MarketplaceSkills';
import { AgentTemplateCatalog } from './templates/AgentTemplateCatalog';

type MarketTab = 'skills' | 'agents';

export function MarketplaceScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string | string[] }>();
  const requestedTab = getSingleRouteParam(params.tab);
  const validRequestedTab =
    requestedTab === 'skills' || requestedTab === 'agents' ? requestedTab : undefined;
  const isReadingWidthConstrained = useReadingWidthConstrained();
  const [selectedTab, setSelectedTab] = useState<MarketTab>(validRequestedTab ?? 'skills');
  const tab = validRequestedTab ?? selectedTab;
  // Each catalog keeps its own query, so switching back finds the previous search intact.
  const [queries, setQueries] = useState<Record<MarketTab, string>>({ skills: '', agents: '' });
  const [isSearchFocused, setIsSearchFocused] = useState(false);

  function selectTab(next: MarketTab) {
    setSelectedTab(next);
    if (validRequestedTab) {
      router.setParams?.({ tab: undefined });
    }
  }

  const query = queries[tab];
  const isSkills = tab === 'skills';
  const allowSearchDrag = isSearchFocused || query.trim().length > 0;
  const contentInsetAdjustmentBehavior = isReadingWidthConstrained ? 'never' : 'automatic';
  const topHeader = (
    <Catalog.Controls>
      <Tabs
        accessibilityLabel={t('marketplace.title')}
        items={[
          { value: 'skills', label: t('skills.title'), testID: 'marketplace-tab-skills' },
          { value: 'agents', label: t('navigation.agents'), testID: 'marketplace-tab-agents' },
        ]}
        layout="hug"
        onValueChange={selectTab}
        value={tab}
        variant="pill"
      />
    </Catalog.Controls>
  );
  const browseHeader = query.trim() ? null : (
    <ContentStack gap="group">
      {isSkills ? <MarketplaceSkillLibraryPreview /> : <MarketplaceAgentLibraryPreview />}
      <Catalog.Heading>{t('marketplace.discover')}</Catalog.Heading>
    </ContentStack>
  );

  function changeQuery(value: string) {
    setQueries((current) => ({ ...current, [tab]: value }));
  }

  const content = isSkills ? (
    <MarketplaceSkills
      alwaysBounceVertical={allowSearchDrag}
      browseHeader={browseHeader}
      contentInsetAdjustmentBehavior={contentInsetAdjustmentBehavior}
      query={query}
      topHeader={topHeader}
    />
  ) : (
    <AgentTemplateCatalog
      alwaysBounceVertical={allowSearchDrag}
      browseHeader={browseHeader}
      contentInsetAdjustmentBehavior={contentInsetAdjustmentBehavior}
      query={query}
      topHeader={topHeader}
    />
  );

  return (
    <>
      <RouteHeader title={t('marketplace.title')} />
      <InlineSearch
        onBlur={() => setIsSearchFocused(false)}
        onChangeText={changeQuery}
        onFocus={() => setIsSearchFocused(true)}
        value={query}
      />
      {isReadingWidthConstrained ? (
        <PageContainer flex gutter="none" surface="background">
          {content}
        </PageContainer>
      ) : (
        content
      )}
    </>
  );
}

export { MarketplaceBrowseScreen } from './browse';
export { AgentTemplateScreen } from './templates/AgentTemplateScreen';
