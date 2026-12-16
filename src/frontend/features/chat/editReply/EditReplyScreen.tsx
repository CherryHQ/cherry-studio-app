import {
  ContentState,
  MessagePart,
  useAlert,
  useToast,
  FormPage,
  LongText,
} from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';
import { useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

import { RouteHeader, type HeaderToolbarAction } from '@/frontend/appShell/header';
import {
  MessagePartRenderer,
  ToolGroupPart,
  useMessageProcessTitle,
  type ToolMessagePart,
} from '@/frontend/components/Message';
import { useBackendModule } from '@/frontend/data';
import { useQuery } from '@/frontend/data/hooks';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';
import type { AgentMessageView } from '@/shared/contracts/agent';
import type { CherryMessagePart } from '@/shared/data/types/message';

import { getSendErrorLabelKey } from '../components/ChatInput/utils/sendErrorLabel';
import type { EditReplyTarget } from './editReplyRoute';
import { type ReplyEditorText, replyEditorItems } from './replyEditorItems';

/** Loads the answer once; the editor keeps its own drafts while the transcript moves on. */
export function EditReplyScreen() {
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ sessionId?: string; messageId?: string }>();
  const sessionId = getSingleRouteParam(params.sessionId);
  const messageId = getSingleRouteParam(params.messageId);
  const { data, isLoading, isError, refetch } = useQuery('/agent-sessions/:sessionId/messages', {
    enabled: Boolean(sessionId && messageId),
    params: { sessionId: sessionId ?? '' },
    query: { ids: messageId ? [messageId] : undefined, deferToolOutputs: false },
  });
  const [message, setMessage] = useState<AgentMessageView>();
  const loaded = data?.items[0];
  if (!message && loaded) setMessage(loaded);
  const title = t('chat.messageActions.edit');

  if (!message && isLoading)
    return (
      <>
        <RouteHeader title={title} />
        <StateRegion spacing="card">
          <ContentState.Loading title={t('chat.history.loading')} />
        </StateRegion>
      </>
    );
  if (!message || !sessionId || !messageId)
    return (
      <>
        <RouteHeader title={title} />
        <StateRegion spacing="card">
          <ContentState.Error
            {...(isError
              ? { primaryAction: { children: t('common.retry'), onPress: () => void refetch() } }
              : {})}
            title={t(isError ? 'chat.history.loadFailed' : 'chat.messageActions.editUnavailable')}
          />
        </StateRegion>
      </>
    );
  return <ReplyEditor message={message} target={{ sessionId, messageId }} />;
}

function ReplyEditor({ message, target }: { message: AgentMessageView; target: EditReplyTarget }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { toast } = useToast();
  const { alert } = useAlert();
  const agent = useBackendModule('agent');
  const { answer, parts, process, stats } = useMemo(() => replyEditorItems(message), [message]);
  const processTitle = useMessageProcessTitle(stats, parts);
  const texts = useMemo(
    () => [...process, ...answer].filter((item): item is ReplyEditorText => item.kind === 'text'),
    [answer, process],
  );
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const [saving, setSaving] = useState(false);
  const changed = texts.flatMap((item) => {
    const draft = drafts[item.key];
    return draft === undefined || draft === item.text
      ? []
      : [{ id: item.key, expectedText: item.text, text: draft }];
  });
  const canSave = changed.length > 0 && changed.every((part) => part.text.trim().length > 0);
  // Leaving drops unsaved edits only after confirmation; a save in flight holds the page.
  const [leaving, setLeaving] = useState(false);
  const allowLeave = usePreventRemove(!leaving && (saving || changed.length > 0), ({ repeat }) => {
    if (saving) return;
    Keyboard.dismiss();
    alert.confirm({
      confirmLabel: t('common.discard'),
      description: t('chat.messageActions.editDiscardMessage'),
      onConfirm: () => {
        setLeaving(true);
        repeat();
      },
      role: 'destructive',
      title: t('chat.messageActions.editDiscardTitle'),
    });
  });

  const save = async () => {
    if (!canSave || saving) return;
    Keyboard.dismiss();
    setSaving(true);
    try {
      await agent.editMessage({ ...target, parts: changed });
      toast.show({ label: t('chat.messageActions.editSaved'), variant: 'success' });
      setLeaving(true);
      allowLeave();
      router.back();
    } catch (error) {
      toast.show({
        label: t(getSendErrorLabelKey(error) ?? 'chat.messageActions.editFailed'),
        variant: 'danger',
      });
      setSaving(false);
    }
  };
  const actions: HeaderToolbarAction[] = [
    {
      disabled: !canSave || saving,
      key: 'save',
      label: t(saving ? 'common.saving' : 'common.save'),
      onPress: () => void save(),
      testID: 'edit-reply-save',
      type: 'label',
    },
  ];
  const segment = (item: ReplyEditorText, title?: string) => (
    <LongText.Segment
      accessibilityLabel={t('chat.messageActions.edit')}
      editable={!saving}
      key={item.key}
      onChangeText={(text) => setDrafts((current) => ({ ...current, [item.key]: text }))}
      title={title}
      value={drafts[item.key] ?? item.text}
    />
  );

  return (
    <>
      <RouteHeader rightActions={actions} title={t('chat.messageActions.edit')} />
      <FormPage.Segments>
        <LongText.Hint>{t('chat.messageActions.editDescription')}</LongText.Hint>
        {/* The transcript's own process parts: reasoning and tool records read exactly as there. */}
        {process.length > 0 ? (
          <MessagePart.Process defaultExpanded state="complete" title={processTitle}>
            {process.map((item) =>
              item.kind === 'text' ? (
                segment(item)
              ) : item.kind === 'tools' ? (
                <ReadOnlyToolGroup
                  key={item.key}
                  messageId={message.id}
                  parts={parts}
                  tools={item.tools}
                />
              ) : (
                <MessagePartRenderer
                  isStreaming={false}
                  key={item.key}
                  messageId={message.id}
                  sessionId={target.sessionId}
                  partId={item.key}
                  messageParts={parts}
                  part={item.part}
                />
              ),
            )}
          </MessagePart.Process>
        ) : null}
        {answer.map((item, index) =>
          segment(
            item,
            process.length > 0 && index === 0 ? t('chat.messageActions.editAnswer') : undefined,
          ),
        )}
      </FormPage.Segments>
    </>
  );
}

function ReadOnlyToolGroup({
  messageId,
  parts,
  tools,
}: {
  messageId: string;
  parts: readonly CherryMessagePart[];
  tools: readonly ToolMessagePart[];
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <ToolGroupPart
      expanded={expanded}
      isStreaming={false}
      isThinking={false}
      onExpandedChange={setExpanded}
      tools={tools}
    >
      {tools.map((part) => (
        <MessagePartRenderer
          isStreaming={false}
          key={part.toolCallId}
          messageId={messageId}
          messageParts={parts}
          part={part}
        />
      ))}
    </ToolGroupPart>
  );
}
