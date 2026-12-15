import { Button, ContentState, EmptyIllustration } from '@cherrystudio/ui/components';
import { ContentStack, StateRegion } from '@cherrystudio/ui/layout';
import { useCallback, useDeferredValue, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

import type { AgentRef } from '@/frontend/appShell/conversation';
import { useRemoteModels } from '@/frontend/appShell/conversation/remote';
import { SearchRow } from '@/frontend/components/InlineSearch/SearchRow';
import {
  buildModelPickerListItems,
  ModelPickerList,
  ModelPickerSheet,
} from '@/frontend/components/ModelPicker';
import type { RemoteModelOption, RemoteModelSelection } from '@/shared/contracts/remoteAgent';

const FOLLOW_DEFAULT_KEY = 'default';
const choiceKey = ({ providerId, modelId }: RemoteModelSelection) =>
  JSON.stringify([providerId, modelId]);

export function RemoteModelPicker({
  agent,
  open,
  defaultModelName,
  defaultModelIdentity,
  selected,
  confirmLabel,
  onSelect,
  onClose,
}: {
  agent: AgentRef;
  open: boolean;
  defaultModelName?: string | null;
  defaultModelIdentity?: RemoteModelSelection;
  selected?: RemoteModelSelection;
  confirmLabel?: string;
  onSelect(model?: RemoteModelOption): void;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [replacement, setReplacement] = useState<RemoteModelOption>();
  const query = useDeferredValue(search.trim());
  const models = useRemoteModels(agent, query, open);
  const pages = models.data?.pages;
  const { options, rows } = useMemo(() => {
    const options = new Map<string, RemoteModelOption>();
    const groups = new Map<string, RemoteModelOption[]>();
    for (const page of pages ?? []) {
      for (const option of page.items) {
        const key = choiceKey(option);
        if (options.has(key)) continue;
        options.set(key, option);
        const group = groups.get(option.providerId);
        if (group) group.push(option);
        else groups.set(option.providerId, [option]);
      }
    }
    const rows = buildModelPickerListItems(
      Array.from(groups, ([providerId, items]) => {
        const title = items[0]!.providerName;
        return {
          key: providerId,
          title,
          provider: { id: providerId, name: title, builtinOnly: true },
          items: items.map((model) => {
            const key = choiceKey(model);
            return {
              key,
              selectionId: key,
              name: model.name,
              description: model.name === model.modelId ? undefined : model.modelId,
              avatar: { model, builtinOnly: true },
            };
          }),
        };
      }),
      {
        leading: query
          ? []
          : [
              {
                key: FOLLOW_DEFAULT_KEY,
                selectionId: FOLLOW_DEFAULT_KEY,
                name: t('remoteAgent.followAgentModel'),
                description: defaultModelName ?? undefined,
                avatar:
                  defaultModelIdentity && defaultModelName
                    ? {
                        model: { ...defaultModelIdentity, name: defaultModelName },
                        builtinOnly: true,
                      }
                    : undefined,
              },
            ],
      },
    );
    return { options, rows };
  }, [defaultModelIdentity, defaultModelName, pages, query, t]);
  const choice = confirmLabel ? replacement : selected;
  const choose = (key: string) => {
    const option = options.get(key);
    if (!option && key !== FOLLOW_DEFAULT_KEY) return;
    if (confirmLabel) setReplacement(option);
    else onSelect(option);
  };
  const reset = useCallback(() => {
    setSearch('');
    setReplacement(undefined);
  }, []);
  const retry = models.isFetchNextPageError ? models.fetchNextPage : models.refetch;
  const error = models.isError ? (
    <ContentState.Error
      title={t('remoteAgent.loadFailed')}
      primaryAction={{ children: t('common.retry'), onPress: () => void retry() }}
    />
  ) : null;
  const loadingText = t('settings.provider.models.loading');
  const emptyText = query ? t('settings.provider.models.search.empty') : t('modelPicker.empty');
  const emptyIcon = <EmptyIllustration scene={query ? 'search' : 'connection'} size="panel" />;
  const loadMore = () => {
    if (open && models.isEnabled && models.hasNextPage && !models.isFetching && !models.isError)
      void models.fetchNextPage({ cancelRefetch: false });
  };
  return (
    <ModelPickerSheet
      open={open}
      onClose={onClose}
      onReset={reset}
      title={t('modelPicker.title')}
      footer={
        confirmLabel ? (
          <Button onPress={() => onSelect(replacement)}>{confirmLabel}</Button>
        ) : undefined
      }
    >
      {({ bottomInset, expand }) => (
        <ContentStack size="viewport">
          <SearchRow
            maxLength={256}
            onChangeText={setSearch}
            onFocus={expand}
            onSubmit={Keyboard.dismiss}
            placeholder={t('modelPicker.searchPlaceholder')}
            placement="toolbar"
            testID="model-picker-search"
            value={search}
            variant="subtle"
          />
          {error && !rows.length ? (
            <StateRegion placement="fill" spacing="picker">
              {error}
            </StateRegion>
          ) : (
            <ModelPickerList
              listItems={rows}
              selectedModelId={choice ? choiceKey(choice) : FOLLOW_DEFAULT_KEY}
              onPressRow={choose}
              onEndReached={loadMore}
              bottomInset={bottomInset}
              isOpen={open}
              isLoading={models.isLoading}
              loadingText={loadingText}
              emptyText={emptyText}
              emptyIcon={emptyIcon}
              emptyAction={
                query
                  ? {
                      label: t('modelPicker.clearConditions'),
                      onPress: () => setSearch(''),
                      variant: 'text',
                    }
                  : undefined
              }
              footer={
                error ??
                (models.isLoading || models.isFetchingNextPage ? (
                  <ContentState.Loading />
                ) : models.isSuccess && !options.size && !query ? (
                  <ContentState.Empty title={emptyText} icon={emptyIcon} />
                ) : undefined)
              }
            />
          )}
        </ContentStack>
      )}
    </ModelPickerSheet>
  );
}
