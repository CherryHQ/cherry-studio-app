import { PageContainer, useReadingWidthConstrained } from '@cherrystudio/ui/layout';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';
import { InlineSearch } from '@/frontend/components/InlineSearch';

import { AgentTemplateCatalog } from './templates/AgentTemplateCatalog';

export function AgentMarketScreen() {
  const { t } = useTranslation();
  const isReadingWidthConstrained = useReadingWidthConstrained();
  const [query, setQuery] = useState('');
  const [isSearchFocused, setIsSearchFocused] = useState(false);

  const allowSearchDrag = isSearchFocused || query.trim().length > 0;
  const contentInsetAdjustmentBehavior = isReadingWidthConstrained ? 'never' : 'automatic';

  const content = (
    <AgentTemplateCatalog
      alwaysBounceVertical={allowSearchDrag}
      contentInsetAdjustmentBehavior={contentInsetAdjustmentBehavior}
      query={query}
    />
  );

  return (
    <>
      <RouteHeader title={t('agentMarket.title')} />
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
