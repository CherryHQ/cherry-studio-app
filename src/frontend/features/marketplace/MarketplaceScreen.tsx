import { Tabs, Catalog } from '@cherrystudio/ui/components';
import { ContentStack, PageContainer } from '@cherrystudio/ui/layout';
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
  const [tab, setTab] = useState<MarketTab>('skills');
  // Each catalog keeps its own query, so switching back finds the previous search intact.
  const [queries, setQueries] = useState<Record<MarketTab, string>>({ skills: '', agents: '' });

  const query = queries[tab];
  const isSkills = tab === 'skills';
  const browseHeader = query.trim() ? null : (
    <ContentStack gap="group">
      {isSkills ? <MarketplaceSkillLibraryPreview /> : <MarketplaceAgentLibraryPreview />}
      <Catalog.Heading>{t('marketplace.discover')}</Catalog.Heading>
    </ContentStack>
  );

  function changeQuery(value: string) {
    setQueries((current) => ({ ...current, [tab]: value }));
  }

  return (
    <>
      <RouteHeader title={t('marketplace.title')} />
      <PageContainer flex gutter="none" surface="background">
        <InlineSearch onChangeText={changeQuery} value={query} />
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
        {isSkills ? (
          <MarketplaceSkills browseHeader={browseHeader} query={query} />
        ) : (
          <AgentTemplateCatalog browseHeader={browseHeader} query={query} />
        )}
      </PageContainer>
    </>
  );
}
