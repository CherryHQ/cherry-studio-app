import ArrowUpIcon from '@cherrystudio/app-icons/icons/arrow-up';
import XIcon from '@cherrystudio/app-icons/icons/x';
import {
  Button,
  DisclosureChevron,
  DisclosureContent,
  Surface,
  useAlert,
  useToast,
} from '@cherrystudio/ui/components';
import { memo, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { useLockTabBarMinimize } from '@/frontend/appShell/navigationShell/state';
import { useComposerActions } from '@/frontend/components/Composer';
import type { ComposerAttachmentDraft } from '@/frontend/components/Composer/utils/composerAttachments';
import type { AgentQueuedInput, QuoteFields } from '@/shared/contracts/agent';
import { fileEntryUrl } from '@/shared/data/types/file';

import { useChatQuoteActions } from '../../../quotes/ChatQuoteContext';
import { messageQuoteLine } from '../../../quotes/MessageQuotePreview';
import { restoreQuoteMentions } from '../../../quotes/quoteMentions';
import {
  useAgentChatClient,
  useAgentQueuedInputs,
  useAgentSessionExecuting,
} from '../../../runtime';
import { QueuedInputPreview } from './QueuedInputSheets';

const EMPTY_QUOTE_FIELDS: QuoteFields = {};

export const ChatInputQueue = memo(function ChatInputQueue({ sessionId }: { sessionId?: string }) {
  const inputs = useAgentQueuedInputs(sessionId);
  const isExecuting = useAgentSessionExecuting(sessionId);
  useLockTabBarMinimize(inputs.length > 0);
  const { t } = useTranslation();
  const { client } = useAgentChatClient();
  const { alert } = useAlert();
  const { toast } = useToast();
  const { getState, setDraft, setAttachments } = useComposerActions();
  const quoteActions = useChatQuoteActions();
  const [preview, setPreview] = useState<AgentQueuedInput>();
  const [expanded, setExpanded] = useState(true);
  const [pending, setPending] = useState<Record<string, 'steer' | 'withdraw' | false>>({});
  const locks = useRef(new Map<string, 'locked' | 'steered'>());
  const withdrawn = useRef(new Set<string>());
  const latest = useRef({ sessionId, isExecuting, mounted: true });
  useLayoutEffect(() => {
    latest.current = { sessionId, isExecuting, mounted: true };
    // An accepted steer can become a sendable queue row again after stopping the run.
    if (!isExecuting)
      for (const [key, status] of locks.current)
        if (status === 'steered') locks.current.delete(key);
    return () => {
      latest.current.mounted = false;
    };
  }, [isExecuting, sessionId]);
  const [previewSession, setPreviewSession] = useState(sessionId);
  if (previewSession !== sessionId) {
    setPreviewSession(sessionId);
    setPreview(undefined);
  }

  const withdraw = useCallback(
    async (input: AgentQueuedInput, restore: boolean) => {
      const beforeComposer = getState();
      if (!sessionId || (restore && beforeComposer.isSubmitting)) return;
      const targetSession = sessionId;
      const key = JSON.stringify([targetSession, input.turnId]);
      if (locks.current.has(key) || (!restore && withdrawn.current.has(key))) return;
      locks.current.set(key, 'locked');
      setPending((previous) => ({ ...previous, [input.turnId]: 'withdraw' }));
      const beforeQuote = quoteActions?.getFields() ?? EMPTY_QUOTE_FIELDS;
      let completed = false;
      try {
        // If newer composer content delayed restoration, retry only that local restoration.
        const result = withdrawn.current.has(key)
          ? 'withdrawn'
          : await client.cancelQueuedInput(targetSession, input.turnId);
        if (result !== 'withdrawn') {
          toast.show({
            label: t(
              result === 'already-started' ? 'chat.queue.alreadyStarted' : 'chat.queue.notFound',
            ),
          });
          return;
        }
        withdrawn.current.add(key);
        if (restore) {
          // A late result must never replace another Session's draft or newer composer content.
          const current = latest.current;
          if (!current.mounted || current.sessionId !== targetSession) return;
          const currentComposer = getState();
          const currentQuote = quoteActions?.getFields() ?? EMPTY_QUOTE_FIELDS;
          if (
            currentComposer.draft !== beforeComposer.draft ||
            currentComposer.attachments !== beforeComposer.attachments ||
            currentQuote !== beforeQuote
          ) {
            toast.show({ label: t('chat.queue.draftChanged'), variant: 'danger' });
            return;
          }
          const attachments = input.userMessage.parts.flatMap<ComposerAttachmentDraft>((part) =>
            part.type === 'file'
              ? [
                  {
                    id: part.id,
                    fileEntryId: part.fileEntryId,
                    kind: part.mediaType.startsWith('image/') ? 'image' : 'file',
                    mediaType: part.mediaType,
                    name: part.filename ?? t('chat.queue.message'),
                    status: 'ready',
                    uri: fileEntryUrl(part.fileEntryId),
                  },
                ]
              : [],
          );
          setDraft(
            input.userMessage.parts
              .flatMap((part) =>
                part.type === 'text' ? [restoreQuoteMentions(part.text, part.quotes)] : [],
              )
              .join('\n'),
          );
          setAttachments(attachments);
          const quoted = input.userMessage.parts.find(
            (part) => part.type === 'text' && part.quotes,
          );
          quoteActions?.restoreQuote(quoted?.type === 'text' ? quoted : {});
        }
        completed = true;
        if (latest.current.sessionId === targetSession) {
          setPreview((current) => (current?.turnId === input.turnId ? undefined : current));
        }
      } catch {
        toast.show({
          label: t(restore ? 'chat.queue.takeBackFailed' : 'chat.queue.removeFailed'),
          variant: 'danger',
        });
      } finally {
        // Keep completed actions locked until their rows disappear from the subscription.
        if (!completed) locks.current.delete(key);
        setPending((previous) => ({ ...previous, [input.turnId]: false }));
      }
    },
    [client, getState, quoteActions, sessionId, setAttachments, setDraft, t, toast],
  );

  const takeBack = useCallback(() => {
    if (!preview) return;
    const composer = getState();
    if (composer.isSubmitting || pending[preview.turnId]) return;
    if (locks.current.has(JSON.stringify([sessionId, preview.turnId]))) return;
    const target = preview;
    const targetSession = sessionId;
    const hasQuote = Boolean(quoteActions?.getFields().quotes?.length);
    if (composer.draft.length > 0 || composer.attachments.length > 0 || hasQuote) {
      alert.confirm({
        title: t('chat.queue.draftConflict'),
        confirmLabel: t('chat.queue.replaceDraft'),
        cancelLabel: t('chat.queue.cancelTakeBack'),
        role: 'destructive',
        onConfirm: () => {
          if (latest.current.mounted && latest.current.sessionId === targetSession) {
            void withdraw(target, true);
          }
        },
      });
    } else {
      void withdraw(target, true);
    }
  }, [alert, getState, pending, preview, quoteActions, sessionId, t, withdraw]);

  const steer = useCallback(
    async (input: AgentQueuedInput) => {
      if (!sessionId) return;
      const key = JSON.stringify([sessionId, input.turnId]);
      if (locks.current.has(key)) return;
      locks.current.set(key, 'locked');
      setPending((previous) => ({ ...previous, [input.turnId]: 'steer' }));
      let accepted = false;
      try {
        const result = await client.steerQueuedInput(sessionId, input.turnId);
        accepted = result === 'accepted';
        if (!accepted)
          toast.show({
            label: t(
              result === 'already-started' ? 'chat.queue.alreadyStarted' : 'chat.queue.notFound',
            ),
            variant: 'danger',
          });
        if (latest.current.sessionId === sessionId) setPreview(undefined);
      } catch {
        toast.show({
          label: t('chat.input.sendFailed'),
          variant: 'danger',
        });
      } finally {
        if (accepted && (!isExecuting || latest.current.isExecuting))
          locks.current.set(key, 'steered');
        else locks.current.delete(key);
        setPending((previous) => ({ ...previous, [input.turnId]: false }));
      }
    },
    [client, isExecuting, sessionId, t, toast],
  );

  const handleToggleExpanded = useCallback(() => {
    setExpanded((previous) => !previous);
  }, []);
  const handlePreview = useCallback((input: AgentQueuedInput) => {
    setPreview(input);
  }, []);
  const handleRemove = useCallback(
    (input: AgentQueuedInput) => {
      void withdraw(input, false);
    },
    [withdraw],
  );
  const handleSteer = useCallback(
    (input: AgentQueuedInput) => {
      void steer(input);
    },
    [steer],
  );
  const handleClosePreview = useCallback(() => {
    setPreview(undefined);
  }, []);
  const handleRemovePreview = useCallback(() => {
    if (preview) void withdraw(preview, false);
  }, [preview, withdraw]);

  return (
    <>
      {sessionId && inputs.length > 0 ? (
        <Surface testID="chat-input-queue">
          <Button
            variant="ghost"
            size="sm"
            onPress={handleToggleExpanded}
            accessibilityState={{ expanded }}
            icon={<DisclosureChevron expanded={expanded} className="size-4 text-foreground" />}
            testID="chat-input-queue-toggle"
          >
            {`${t('chat.queue.title')} (${inputs.length})`}
          </Button>
          <DisclosureContent animateOnMount={false}>
            {expanded ? (
              <View className="py-1 pl-4 pr-2">
                {/* Native scrolling cancels row taps; only detail text is selectable. */}
                <ScrollView
                  className="max-h-40"
                  keyboardShouldPersistTaps="handled"
                  nestedScrollEnabled
                >
                  {inputs.map((input, index) => (
                    <QueuedInputRow
                      key={input.turnId}
                      input={input}
                      isExecuting={isExecuting}
                      position={index + 1}
                      pending={!!pending[input.turnId]}
                      steering={pending[input.turnId] === 'steer'}
                      onPreview={handlePreview}
                      onRemove={handleRemove}
                      onSteer={handleSteer}
                    />
                  ))}
                </ScrollView>
              </View>
            ) : null}
          </DisclosureContent>
        </Surface>
      ) : null}
      <QueuedInputPreview
        input={preview}
        pending={Boolean(preview && pending[preview.turnId])}
        onClose={handleClosePreview}
        onRemove={handleRemovePreview}
        onTakeBack={takeBack}
      />
    </>
  );
});

const QueuedInputRow = memo(function QueuedInputRow({
  input,
  isExecuting,
  position,
  pending,
  steering,
  onPreview,
  onRemove,
  onSteer,
}: {
  input: AgentQueuedInput;
  isExecuting: boolean;
  position: number;
  pending: boolean;
  steering: boolean;
  onPreview: (input: AgentQueuedInput) => void;
  onRemove: (input: AgentQueuedInput) => void;
  onSteer: (input: AgentQueuedInput) => void;
}) {
  const { t } = useTranslation();
  const sendLabel = isExecuting ? t('chat.queue.steer') : t('chat.interaction.send');
  const text = input.userMessage.parts
    .flatMap((part) => (part.type === 'text' ? [part.text.slice(0, 240)] : []))
    .join('\n')
    .slice(0, 240)
    .trim();
  const attachments = input.userMessage.parts
    .flatMap((part) => (part.type === 'file' ? [part.filename ?? t('chat.queue.message')] : []))
    .join(' · ');
  const quote = input.userMessage.parts.flatMap((part) => {
    const line =
      part.type === 'text'
        ? messageQuoteLine(
            {
              ...part,
              quotes: part.quotes?.filter((quote) => !quote.reference),
            },
            t,
          )
        : undefined;
    return line ? [line] : [];
  })[0];
  // One quiet line under the request: what it carries besides its own words.
  const detail = [text ? attachments : '', quote].filter(Boolean).join(' · ');
  return (
    <View className="min-h-10 flex-row items-center gap-2">
      {/* Sending order: the first row is the next to run. */}
      <Text className="min-w-3 self-start py-2.5 text-sm tabular-nums text-muted-foreground">
        {position}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('chat.queue.openPreview', { position })}
        className="min-w-0 flex-1 py-2.5"
        onPress={() => onPreview(input)}
        testID={`queue-preview-${input.turnId}`}
      >
        <Text className="text-sm text-foreground" numberOfLines={1}>
          {text || attachments || t('chat.queue.message')}
        </Text>
        {detail ? (
          <Text className="text-xs text-muted-foreground" numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
      </Pressable>
      <Button
        accessibilityLabel={sendLabel}
        disabled={pending}
        loading={steering}
        icon={<ArrowUpIcon className="text-muted-foreground" />}
        onPress={() => onSteer(input)}
        size="xs"
        variant="ghost"
        testID={`chat-input-queue-steer-${input.turnId}`}
      >
        {sendLabel}
      </Button>
      <Button
        accessibilityLabel={t('chat.queue.remove', { position })}
        disabled={pending}
        icon={<XIcon className="text-muted-foreground" />}
        loading={pending && !steering}
        onPress={() => onRemove(input)}
        shape="pill"
        size="xs"
        variant="ghost"
        testID={`chat-input-queue-remove-${input.turnId}`}
      />
    </View>
  );
});
