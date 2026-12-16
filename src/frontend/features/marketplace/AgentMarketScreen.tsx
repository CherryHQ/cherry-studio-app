import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { RouteHeader } from '@/frontend/appShell/header';
import { InlineSearch } from '@/frontend/components/InlineSearch';

import { AgentTemplateCatalog } from './templates/AgentTemplateCatalog';

export function AgentMarketScreen() {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');

  return (
    <>
      <RouteHeader title={t('agentMarket.title')} />
      <View className="flex-1 bg-background">
        <InlineSearch onChangeText={setQuery} value={query} />
        <AgentTemplateCatalog query={query} />
      </View>
    </>
  );
}
