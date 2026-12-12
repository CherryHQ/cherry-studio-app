import BotIcon from '@cherrystudio/app-icons/icons/bot';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import { BottomSheet, Button, Input, Section, useToast } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { type PropsWithChildren, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, Pressable, ScrollView, Text, View } from 'react-native';

import { chatHref } from '@/frontend/appShell/navigation/chat';
import { MessageDetailText } from '@/frontend/components/MessageDetail';
import { useBackendModule } from '@/frontend/data';
import { useAgentSession } from '@/frontend/hooks/agent';
import { formatAiUsageCost } from '@/frontend/utils/aiUsage';
import { formatCompactNumber } from '@/frontend/utils/compactNumber';
import type { SubagentProtocol, SubagentSummary } from '@/shared/contracts/agent';
import { parseUniqueModelId } from '@/shared/data/types/model';

import { useSubagents } from './SubagentProvider';
import { subagentStatus } from './subagentStatus';

function TaskActions({ task }: { task: SubagentSummary }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { subagents } = useBackendModule('agent');
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(false);
  const { active, stopping, retryable } = subagentStatus(task);
  async function control(command: Parameters<SubagentProtocol['control']>[1]) {
    if (pending || !subagents) return;
    setPending(true);
    try {
      await subagents.control(task.parentId, command);
      if (command.action === 'message') setDraft('');
    } catch {
      toast.show({ label: t('chat.subagent.actionFailed'), variant: 'danger' });
    } finally {
      setPending(false);
    }
  }
  const send = () => {
    if (draft.trim()) void control({ action: 'message', id: task.id, message: draft.trim() });
  };
  return (
    <View className="flex-row items-center gap-2">
      <View className="min-w-0 flex-1">
        <Input
          accessibilityLabel={t('chat.subagent.message')}
          placeholder={t('chat.subagent.message')}
          disabled={pending || stopping}
          maxLength={32000}
          onChangeText={setDraft}
          value={draft}
          returnKeyType="send"
          onSubmitEditing={send}
          testID="subagent-instructions"
        />
      </View>
      {draft.trim() || (!active && !retryable) ? (
        <Button
          size="sm"
          disabled={!draft.trim() || pending || stopping}
          onPress={send}
          testID="subagent-send"
        >
          {t('chat.interaction.send')}
        </Button>
      ) : null}
      {active ? (
        <Button
          variant="outline"
          size="sm"
          disabled={pending || stopping}
          testID="subagent-stop"
          onPress={() => void control({ action: 'stop', id: task.id })}
        >
          {t('chat.subagent.stop')}
        </Button>
      ) : retryable && !draft.trim() ? (
        <Button
          size="sm"
          disabled={pending}
          testID="subagent-retry"
          onPress={() => void control({ action: 'retry', id: task.id })}
        >
          {t('common.retry')}
        </Button>
      ) : null}
    </View>
  );
}

export function SubagentDetails({ task, onOpen }: { task: SubagentSummary; onOpen?: () => void }) {
  const { t, i18n } = useTranslation();
  const { last, label } = subagentStatus(task);
  const router = useRouter();
  const session = useAgentSession(
    onOpen && task.runs.some((run) => run.state !== 'queued') ? task.id : undefined,
  );
  const costs = task.costs.map((item) =>
    formatAiUsageCost(item.amount, item.currency, i18n.language, 'code'),
  );
  const usage = [
    t('chat.messageUsage.tokensValue', { value: formatCompactNumber(task.totalTokens) }),
    ...costs,
  ].join(' · ');
  return (
    <View className="gap-4">
      <View className="gap-1">
        <Text className="text-sm font-medium text-foreground">
          {[
            t(label),
            t(last.background ? 'chat.subagent.background' : 'chat.subagent.foreground'),
            parseUniqueModelId(task.modelId).modelId,
          ].join(' · ')}
        </Text>
        <Text className="text-xs text-muted-foreground">{usage}</Text>
        {task.unpriced ? (
          <Text className="text-xs text-muted-foreground">
            {t('chat.messageUsage.partialCost')}
          </Text>
        ) : null}
      </View>
      {session.data && onOpen ? (
        <Button
          size="sm"
          variant={task.waiting ? 'default' : 'secondary'}
          testID="subagent-open-history"
          onPress={() => {
            onOpen();
            router.push(chatHref({ kind: 'session', sessionId: task.id }));
          }}
        >
          {task.waiting ? t('chat.subagent.respond') : t('chat.subagent.history')}
        </Button>
      ) : null}
      <MessageDetailText title={t('chat.subagent.task')} value={last.prompt} />
      <MessageDetailText title={t('chat.tool.error')} tone="danger" value={last.error} />
      <MessageDetailText title={t('chat.tool.result')} value={task.report} />
      <MessageDetailText
        title={t('chat.artifactsDrawer.artifactsSection')}
        value={task.files.map((file) => file.filename ?? file.fileEntryId).join('\n')}
      />
    </View>
  );
}

export function SubagentDock({ children }: PropsWithChildren) {
  const { tasks, current } = useSubagents();
  const { t } = useTranslation();
  const router = useRouter();
  if (current)
    return (
      <View className="gap-2 rounded-2xl bg-card p-3">
        <View className="flex-row items-center justify-between gap-2">
          <Button
            size="sm"
            variant="ghost"
            onPress={() =>
              router.dismissTo(chatHref({ kind: 'session', sessionId: current.parentId }))
            }
          >
            {t('chat.subagent.parent')}
          </Button>
          <Text className="shrink text-sm text-muted-foreground">
            {t(subagentStatus(current).label)}
          </Text>
        </View>
        <TaskActions task={current} key={current.id} />
      </View>
    );
  return (
    <>
      {tasks.length ? <TaskList tasks={tasks} key={tasks[0]!.parentId} /> : null}
      {children}
    </>
  );
}

function TaskList({ tasks }: { tasks: SubagentSummary[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string>();
  const active = tasks.filter((task) => subagentStatus(task).active);
  const attention = active.find((task) => task.waiting);
  const focus = attention ?? active[0] ?? tasks.at(-1)!;
  const detail = tasks.find((task) => task.id === selected);
  const status =
    tasks.length > 1 && !attention
      ? t('chat.subagent.progress', { done: tasks.length - active.length, total: tasks.length })
      : t(subagentStatus(focus).label);
  const close = () => setOpen(false);
  const back = () => setSelected(undefined);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLiveRegion="polite"
        testID="subagent-tasks"
        onPress={() => {
          Keyboard.dismiss();
          setSelected((attention ?? (tasks.length === 1 ? focus : undefined))?.id);
          setOpen(true);
        }}
        className="mx-3 mb-1 min-h-11 flex-row items-center gap-2 rounded-2xl bg-card px-3 py-2 active:bg-secondary-active"
      >
        <BotIcon className="size-4 shrink-0 text-muted-foreground" />
        <Text className="min-w-0 flex-1 text-sm font-medium text-foreground" numberOfLines={1}>
          {attention || tasks.length === 1 ? focus.description : t('chat.subagent.title')}
        </Text>
        <Text
          className={
            attention ? 'text-xs font-medium text-primary' : 'text-xs text-muted-foreground'
          }
        >
          {status}
        </Text>
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
      </Pressable>
      <BottomSheet
        open={open}
        onClose={close}
        size="large"
        avoidKeyboard
        testID="subagent-sheet"
        backAction={
          detail && tasks.length > 1
            ? { accessibilityLabel: t('common.back'), onPress: back }
            : undefined
        }
        onBack={detail && tasks.length > 1 ? back : close}
        title={detail?.description ?? t('chat.subagent.title')}
        footer={detail ? <TaskActions task={detail} key={detail.id} /> : undefined}
      >
        <ScrollView
          key={detail?.id ?? 'list'}
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="px-5 py-3"
        >
          {detail ? (
            <SubagentDetails task={detail} onOpen={close} />
          ) : (
            <Section variant="plain">
              {tasks.map((task) => (
                <Section.Item
                  key={task.id}
                  label={task.description}
                  description={[
                    t(subagentStatus(task).label),
                    parseUniqueModelId(task.modelId).modelId,
                  ].join(' · ')}
                  onPress={() => setSelected(task.id)}
                  testID={'subagent-task-' + task.id}
                />
              ))}
            </Section>
          )}
        </ScrollView>
      </BottomSheet>
    </>
  );
}
