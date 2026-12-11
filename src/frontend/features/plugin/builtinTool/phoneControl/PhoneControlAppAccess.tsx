import { Section, useToast } from '@cherrystudio/ui/components';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { InlineSearch, useInlineSearch } from '@/frontend/components/InlineSearch';
import { usePreference } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { PhoneControlAppInfo, PhoneControlModule } from '@/shared/contracts/phoneControl';

const NO_APPS: PhoneControlAppInfo[] = [];
const searchFields = ({ label, packageName }: PhoneControlAppInfo) => [label, packageName];

export function PhoneControlAppAccess({
  listInstalledApps,
}: {
  listInstalledApps: PhoneControlModule['listInstalledApps'];
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [expanded, setExpanded] = useState(false);
  const [apps, setApps] = useState<PhoneControlAppInfo[] | 'failed' | null>(null);
  const [blocked, setBlocked] = usePreference('feature.phone_control.blocked_packages');
  const load = useAsyncAction();
  const save = useAsyncAction();
  const { query, results, setQuery, isFiltering } = useInlineSearch({
    fields: searchFields,
    items: Array.isArray(apps) ? apps : NO_APPS,
  });

  const refresh = async () => {
    const outcome = await load.run(listInstalledApps);
    if (outcome.status === 'completed') setApps(outcome.value);
    if (outcome.status === 'failed') setApps('failed');
  };

  const changeAccess = async (packageName: string, isBlocked: boolean) => {
    const result = await save.run(() =>
      setBlocked(
        isBlocked ? [...blocked, packageName] : blocked.filter((name) => name !== packageName),
      ),
    );
    if (result.status === 'failed')
      toast.show({ label: t('phoneControl.settings.saveFailed'), variant: 'danger' });
  };

  return (
    <Section title={t('phoneControl.appAccess.title')}>
      <Section.Item
        accessibilityState={{ expanded }}
        description={t('phoneControl.appAccess.description')}
        label={t('phoneControl.appAccess.blockedApps')}
        onPress={() => {
          setExpanded(!expanded);
          if (!expanded) void refresh();
        }}
        testID="phone-control-blocked-apps"
      />
      {expanded && !load.isRunning && apps === 'failed' ? (
        <Section.Item
          description={t('phoneControl.appAccess.loadFailed')}
          label={t('common.retry')}
          onPress={refresh}
          showChevron={false}
        />
      ) : null}
      {expanded && load.isRunning ? (
        <Text accessibilityLiveRegion="polite" className="px-4 py-3 text-sm text-muted-foreground">
          {t('phoneControl.appAccess.loading')}
        </Text>
      ) : null}
      {expanded && !load.isRunning && Array.isArray(apps) ? (
        <>
          <View className="px-4 py-2">
            <InlineSearch layout="embedded" onChangeText={setQuery} value={query} />
          </View>
          {results.map(({ label, packageName }) => (
            <Section.SwitchItem
              description={packageName}
              disabled={save.isRunning}
              key={packageName}
              label={label}
              onValueChange={(value) => void changeAccess(packageName, value)}
              value={blocked.includes(packageName)}
            />
          ))}
          {results.length === 0 ? (
            <Text className="px-4 py-3 text-sm text-muted-foreground">
              {t(isFiltering ? 'phoneControl.appAccess.noMatches' : 'phoneControl.appAccess.empty')}
            </Text>
          ) : null}
        </>
      ) : null}
    </Section>
  );
}
