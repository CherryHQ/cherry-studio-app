import { Tabs, Catalog } from '@cherrystudio/ui/components';
import { ContentStack, PageContainer, useReadingWidthConstrained } from '@cherrystudio/ui/layout';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';
import { InlineSearch } from '@/frontend/components/InlineSearch';

import {
  MarketplaceAgentLibraryPreview,
  MarketplaceSkillLibraryPreview,
} from './components/MarketplaceLibraryPreview';
import { MarketplaceSkills } from './skills/MarketplaceSkills';
import { AgentTemplateCatalog } from './templates/AgentTemplateCatalog';

type MarketTab = 'skills' | 'agents';

export function MarketplaceScreen() {
  const { t } = useTranslation();
  const isReadingWidthConstrained = useReadingWidthConstrained();
  const [tab, setTab] = useState<MarketTab>('skills');
  // Each catalog keeps its own query, so switching back finds the previous search intact.
  const [queries, setQueries] = useState<Record<MarketTab, string>>({ skills: '', agents: '' });
  const [isSearchFocused, setIsSearchFocused] = useState(false);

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
        onValueChange={setTab}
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
