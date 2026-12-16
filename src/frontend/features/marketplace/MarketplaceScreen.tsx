import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { RouteHeader } from '@/frontend/appShell/header';
import { InlineSearch } from '@/frontend/components/InlineSearch';

import { MarketplaceSkillLibraryPreview } from './components/MarketplaceLibraryPreview';
import { MarketplaceSkills } from './skills/MarketplaceSkills';

export function MarketplaceScreen() {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');

  const browseHeader = query.trim() ? null : (
    <View className="gap-4">
      <MarketplaceSkillLibraryPreview />
      <Text accessibilityRole="header" className="px-4 text-base font-medium text-muted-foreground">
        {t('marketplace.discover')}
      </Text>
    </View>
  );

  return (
    <>
      <RouteHeader title={t('skills.title')} />
      <View className="flex-1 bg-background">
        <InlineSearch onChangeText={setQuery} value={query} />
        <MarketplaceSkills browseHeader={browseHeader} query={query} />
      </View>
    </>
  );
}
