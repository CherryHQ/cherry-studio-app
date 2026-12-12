import { BottomSheet, Section, Spinner, useToast } from '@cherrystudio/ui/components';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, Text, View } from 'react-native';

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
  const [open, setOpen] = useState(false);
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

  const summary = blocked.length
    ? t('phoneControl.appAccess.count', { count: blocked.length })
    : t('phoneControl.appAccess.none');

  return (
    <>
      <Section.Item
        accessibilityHint={summary}
        label={t('phoneControl.appAccess.blockedApps')}
        onPress={() => {
          setQuery('');
          setOpen(true);
          void refresh();
        }}
        showChevron
        testID="phone-control-blocked-apps"
        trailing={<Text className="text-sm text-muted-foreground">{summary}</Text>}
      />
      <BottomSheet
        avoidKeyboard
        closeAction={{ accessibilityLabel: t('common.close') }}
        onClose={() => setOpen(false)}
        open={open}
        size="large"
        title={t('phoneControl.appAccess.blockedApps')}
      >
        <View className="flex-1 gap-3 px-4 pt-2">
          <Text className="text-sm text-muted-foreground">
            {t('phoneControl.appAccess.description')}
          </Text>
          <InlineSearch layout="embedded" onChangeText={setQuery} value={query} />
          {load.isRunning ? (
            <View accessibilityLiveRegion="polite" className="flex-row items-center gap-2 py-3">
              <Spinner size="sm" />
              <Text className="shrink text-sm text-muted-foreground">
                {t('phoneControl.appAccess.loading')}
              </Text>
            </View>
          ) : apps === 'failed' ? (
            <Section.Item
              description={t('phoneControl.appAccess.loadFailed')}
              label={t('common.retry')}
              onPress={refresh}
            />
          ) : (
            <FlatList
              data={results}
              keyboardShouldPersistTaps="handled"
              keyExtractor={(app) => app.packageName}
              renderItem={({ item }) => (
                <Section.SwitchItem
                  inset="none"
                  description={item.packageName}
                  disabled={save.isRunning}
                  label={item.label}
                  onValueChange={(value) => void changeAccess(item.packageName, value)}
                  value={blocked.includes(item.packageName)}
                />
              )}
              ListEmptyComponent={
                <Text className="py-3 text-sm text-muted-foreground">
                  {t(
                    isFiltering
                      ? 'phoneControl.appAccess.noMatches'
                      : 'phoneControl.appAccess.empty',
                  )}
                </Text>
              }
            />
          )}
        </View>
      </BottomSheet>
    </>
  );
}
