import { AnswerCarousel, ContentState, Typography } from '@cherrystudio/ui/components';
import { avatarMetrics } from '@cherrystudio/ui/layout';
import { memo, type ReactNode, useCallback, useMemo, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { ModelAvatar } from '@/frontend/components/Avatar';
import { MarkdownText } from '@/frontend/components/MarkdownText';
import type { MessageListItem } from '@/frontend/components/Message';
import { answerLabels, observeAnswerPreview } from '@/frontend/components/Message/interactive/text';
import { type ModelPickerModelItem, useModelPickerData } from '@/frontend/components/ModelPicker';

import { useAgentAnswers } from '../../../runtime';
import { useAssistantMessageActions } from '../context/AssistantMessageActionsProvider';
import { useChatSessionId } from '../context/ChatSessionContext';
import { useExpandAnswer } from '../context/ExpandAnswerContext';
import { answerPreview } from '../utils/answerPreview';

type AnswerModel = Readonly<{
  model: NonNullable<MessageListItem['model']>;
  provider?: ModelPickerModelItem['provider'];
}>;

type Answers = Readonly<{
  /** Each answer's display name, numbered where one model answered more than once. */
  names: readonly string[];
  pageLabel: (index: number) => string;
  models: readonly (AnswerModel | undefined)[];
  siblings: NonNullable<MessageListItem['branch']>['siblings'];
}>;

const EMPTY_SIBLINGS: Answers['siblings'] = [];
const snapshotModels = new WeakMap<AnswerModel['model'], AnswerModel>();

/**
 * One question's answers in order, named by model. A removed model still names an answer from
 * that answer's own snapshot, once it has been read.
 */
export function useAnswerGroup(
  message: MessageListItem,
  answers?: ReadonlyMap<string, MessageListItem>,
): Answers {
  const { t } = useTranslation();
  const { getModelItem } = useModelPickerData({ modelType: 'all' });
  const { id, model } = message;
  const siblings = message.branch?.siblings ?? EMPTY_SIBLINGS;
  const catalogModels = useMemo(
    () => siblings.map((sibling) => getModelItem(sibling.modelId)),
    [getModelItem, siblings],
  );
  return useMemo(() => {
    const models = siblings.map((sibling, index) => {
      const item = catalogModels[index];
      if (item) return item;
      const own = sibling.id === id ? model : answers?.get(sibling.id)?.model;
      if (!own) return undefined;
      let snapshot = snapshotModels.get(own);
      if (!snapshot) {
        snapshot = { model: own };
        snapshotModels.set(own, snapshot);
      }
      return snapshot;
    });
    const bare = models.map((item) => item?.model.name ?? t('chat.branch.unknownModel'));
    const names = bare.map((name, index) =>
      bare.filter((other) => other === name).length > 1
        ? t('chat.branch.repeatedModel', {
            index: bare.filter((other, before) => other === name && before <= index).length,
            model: name,
          })
        : name,
    );
    const pageLabel = (index: number) =>
      t('chat.branch.page', {
        index: index + 1,
        model: names[index] ?? '',
        total: siblings.length,
      });
    return { models, names, siblings, pageLabel };
  }, [answers, catalogModels, id, model, siblings, t]);
}

export const MessageAnswerCards = memo(function MessageAnswerCards({
  message,
  wrapAnswer,
}: {
  wrapAnswer?: (body: ReactNode, preview: boolean) => ReactNode;
  message: MessageListItem;
}) {
  const { t } = useTranslation();
  const { selectBranch } = useAssistantMessageActions();
  const expand = useExpandAnswer();
  const sessionId = useChatSessionId();
  const branchSiblings = message.branch?.siblings;
  const ids = useMemo(() => (branchSiblings ?? []).map((sibling) => sibling.id), [branchSiblings]);
  const { answers, isError, refetch } = useAgentAnswers(sessionId, ids);
  const group = useAnswerGroup(message, answers);
  const { siblings } = group;

  const select = useCallback(
    (targetId: string) =>
      selectBranch?.({ messageId: message.id, targetId }) ?? Promise.resolve(false),
    [message.id, selectBranch],
  );
  return (
    <AnswerCarousel
      accessibilityLabel={t('chat.branch.answers')}
      activeId={message.id}
      ids={ids}
      onExpand={expand}
      onSelect={selectBranch ? select : undefined}
      testID={`message-answers-${message.id}`}
      pageLabel={group.pageLabel}
      error={
        isError ? (
          <ContentState.Error
            description={t('chat.history.loadFailed')}
            layout="leading"
            primaryAction={{ children: t('common.retry'), onPress: () => void refetch() }}
          />
        ) : null
      }
      renderCard={(id, index) => {
        const card = (
          <AnswerCard
            answer={id === message.id ? message : answers.get(id)}
            model={group.models[index]}
            name={group.names[index]!}
            status={siblings[index]!.status}
            testID={`message-answer-${id}`}
          />
        );
        return wrapAnswer && id === message.id ? wrapAnswer(card, true) : card;
      }}
    />
  );
});

const noSubscription = () => () => {};
const noPreview = () => undefined;

const AnswerCard = memo(function AnswerCard({
  answer,
  model,
  name,
  status,
  testID,
}: {
  answer: MessageListItem | undefined;
  model: Answers['models'][number];
  name: string;
  status: MessageListItem['status'];
  testID: string;
}) {
  const { t, i18n } = useTranslation();
  const isRunning = status === 'pending';
  const parts = answer?.data.parts;
  const messageId = answer?.id;
  const sessionId = answer?.imageGeneration ? undefined : answer?.agentSessionId;
  const store = useMemo(() => {
    if (!sessionId || !messageId || !parts) return;
    const labels = answerLabels(t, i18n.resolvedLanguage ?? i18n.language);
    if (isRunning) labels.incomplete = t('chat.interactive.loading');
    return observeAnswerPreview(parts, messageId, { sessionId, labels });
  }, [i18n, isRunning, messageId, parts, sessionId, t]);
  const projected = useSyncExternalStore<typeof parts>(
    store?.subscribe ?? noSubscription,
    store?.getSnapshot ?? noPreview,
  );
  const preview = useMemo(() => answerPreview(projected ?? parts), [parts, projected]);

  const pendingLabel = t('chat.branch.answering');
  return (
    <AnswerCarousel.Card
      name={name}
      accessibilityHint={t('chat.branch.read')}
      truncated={preview.isTruncated}
      avatar={
        model ? (
          <ModelAvatar
            model={model.model}
            provider={model.provider}
            size={avatarMetrics.attribution}
          />
        ) : null
      }
      status={status === 'error' || status === 'pending' ? status : undefined}
      pendingLabel={pendingLabel}
      lengthLabel={() =>
        t('chat.branch.length', {
          length: preview.length.toLocaleString(i18n.resolvedLanguage ?? i18n.language),
        })
      }
      testID={testID}
    >
      {!answer ? (
        <AnswerCarousel.Skeleton />
      ) : preview.text ? (
        <MarkdownText isStreaming={isRunning} markdown={preview.text} selectable={false} />
      ) : isRunning ? (
        <AnswerCarousel.Pending label={pendingLabel} />
      ) : (
        <Typography.Body tone="muted">
          {t(
            status === 'error'
              ? 'chat.branch.failed'
              : status === 'paused'
                ? 'chat.message.stopped'
                : 'chat.branch.noTextPreview',
          )}
        </Typography.Body>
      )}
    </AnswerCarousel.Card>
  );
});
