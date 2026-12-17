import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import {
  BottomSheet,
  Button,
  ContentState,
  Picker,
  IdentityChoice,
  Glyph,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { AgentSummary, ConversationSourceRef } from '@/frontend/appShell/conversation';
import { AgentAvatar } from '@/frontend/components/Avatar';
import { CloudMark } from '@/frontend/components/CloudMark';
import { SearchRow } from '@/frontend/components/InlineSearch/SearchRow';
import { ManagedMark, useManagedLabel, withResourcePolicy } from '@/frontend/components/Policy';
import { agentPolicy } from '@/shared/data/managedPolicy';

export type AgentPickerItem = Omit<AgentSummary, 'ref'>;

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
  currentAgentSource?: ConversationSourceRef['kind'];
  catalog: AgentPickerCatalog;
  emptyState?: ReactNode;
  notice?: ReactNode;
  description?: string;
  searchable?: boolean;
  onSelect(agentId: string, agent: AgentPickerItem): void;
  onEdit?(agentId: string): void;
  onCreate?(): void;
  onClose: () => void;
  onClosed?: () => void;
  open: boolean;
  renderAvatar?: (agent: AgentPickerItem, size: number) => ReactNode;
  testID?: string;
  title?: string;
};

export function AgentPickerSheet({
  currentAgentId,
  currentAgentSource,
  catalog,
  emptyState,
  notice,
  description,
  searchable = false,
  onSelect,
  onEdit,
  onCreate,
  onClose,
  onClosed,
  open,
  renderAvatar,
  testID = 'agent-picker',
  title,
}: AgentPickerSheetProps) {
  const { t } = useTranslation();
  const { items: agents, isError, isLoading, refetch } = catalog;
  const [query, setQuery] = useState('');
  const [previousOpen, setPreviousOpen] = useState(open);
  const [pinnedAgent, setPinnedAgent] = useState({
    id: currentAgentId,
    source: currentAgentSource,
  });
  const pendingCloseAction = useRef<() => void>(undefined);
  if (previousOpen !== open) {
    setPreviousOpen(open);
    if (open) {
      setPinnedAgent({ id: currentAgentId, source: currentAgentSource });
      setQuery('');
    }
  }
  useLayoutEffect(() => {
    if (open) pendingCloseAction.current = undefined;
  }, [open]);
  const previousAgentKey = `${currentAgentSource ?? ''}:${currentAgentId ?? ''}`;
  const previousAgentKeyRef = useRef(previousAgentKey);
  useLayoutEffect(() => {
    if (previousAgentKeyRef.current !== previousAgentKey) {
      previousAgentKeyRef.current = previousAgentKey;
      pendingCloseAction.current = undefined;
    }
  }, [previousAgentKey]);
  useLayoutEffect(
    () => () => {
      pendingCloseAction.current = undefined;
    },
    [],
  );

  const isSelected = (agent: AgentPickerItem) =>
    isAgentMatch(agent, currentAgentId, currentAgentSource);
  const isPinned = (agent: AgentPickerItem) =>
    isAgentMatch(agent, pinnedAgent.id, pinnedAgent.source);
  const selectAgent = (agent: AgentPickerItem) => {
    if (!open || pendingCloseAction.current) return;
    onClose();
    if (!isSelected(agent)) onSelect(agent.id, agent);
  };
  const closeWithAction = (action: () => void) => {
    if (!open || pendingCloseAction.current) return;
    pendingCloseAction.current = action;
    onClose();
  };
  const editAgent = onEdit
    ? (agentId: string) => closeWithAction(() => onEdit(agentId))
    : undefined;
  const normalizedQuery = searchable ? query.trim().toLowerCase() : '';
  const filteredAgents = useMemo(() => {
    if (!normalizedQuery) return agents;
    return agents.filter((agent) =>
      [agent.name, agent.modelName, agent.groupName].some((field) =>
        field?.toLowerCase().includes(normalizedQuery),
      ),
    );
  }, [agents, normalizedQuery]);
  const handleClosed = () => {
    const action = pendingCloseAction.current;
    pendingCloseAction.current = undefined;
    setQuery('');
    action?.();
    onClosed?.();
  };

  return (
    <BottomSheet
      footer={
        onCreate ? (
          <Button
            icon={<Glyph icon={PlusIcon} size="control" />}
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
      {searchable ? (
        <SearchRow
          onChangeText={setQuery}
          placement="sheet"
          testID={`${testID}-search`}
          value={query}
          variant="subtle"
        />
      ) : null}
      <Picker.List description={description}>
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
        ) : filteredAgents.length === 0 ? (
          <ContentState.Empty title={t('agent.list.noResults')} />
        ) : (
          <ContentStack gap="tight">
            {[
              ...filteredAgents.filter((agent) => isPinned(agent)),
              ...filteredAgents.filter((agent) => !isPinned(agent)),
            ].map((agent) => (
              <AgentPickerRow
                agent={agent}
                key={
                  agent.source?.kind === 'team'
                    ? `team:${agent.source.bindingId}:${agent.id}`
                    : `${agent.source?.kind ?? 'default'}:${agent.id}`
                }
                onEdit={editAgent}
                onSelect={selectAgent}
                renderAvatar={renderAvatar}
                selected={isSelected(agent)}
              />
            ))}
          </ContentStack>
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
        {notice}
      </Picker.List>
    </BottomSheet>
  );
}

function AgentPickerRowView({
  agent,
  onEdit,
  onSelect,
  renderAvatar,
  selected,
}: {
  agent: AgentPickerItem;
  onEdit?: (agentId: string) => void;
  onSelect: (agent: AgentPickerItem) => void;
  renderAvatar?: (agent: AgentPickerItem, size: number) => ReactNode;
  selected: boolean;
}) {
  const { t } = useTranslation();
  const baseAccessibilityLabel = useManagedLabel(agent.name);
  const isCloud = agent.source?.kind === 'team';
  const accessibilityLabel = isCloud
    ? `${baseAccessibilityLabel}, ${t('teamAgent.cloudExecution')}`
    : baseAccessibilityLabel;
  const subtitle =
    agent.modelName ??
    agent.groupName ??
    (agent.configuration !== 'unknown' ? t('agent.model.none') : undefined);

  return (
    <IdentityChoice
      accessibilityLabel={accessibilityLabel}
      description={subtitle}
      edit={
        onEdit && !isCloud
          ? {
              accessibilityLabel: `${t('common.edit')}: ${agent.name}`,
              onPress: () => onEdit(agent.id),
            }
          : undefined
      }
      label={agent.name}
      marks={
        <>
          {isCloud ? <CloudMark /> : null}
          <ManagedMark />
        </>
      }
      onPress={() => onSelect(agent)}
      renderAvatar={(size) =>
        renderAvatar ? (
          renderAvatar(agent, size)
        ) : (
          <AgentAvatar
            avatar={agent.avatar}
            emoji={agent.emoji}
            name={agent.name}
            size={size}
            uri={agent.avatarUri}
          />
        )
      }
      selected={selected}
    />
  );
}

function isAgentMatch(
  agent: AgentPickerItem,
  agentId: string | undefined,
  agentSource: ConversationSourceRef['kind'] | undefined,
) {
  return agent.id === agentId && (!agentSource || (agent.source?.kind ?? 'local') === agentSource);
}

/** Each row follows its own Agent's policy. */
const AgentPickerRow = withResourcePolicy(AgentPickerRowView, ({ agent }) => agentPolicy(agent));
