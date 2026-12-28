import { Button, ContentState, EmptyIllustration } from '@cherrystudio/ui/components';
import { ContentStack, StateRegion } from '@cherrystudio/ui/layout';
import { useCallback, useDeferredValue, useMemo, useState } from 'react';
import { Keyboard } from 'react-native';

import type { AgentRef } from '@/frontend/appShell/conversation';
import { useRemoteModels } from '@/frontend/appShell/conversation/remote';
import { SearchRow } from '@/frontend/components/InlineSearch/SearchRow';
import {
  buildModelPickerListItems,
  ModelPickerList,
  ModelPickerSheet,
} from '@/frontend/components/ModelPicker';
import { useI18n } from '@/frontend/i18n';
import type { RemoteModelOption, RemoteModelSelection } from '@/shared/contracts/remoteAgent';

import { getRemoteModelPickerBadges } from '../remoteControlsPresentation';
import {
  isRemoteNativeModel,
  remoteModelChoiceKey,
  resolveRemoteModelAvatarProps,
} from '../remoteModelDisplay';

export function RemoteModelPicker({
  agent,
  agentAvatarUri,
  open,
  defaultModelIdentity,
  selected,
  confirmLabel,
  onSelect,
  onClose,
}: {
  agent: AgentRef;
  agentAvatarUri?: string;
  open: boolean;
  defaultModelIdentity?: RemoteModelSelection;
  selected?: RemoteModelSelection;
  confirmLabel?: string;
  onSelect(model: RemoteModelOption): void;
  onClose(): void;
}) {
  const { t } = useI18n();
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
        const key = remoteModelChoiceKey(option);
        if (options.has(key)) continue;
        options.set(key, option);
        const group = groups.get(option.providerId);
        if (group) group.push(option);
        else groups.set(option.providerId, [option]);
      }
    }
    const rows = buildModelPickerListItems(
      Array.from(groups, ([providerId, items]) => {
        const first = items[0]!;
        const title = first.providerName;
        const isNativeGroup = isRemoteNativeModel(first);
        return {
          key: providerId,
          title,
          provider: {
            id: providerId,
            name: title,
            builtinOnly: true,
            ...(first.providerIconHint
              ? { presetProviderId: first.providerIconHint, logoKey: first.providerIconHint }
              : {}),
            ...(isNativeGroup && agentAvatarUri ? { avatarUri: agentAvatarUri } : {}),
          },
          items: items.map((model) => {
            const key = remoteModelChoiceKey(model);
            const badges = getRemoteModelPickerBadges(model.capabilities);
            return {
              key,
              selectionId: key,
              name: model.name,
              description: model.name === model.modelId ? undefined : model.modelId,
              avatar: resolveRemoteModelAvatarProps(model, agentAvatarUri),
              ...(badges ? { badges } : {}),
            };
          }),
        };
      }),
    );
    return { options, rows };
  }, [agentAvatarUri, pages]);
  const choice = confirmLabel ? replacement : (selected ?? defaultModelIdentity);
  const choose = (key: string) => {
    const option = options.get(key);
    if (!option) return;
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
      footer={
        confirmLabel ? (
          <Button
            disabled={!replacement}
            onPress={() => {
              if (replacement) onSelect(replacement);
            }}
          >
            {confirmLabel}
          </Button>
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
              selectedModelId={choice ? remoteModelChoiceKey(choice) : null}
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
                      variant: 'link',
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
