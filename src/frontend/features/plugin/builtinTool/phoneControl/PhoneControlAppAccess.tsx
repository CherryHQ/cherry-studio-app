import {
  BottomSheet,
  DirectoryList,
  Section,
  Spinner,
  Typography,
  useToast,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline, PageContainer } from '@cherrystudio/ui/layout';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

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
        accessibilityValue={{ text: summary }}
        label={t('phoneControl.appAccess.blockedApps')}
        onPress={() => {
          setQuery('');
          setOpen(true);
          void refresh();
        }}
        showChevron
        testID="phone-control-blocked-apps"
        trailing={<Typography.Description>{summary}</Typography.Description>}
      />
      <BottomSheet
        avoidKeyboard
        closeAction={{ accessibilityLabel: t('common.close') }}
        onClose={() => setOpen(false)}
        open={open}
        size="large"
        title={t('phoneControl.appAccess.blockedApps')}
      >
        <PageContainer flex>
          <ContentStack size="viewport" gap="item">
            <Typography.Description>
              {t('phoneControl.appAccess.description')}
            </Typography.Description>
            <InlineSearch layout="embedded" onChangeText={setQuery} value={query} />
            {load.isRunning ? (
              <Inline accessibilityLiveRegion="polite" gap="compact">
                <Spinner size="sm" />
                <Typography.Description fit="shrink">
                  {t('phoneControl.appAccess.loading')}
                </Typography.Description>
              </Inline>
            ) : apps === 'failed' ? (
              <Section.Item
                description={t('phoneControl.appAccess.loadFailed')}
                label={t('common.retry')}
                onPress={refresh}
              />
            ) : results.length === 0 ? (
              <Typography.Description>
                {t(
                  isFiltering ? 'phoneControl.appAccess.noMatches' : 'phoneControl.appAccess.empty',
                )}
              </Typography.Description>
            ) : (
              <DirectoryList
                data={results}
                extraData={{ blocked, saving: save.isRunning }}
                keyExtractor={(app) => app.packageName}
                renderItem={({ item }) => (
                  <Section.SwitchItem
                    accessibilityLabel={`${item.label}, ${item.packageName}`}
                    inset="none"
                    description={item.packageName}
                    disabled={save.isRunning}
                    label={item.label}
                    onValueChange={(value) => void changeAccess(item.packageName, value)}
                    value={blocked.includes(item.packageName)}
                  />
                )}
              />
            )}
          </ContentStack>
        </PageContainer>
      </BottomSheet>
    </>
  );
}
