import {
  Button,
  ContentState,
  Section,
  Spinner,
  useToast,
  Badge,
  DirectoryList,
} from '@cherrystudio/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { type ReactNode, useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';
import {
  readProviderSetupReturnTo,
  type FirstUseSetupIntent,
  type ProviderSetupRouteParamsInput,
} from '@/frontend/appShell/navigation';
import { ProviderAvatar } from '@/frontend/components/Avatar';
import {
  InlineSearch,
  type InlineSearchLayout,
  useInlineSearch,
} from '@/frontend/components/InlineSearch';
import { queryKeys, useBackendModule } from '@/frontend/data';
import type { ProviderCatalogEntry } from '@/shared/contracts';

const CUSTOM_PROVIDER_ITEM_ID = 'custom-provider' as const;
const EMPTY_CATALOG_ENTRIES: ProviderCatalogEntry[] = [];

type ProviderCatalogEntryItem =
  | { id: typeof CUSTOM_PROVIDER_ITEM_ID; type: 'custom' }
  | (ProviderCatalogEntry & { type: 'preset' });

/** Position within its section, so each row can draw its slice of the section's card. */
type ProviderCatalogItem = ProviderCatalogEntryItem & { isFirst: boolean; isLast: boolean };

type ProviderCatalogSection = {
  data: ProviderCatalogItem[];
  isFirst: boolean;
  title: string;
};

type ProviderCatalogRowProps = {
  entry: ProviderCatalogEntry;
  importPending: boolean;
  isPendingEntry: boolean;
  onImport: (entry: ProviderCatalogEntry) => void;
  onChoose?: (entry: ProviderCatalogEntry) => void;
};

const keyExtractor = (item: ProviderCatalogItem) => item.id;

const renderProviderSectionHeader = ({ section }: { section: ProviderCatalogSection }) => (
  <Section.ListHeader first={section.isFirst}>
    <Section.Header accessibilityRole="header" title={section.title} />
  </Section.ListHeader>
);

function CatalogCardSlice({ children, item }: { children: ReactNode; item: ProviderCatalogItem }) {
  return (
    <Section.Slice first={item.isFirst} last={item.isLast} gutter="page">
      {item.isFirst ? null : <Section.Separator testID="settings-grouped-separator" />}
      {children}
    </Section.Slice>
  );
}

function ProviderCatalogRow({
  entry,
  importPending,
  isPendingEntry,
  onImport,
  onChoose,
}: ProviderCatalogRowProps) {
  const { t } = useTranslation();
  const accounts = useBackendModule('providers').accounts;
  const supportsSignIn = accounts.getCapabilities(entry).signIn;
  const onPress = onChoose ?? (entry.isInstalled ? onImport : undefined);

  return (
    <Section.IdentityItem
      accessibilityLabel={
        supportsSignIn
          ? [entry.name, t('settings.provider.account.signInSupported')].join(', ')
          : undefined
      }
      leading={
        <ProviderAvatar
          presetProviderId={entry.presetProviderId ?? entry.id}
          providerId={entry.id}
          providerName={entry.name}
        />
      }
      disabled={onPress ? importPending : undefined}
      label={entry.name}
      labelAccessory={supportsSignIn ? <Badge label="OAuth" /> : undefined}
      onPress={onPress ? () => onPress(entry) : undefined}
      showChevron={false}
      testID={`provider-catalog-entry-${entry.id}`}
      trailing={
        onChoose ? (
          isPendingEntry ? (
            <Spinner />
          ) : undefined
        ) : entry.isInstalled ? undefined : (
          <Button
            disabled={importPending}
            loading={isPendingEntry}
            onPress={() => onImport(entry)}
            size="xs"
            variant="secondary"
          >
            {t(
              isPendingEntry
                ? 'settings.provider.catalog.importing'
                : 'settings.provider.catalog.import',
            )}
          </Button>
        )
      }
    />
  );
}

function CustomProviderCatalogRow({ onCreate }: { onCreate: () => void }) {
  const { t } = useTranslation();
  const name = t('settings.provider.catalog.custom');

  return (
    <Section.IdentityItem
      leading={<ProviderAvatar providerId={CUSTOM_PROVIDER_ITEM_ID} providerName={name} />}
      label={name}
      testID="provider-catalog-entry-custom"
      trailing={
        <Button onPress={onCreate} size="xs" testID="provider-catalog-custom" variant="secondary">
          {t('settings.provider.catalog.create')}
        </Button>
      }
    />
  );
}

export default function ProviderCatalogScreen() {
  const { t } = useTranslation();
  return (
    <>
      <RouteHeader title={t('settings.provider.catalog.title')} />
      <ProviderCatalogContent />
    </>
  );
}

/** The original catalog and selection flow, with the route chrome supplied by its caller. */
export function ProviderCatalogContent({
  header,
  searchLayout = 'screen',
  setupIntent,
}: {
  header?: ReactNode;
  searchLayout?: InlineSearchLayout;
  setupIntent?: FirstUseSetupIntent;
} = {}) {
  const { t } = useTranslation();
  const router = useRouter();
  const params = useLocalSearchParams<ProviderSetupRouteParamsInput>();
  // Only the dedicated onboarding route opts into first-use setup, never URL parameters.
  const intent = setupIntent;
  const returnTo = readProviderSetupReturnTo(params.returnTo) ?? '/settings/provider';
  const [showsAllProviders, setShowsAllProviders] = useState(false);
  const isFocusedRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      isFocusedRef.current = true;
      return () => {
        isFocusedRef.current = false;
      };
    }, []),
  );
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const providers = useBackendModule('providers');
  const catalogQuery = useQuery({
    queryFn: providers.listCatalog,
    queryKey: queryKeys.providers.catalog(),
    staleTime: 0,
  });
  const entries = catalogQuery.data ?? EMPTY_CATALOG_ENTRIES;
  const {
    query,
    results: listedEntries,
    setQuery,
  } = useInlineSearch({
    fields: (entry: ProviderCatalogEntry) => [entry.name, entry.id, entry.description],
    items: entries,
  });

  const openProviderSetup = useCallback(
    (provider: Pick<ProviderCatalogEntry, 'id' | 'name'>) => {
      const href = {
        pathname:
          intent === 'chat'
            ? ('/onboarding/connection' as const)
            : ('/settings/provider/new' as const),
        params: {
          providerId: provider.id,
          providerName: provider.name,
          returnTo,
        },
      };
      router.replace(href);
    },
    [intent, returnTo, router],
  );
  const openCustomProvider = useCallback(() => {
    if (intent === 'chat')
      router.replace({ pathname: '/onboarding/connection', params: { returnTo } });
    else router.replace({ pathname: '/settings/provider/new', params: { returnTo } });
  }, [intent, returnTo, router]);
  const importMutation = useMutation({
    mutationFn: providers.importPreset,
    onError: () => {
      toast.show({ label: t('settings.provider.catalog.importFailed'), variant: 'danger' });
    },
    onSuccess: async (provider) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.providers.catalog() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.providers.list() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.providers.page() }),
      ]);
      if (isFocusedRef.current) openProviderSetup(provider);
    },
  });
  const importProvider = importMutation.mutate;
  const importPending = importMutation.isPending;
  const pendingProviderId = importPending ? importMutation.variables : undefined;
  const handleImportProvider = useCallback(
    (entry: ProviderCatalogEntry) => {
      if (importPending) {
        return;
      }
      if (entry.isInstalled) {
        openProviderSetup(entry);
        return;
      }

      importProvider(entry.id);
    },
    [importPending, importProvider, openProviderSetup],
  );
  const sections = useMemo<ProviderCatalogSection[]>(() => {
    const recommended: ProviderCatalogEntryItem[] = [
      ...(intent === 'chat' ? [] : [{ id: CUSTOM_PROVIDER_ITEM_ID, type: 'custom' as const }]),
      ...listedEntries
        .filter((entry) => entry.isRecommended)
        .map((entry) => ({ ...entry, type: 'preset' as const })),
    ];
    const all: ProviderCatalogEntryItem[] = listedEntries
      .filter((entry) => !entry.isRecommended)
      .map((entry) => ({ ...entry, type: 'preset' as const }));

    return [
      {
        data:
          intent === 'chat' && !query && !showsAllProviders ? recommended.slice(0, 6) : recommended,
        title: t('settings.provider.catalog.section.recommended'),
      },
      {
        data:
          intent !== 'chat' || query || showsAllProviders || recommended.length === 0 ? all : [],
        title: t('settings.provider.catalog.section.all'),
      },
    ]
      .filter(({ data }) => data.length > 0)
      .map((section, sectionIndex) => ({
        isFirst: sectionIndex === 0,
        title: section.title,
        data: section.data.map((item, index) => ({
          ...item,
          isFirst: index === 0,
          isLast: index === section.data.length - 1,
        })),
      }));
  }, [intent, listedEntries, query, showsAllProviders, t]);
  const renderProviderRow = useCallback(
    ({ item }: { item: ProviderCatalogItem }) => {
      return (
        <CatalogCardSlice item={item}>
          {item.type === 'custom' ? (
            <CustomProviderCatalogRow onCreate={openCustomProvider} />
          ) : (
            <ProviderCatalogRow
              entry={item}
              importPending={importPending}
              isPendingEntry={pendingProviderId === item.id}
              onImport={handleImportProvider}
              onChoose={intent === 'chat' ? handleImportProvider : undefined}
            />
          )}
        </CatalogCardSlice>
      );
    },
    [handleImportProvider, importPending, intent, openCustomProvider, pendingProviderId],
  );
  const retry = useCallback(() => {
    void catalogQuery.refetch();
  }, [catalogQuery]);

  return (
    <>
      {searchLayout === 'embedded' ? (
        <DirectoryList.Search>
          <InlineSearch layout="embedded" onChangeText={setQuery} value={query} />
        </DirectoryList.Search>
      ) : (
        <InlineSearch onChangeText={setQuery} value={query} />
      )}
      {header}
      <DirectoryList.Pane
        catalog
        testID={intent === 'chat' ? 'onboarding-provider' : 'provider-catalog'}
      >
        {catalogQuery.isPending ? (
          <DirectoryList.Feedback inset>
            <ContentState.Loading title={t('settings.provider.catalog.loading')} />
          </DirectoryList.Feedback>
        ) : catalogQuery.isError ? (
          <DirectoryList.Feedback inset>
            <ContentState.Error
              primaryAction={{ children: t('common.retry'), onPress: retry }}
              title={t('settings.provider.catalog.loadFailed')}
            />
          </DirectoryList.Feedback>
        ) : (
          <DirectoryList.Catalog<ProviderCatalogItem, ProviderCatalogSection>
            extraData={pendingProviderId}
            keyExtractor={keyExtractor}
            ListEmptyComponent={
              <DirectoryList.Feedback>
                <ContentState.Empty title={t('onboarding.provider.noResults')} />
              </DirectoryList.Feedback>
            }
            ListFooterComponent={
              intent === 'chat' ? (
                <DirectoryList.Footer>
                  {!query && !showsAllProviders ? (
                    <Button
                      onPress={() => setShowsAllProviders(true)}
                      testID="onboarding-provider-show-all"
                      variant="secondary"
                    >
                      {t('onboarding.provider.showAll')}
                    </Button>
                  ) : null}
                  <Button
                    disabled={importPending}
                    onPress={openCustomProvider}
                    testID="onboarding-provider-custom"
                    variant="secondary"
                  >
                    {t('settings.provider.catalog.custom')}
                  </Button>
                </DirectoryList.Footer>
              ) : null
            }
            renderItem={renderProviderRow}
            renderSectionHeader={renderProviderSectionHeader}
            sections={sections}
            testID={intent === 'chat' ? 'onboarding-provider-list' : 'provider-catalog-list'}
          />
        )}
      </DirectoryList.Pane>
    </>
  );
}
