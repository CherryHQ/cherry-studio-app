import TrashIcon from '@cherrystudio/app-icons/icons/trash-2';
import {
  Badge,
  BottomSheet,
  Button,
  ContentState,
  LongText,
  NoticeLine,
  Section,
  Typography,
  useAlert,
  useToast,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline, ScrollPage, StateRegion } from '@cherrystudio/ui/layout';
import { useCallback, useState } from 'react';
import { Keyboard } from 'react-native';

import { useAgentMemoryEntries, useAgentMemoryMutations } from '@/frontend/hooks/agent';
import { useI18n } from '@/frontend/i18n';
import { AGENT_MEMORY_LIMITS, type AgentMemoryEntry } from '@/shared/contracts/agentMemory';
import { detectSensitiveMemoryContent } from '@/shared/utils/sensitiveMemoryContent';

type AgentMemoryManagerProps = {
  agentId: string;
  memoryEnabled: boolean;
  onToggleEnabled?: (enabled: boolean) => void;
  inSheet?: boolean;
};

type EditorDraft =
  | { kind: 'create'; content: string }
  | { kind: 'edit'; entry: AgentMemoryEntry; content: string };

/**
 * Shared management view for one Agent's isolated private memory entries.
 * Used by both the standalone `/agents/[agentId]/memory` route and the chat-header sheet.
 */
export function AgentMemoryManager({
  agentId,
  memoryEnabled,
  onToggleEnabled,
  inSheet = false,
}: AgentMemoryManagerProps) {
  const { t, format } = useI18n();
  const { alert } = useAlert();
  const { toast } = useToast();
  const { entries, error, isLoading, refetch } = useAgentMemoryEntries(agentId);
  const {
    clearEntries,
    createEntry,
    deleteEntry,
    isClearing,
    isCreating,
    isDeleting,
    isUpdating,
    updateEntry,
  } = useAgentMemoryMutations(agentId);
  const [draft, setDraft] = useState<EditorDraft | null>(null);

  const isBusy = isCreating || isUpdating || isDeleting || isClearing;

  const formatSourceLabel = useCallback(
    (entry: AgentMemoryEntry) => {
      if (entry.source.kind === 'manual') return t('agent.memory.sourceManual');
      const title = entry.source.sessionTitle?.trim();
      return title || t('agent.memory.sourceDeletedSession');
    },
    [t],
  );

  const openCreate = useCallback(() => {
    Keyboard.dismiss();
    setDraft({ kind: 'create', content: '' });
  }, []);

  const openEdit = useCallback((entry: AgentMemoryEntry) => {
    Keyboard.dismiss();
    setDraft({ kind: 'edit', entry, content: entry.content });
  }, []);

  const closeDraft = useCallback(() => {
    Keyboard.dismiss();
    setDraft(null);
  }, []);

  const commitSave = useCallback(
    async (activeDraft: EditorDraft, trimmed: string) => {
      try {
        if (activeDraft.kind === 'create') {
          await createEntry({ content: trimmed, source: { kind: 'manual' } });
          toast.show({ label: t('agent.memory.toast.created'), variant: 'success' });
        } else {
          await updateEntry({ entryId: activeDraft.entry.id, input: { content: trimmed } });
          toast.show({ label: t('agent.memory.toast.updated'), variant: 'success' });
        }
        setDraft(null);
      } catch {
        toast.show({ label: t('agent.memory.toast.saveFailed'), variant: 'danger' });
      }
    },
    [createEntry, t, toast, updateEntry],
  );

  const handleSaveDraft = useCallback(() => {
    if (!draft) return;
    const trimmed = draft.content.trim();
    if (!trimmed) {
      toast.show({ label: t('agent.memory.emptyContentError'), variant: 'warning' });
      return;
    }
    if (trimmed.length > AGENT_MEMORY_LIMITS.maxEntryChars) {
      toast.show({
        label: t('agent.memory.tooLongError', { max: AGENT_MEMORY_LIMITS.maxEntryChars }),
        variant: 'warning',
      });
      return;
    }
    const detection = detectSensitiveMemoryContent(trimmed);
    if (detection.isSensitive) {
      alert.confirm({
        confirmLabel: t('agent.memory.sensitiveConfirmSave'),
        description: t('agent.memory.sensitiveConfirmMessage'),
        onConfirm: () => {
          void commitSave(draft, trimmed);
        },
        title: t('agent.memory.sensitiveConfirmTitle'),
      });
      return;
    }
    void commitSave(draft, trimmed);
  }, [alert, commitSave, draft, t, toast]);

  const confirmDelete = useCallback(
    (entry: AgentMemoryEntry) => {
      Keyboard.dismiss();
      alert.confirm({
        confirmLabel: t('common.delete'),
        description: t('agent.memory.deleteMessage'),
        onConfirm: () => {
          void deleteEntry(entry.id)
            .then(() => {
              setDraft((current) =>
                current?.kind === 'edit' && current.entry.id === entry.id ? null : current,
              );
              toast.show({ label: t('agent.memory.toast.deleted'), variant: 'success' });
            })
            .catch(() => {
              toast.show({ label: t('agent.memory.toast.deleteFailed'), variant: 'danger' });
            });
        },
        role: 'destructive',
        title: t('agent.memory.deleteTitle'),
      });
    },
    [alert, deleteEntry, t, toast],
  );

  const confirmClear = useCallback(() => {
    Keyboard.dismiss();
    alert.confirm({
      confirmLabel: t('agent.memory.clearConfirm'),
      description: t('agent.memory.clearMessage', { count: entries.length }),
      onConfirm: () => {
        void clearEntries()
          .then(() => {
            setDraft(null);
            toast.show({ label: t('agent.memory.toast.cleared'), variant: 'success' });
          })
          .catch(() => {
            toast.show({ label: t('agent.memory.toast.clearFailed'), variant: 'danger' });
          });
      },
      role: 'destructive',
      title: t('agent.memory.clearTitle'),
    });
  }, [alert, clearEntries, entries.length, t, toast]);

  let body;
  if (isLoading) {
    body = (
      <StateRegion spacing="card">
        <ContentState.Loading title={t('agent.memory.loading')} />
      </StateRegion>
    );
  } else if (error) {
    body = (
      <StateRegion spacing="card">
        <ContentState.Error
          primaryAction={{
            children: t('common.retry'),
            onPress: () => {
              void refetch();
            },
          }}
          title={t('agent.memory.loadFailed')}
        />
      </StateRegion>
    );
  } else if (entries.length === 0) {
    body = (
      <StateRegion spacing="card">
        <ContentState.Empty
          description={t('agent.memory.emptyDescription')}
          primaryAction={{
            children: t('agent.memory.add'),
            onPress: openCreate,
            testID: 'agent-memory-add',
          }}
          title={t('agent.memory.emptyTitle')}
        />
      </StateRegion>
    );
  } else {
    body = (
      <ContentStack gap="section">
        <Inline gap="item">
          <Button
            disabled={isBusy}
            onPress={openCreate}
            size="sm"
            testID="agent-memory-add"
            variant="secondary"
          >
            {t('agent.memory.add')}
          </Button>
          <Button
            disabled={isBusy}
            loading={isClearing}
            onPress={confirmClear}
            size="sm"
            testID="agent-memory-clear"
            variant="ghost"
          >
            <Typography.Compact emphasis="medium" tone="destructive">
              {t('agent.memory.clearAll')}
            </Typography.Compact>
          </Button>
        </Inline>
        <Section title={t('agent.memory.listTitle', { count: entries.length })}>
          {entries.map((entry) => (
            <Section.Item
              description={
                <ContentStack gap="detail">
                  <Inline align="center" gap="compact">
                    <Typography.Caption numberOfLines={1} tone="muted">
                      {formatSourceLabel(entry)}
                    </Typography.Caption>
                    <Typography.Caption tone="muted">
                      {format.dateTime(new Date(entry.updatedAt))}
                    </Typography.Caption>
                    {entry.sensitive ? (
                      <Badge label={t('agent.memory.sensitiveBadge')} tone="warning" />
                    ) : null}
                  </Inline>
                </ContentStack>
              }
              key={entry.id}
              label={
                <Typography.Body numberOfLines={3} selectable={false}>
                  {entry.content}
                </Typography.Body>
              }
              onPress={() => openEdit(entry)}
              showChevron={false}
              testID={`agent-memory-item-${entry.id}`}
              trailing={
                <Button
                  accessibilityLabel={t('common.delete')}
                  disabled={isBusy}
                  icon={<TrashIcon />}
                  onPress={() => confirmDelete(entry)}
                  size="xs"
                  testID={`agent-memory-delete-${entry.id}`}
                  variant="ghost"
                />
              }
            />
          ))}
        </Section>
      </ContentStack>
    );
  }

  const editorBody = draft ? (
    <ContentStack gap="section" size="fill">
      <LongText.Editor
        accessibilityLabel={t('agent.memory.contentLabel')}
        onChangeText={(content) => setDraft({ ...draft, content })}
        placeholder={t('agent.memory.contentPlaceholder')}
        testID="agent-memory-editor-input"
        value={draft.content}
      />
      {draft.kind === 'edit' ? (
        <ContentStack gap="detail">
          <Typography.Caption tone="muted">
            {t('agent.memory.sourceLabel', { source: formatSourceLabel(draft.entry) })}
          </Typography.Caption>
          <Typography.Caption tone="muted">
            {t('agent.memory.createdAtLabel', {
              date: format.dateTime(new Date(draft.entry.createdAt)),
            })}
          </Typography.Caption>
          <Typography.Caption tone="muted">
            {t('agent.memory.updatedAtLabel', {
              date: format.dateTime(new Date(draft.entry.updatedAt)),
            })}
          </Typography.Caption>
        </ContentStack>
      ) : (
        <NoticeLine text={t('agent.memory.manualHint')} tone="info" />
      )}
    </ContentStack>
  ) : null;

  const editorFooter = draft ? (
    <ContentStack gap="item">
      <Button
        disabled={isCreating || isUpdating}
        loading={isCreating || isUpdating}
        onPress={handleSaveDraft}
        size="lg"
        testID="agent-memory-editor-save"
      >
        {t('common.save')}
      </Button>
      {draft.kind === 'edit' ? (
        <Button
          disabled={isBusy}
          onPress={() => confirmDelete(draft.entry)}
          size="sm"
          testID="agent-memory-editor-delete"
          variant="ghost"
        >
          <Typography.Compact emphasis="medium" tone="destructive">
            {t('common.delete')}
          </Typography.Compact>
        </Button>
      ) : null}
    </ContentStack>
  ) : undefined;

  if (inSheet && draft !== null) {
    return (
      <ScrollPage
        contentInsetAdjustmentBehavior="never"
        gap="section"
        keyboardShouldPersistTaps="handled"
        testID="agent-memory-editor-inline"
      >
        <Inline align="center" gap="item" justify="between">
          <Typography.Body emphasis="strong">
            {t(draft.kind === 'edit' ? 'agent.memory.editTitle' : 'agent.memory.addTitle')}
          </Typography.Body>
          <Button
            disabled={isBusy}
            onPress={closeDraft}
            size="sm"
            testID="agent-memory-editor-cancel"
            variant="ghost"
          >
            {t('common.cancel')}
          </Button>
        </Inline>
        {editorBody}
        {editorFooter}
      </ScrollPage>
    );
  }

  return (
    <>
      <ScrollPage
        contentInsetAdjustmentBehavior={inSheet ? 'never' : 'automatic'}
        gap="section"
        keyboardShouldPersistTaps="handled"
        testID="agent-memory-screen"
      >
        <Section footer={t('agent.memory.isolationHint')}>
          {onToggleEnabled ? (
            <Section.SwitchItem
              description={t(
                memoryEnabled
                  ? 'agent.memory.enabledDescription'
                  : 'agent.memory.disabledDescription',
              )}
              label={t('agent.memory.toggleLabel')}
              onValueChange={onToggleEnabled}
              testID="agent-memory-manager-toggle"
              value={memoryEnabled}
            />
          ) : null}
        </Section>
        {!memoryEnabled ? (
          <NoticeLine
            testID="agent-memory-disabled-notice"
            text={t('agent.memory.disabledNotice')}
            tone="warning"
          />
        ) : null}
        {body}
      </ScrollPage>
      {inSheet ? null : (
        <BottomSheet
          avoidKeyboard
          footer={editorFooter}
          onClose={closeDraft}
          open={draft !== null}
          size="large"
          testID="agent-memory-editor-sheet"
          title={t(draft?.kind === 'edit' ? 'agent.memory.editTitle' : 'agent.memory.addTitle')}
        >
          {editorBody}
        </BottomSheet>
      )}
    </>
  );
}
