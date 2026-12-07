import CheckIcon from '@cherrystudio/app-icons/icons/check';
import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import SquarePenIcon from '@cherrystudio/app-icons/icons/square-pen';
import { BottomSheet, Button, ContentState } from '@cherrystudio/ui/components';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, Text, View } from 'react-native';

import type { AgentSummary } from '@/frontend/appShell/conversation';
import { AgentAvatar } from '@/frontend/components/Avatar';
import { ManagedMark, useManagedLabel, withResourcePolicy } from '@/frontend/components/Policy';
import { agentPolicy } from '@/shared/data/managedPolicy';

type AgentPickerItem = Omit<AgentSummary, 'ref'>;

type AgentPickerCatalog = {
  items: readonly AgentPickerItem[];
  isError: boolean;
  isLoading: boolean;
  refetch: () => unknown;
  hasNextPage?: boolean;
  isFetchingNextPage?: boolean;
  fetchNextPage?: () => unknown;
};

export type AgentPickerSheetProps = {
  currentAgentId?: string;
  catalog: AgentPickerCatalog;
  emptyState?: ReactNode;
  description?: string;
  onSelect(agentId: string): void;
  onEdit?(agentId: string): void;
  onCreate?(): void;
  onClose: () => void;
  onClosed?: () => void;
  open: boolean;
  testID?: string;
  title?: string;
  unavailableModelLabel?: string;
};

export function AgentPickerSheet({
  currentAgentId,
  catalog,
  emptyState,
  description,
  onSelect,
  onEdit,
  onCreate,
  onClose,
  onClosed,
  open,
  testID = 'agent-picker',
  title,
  unavailableModelLabel,
}: AgentPickerSheetProps) {
  const { t } = useTranslation();
  const { items: agents, isError, isLoading, refetch } = catalog;
  const [previousOpen, setPreviousOpen] = useState(open);
  const [pinnedAgentId, setPinnedAgentId] = useState(currentAgentId);
  const pendingCloseAction = useRef<() => void>(undefined);
  if (previousOpen !== open) {
    setPreviousOpen(open);
    if (open) setPinnedAgentId(currentAgentId);
  }
  useLayoutEffect(() => {
    if (open) pendingCloseAction.current = undefined;
  }, [open]);
  const previousAgentIdRef = useRef(currentAgentId);
  useLayoutEffect(() => {
    if (previousAgentIdRef.current !== currentAgentId) {
      previousAgentIdRef.current = currentAgentId;
      pendingCloseAction.current = undefined;
    }
  }, [currentAgentId]);
  useLayoutEffect(
    () => () => {
      pendingCloseAction.current = undefined;
    },
    [],
  );

  const selectAgent = (agentId: string) => {
    if (!open || pendingCloseAction.current) return;
    onClose();
    if (agentId !== currentAgentId) onSelect(agentId);
  };
  const closeWithAction = (action: () => void) => {
    if (!open || pendingCloseAction.current) return;
    pendingCloseAction.current = action;
    onClose();
  };
  const editAgent = onEdit
    ? (agentId: string) => closeWithAction(() => onEdit(agentId))
    : undefined;
  const handleClosed = () => {
    const action = pendingCloseAction.current;
    pendingCloseAction.current = undefined;
    action?.();
    onClosed?.();
  };

  return (
    <BottomSheet
      footer={
        onCreate ? (
          <Button
            icon={<PlusIcon className="size-5 text-foreground" />}
            onPress={() => closeWithAction(onCreate)}
            variant="secondary"
          >
            <Button.Label>{t('agent.actions.create')}</Button.Label>
          </Button>
        ) : undefined
      }
      onClose={onClose}
      onClosed={handleClosed}
      open={open}
      size="medium"
      testID={testID}
      title={title ?? t('agent.list.title')}
    >
      <ScrollView
        className="min-h-0 flex-1"
        contentContainerClassName="px-4 pt-2 pb-4"
        showsVerticalScrollIndicator={false}
      >
        {description ? (
          <Text className="px-3 pb-3 text-sm text-muted-foreground">{description}</Text>
        ) : null}
        {isLoading ? (
          <ContentState.Loading title={t('agent.list.loading')} />
        ) : isError ? (
          <ContentState.Error
            primaryAction={{
              children: t('agent.actions.retry'),
              onPress: () => void refetch(),
            }}
            title={t('agent.list.loadFailed')}
          />
        ) : agents.length === 0 ? (
          (emptyState ?? (
            <ContentState.Empty
              description={t('agent.list.emptyDescription')}
              title={t('agent.list.emptyTitle')}
            />
          ))
        ) : (
          <View className="gap-1">
            {[
              ...agents.filter((agent) => agent.id === pinnedAgentId),
              ...agents.filter((agent) => agent.id !== pinnedAgentId),
            ].map((agent) => (
              <AgentPickerRow
                agent={agent}
                key={agent.id}
                onEdit={editAgent}
                onSelect={selectAgent}
                selected={agent.id === currentAgentId}
                unavailableModelLabel={unavailableModelLabel}
              />
            ))}
          </View>
        )}
        {catalog.hasNextPage && catalog.fetchNextPage ? (
          <Button
            variant="ghost"
            loading={catalog.isFetchingNextPage}
            onPress={() => void catalog.fetchNextPage?.()}
          >
            {t('remoteAgent.loadMore')}
          </Button>
        ) : null}
      </ScrollView>
    </BottomSheet>
  );
}

function AgentPickerRowView({
  agent,
  onEdit,
  onSelect,
  selected,
  unavailableModelLabel,
}: {
  agent: AgentPickerItem;
  onEdit?: (agentId: string) => void;
  onSelect: (agentId: string) => void;
  selected: boolean;
  unavailableModelLabel?: string;
}) {
  const { t } = useTranslation();
  const accessibilityLabel = useManagedLabel(agent.name);

  return (
    <View className="min-w-0 flex-row items-center gap-2">
      <Pressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="radio"
        accessibilityState={{ checked: selected }}
        className="min-w-0 flex-1 flex-row items-center gap-3 rounded-xl py-1 active:bg-secondary-active"
        onPress={() => onSelect(agent.id)}
      >
        <AgentAvatar
          avatar={agent.avatar}
          emoji={agent.emoji}
          name={agent.name}
          size={36}
          uri={agent.avatarUri}
        />
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="min-w-0 flex-row items-center gap-2">
            <Text
              className="min-w-0 shrink font-semibold text-base text-foreground"
              numberOfLines={1}
            >
              {agent.name}
            </Text>
            <ManagedMark />
          </View>
          {agent.modelName || agent.configuration !== 'unknown' ? (
            <Text className="text-muted-foreground text-xs" numberOfLines={1}>
              {agent.modelName ??
                (agent.configuration === 'unavailable' && unavailableModelLabel
                  ? unavailableModelLabel
                  : t('agent.model.none'))}
            </Text>
          ) : null}
        </View>
        {selected ? <CheckIcon className="size-5 shrink-0 text-foreground" /> : null}
      </Pressable>
      {onEdit ? (
        <Pressable
          accessibilityLabel={`${t('common.edit')}: ${agent.name}`}
          accessibilityRole="button"
          className="size-10 shrink-0 items-center justify-center rounded-full active:bg-secondary"
          hitSlop={4}
          onPress={() => onEdit(agent.id)}
        >
          <SquarePenIcon className="size-5 text-muted-foreground" />
        </Pressable>
      ) : null}
    </View>
  );
}

/** Each row follows its own Agent's policy. */
const AgentPickerRow = withResourcePolicy(AgentPickerRowView, ({ agent }) => agentPolicy(agent));
