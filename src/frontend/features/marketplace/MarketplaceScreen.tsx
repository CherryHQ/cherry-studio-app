import { Catalog } from '@cherrystudio/ui/components';
import { ContentStack, PageContainer, useReadingWidthConstrained } from '@cherrystudio/ui/layout';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';
import { InlineSearch } from '@/frontend/components/InlineSearch';

import { MarketplaceSkillLibraryPreview } from './components/MarketplaceLibraryPreview';
import { MarketplaceSkills } from './skills/MarketplaceSkills';

export function MarketplaceScreen() {
  const { t } = useTranslation();
  const isReadingWidthConstrained = useReadingWidthConstrained();
  const [query, setQuery] = useState('');
  const [isSearchFocused, setIsSearchFocused] = useState(false);

  const allowSearchDrag = isSearchFocused || query.trim().length > 0;
  const contentInsetAdjustmentBehavior = isReadingWidthConstrained ? 'never' : 'automatic';
  const browseHeader = query.trim() ? null : (
    <ContentStack gap="group">
      <MarketplaceSkillLibraryPreview />
      <Catalog.Heading>{t('marketplace.discover')}</Catalog.Heading>
    </ContentStack>
  );

  const content = (
    <MarketplaceSkills
      alwaysBounceVertical={allowSearchDrag}
      browseHeader={browseHeader}
      contentInsetAdjustmentBehavior={contentInsetAdjustmentBehavior}
      query={query}
    />
  );

  return (
    <>
      <RouteHeader title={t('skills.title')} />
      <InlineSearch
        onBlur={() => setIsSearchFocused(false)}
        onChangeText={setQuery}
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
