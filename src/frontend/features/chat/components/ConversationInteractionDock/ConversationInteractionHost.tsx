import { ContentState, useToast } from '@cherrystudio/ui/components';
import { type ComponentProps, type ReactNode, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import {
  type ConversationInteraction,
  type ConversationInteractionResponse,
  type ConversationSnapshot,
  type ResourceValue,
  useConversationResourceValue,
} from '@/frontend/appShell/conversation';
import { ComposerDock, useComposerKeyboardInterruption } from '@/frontend/components/Composer';
import { useQuery } from '@/frontend/data';
import type { InteractionForm, InteractionQuestion } from '@/shared/contracts/interaction';
import { getBuiltInToolTitleKey } from '@/shared/data/types/builtInToolTitles';

import type { FormSubmission } from '../RemoteInteractionSheet/useRemoteInteractionForm';
import type { ToolApprovalRespondInput } from '../ToolApprovalSheet';
import type {
  QuestionFormAnswer,
  QuestionFormQuestion,
  UserQuestionFormProps,
} from '../UserQuestionSheet/useUserQuestionForm';
import { isQuestionInteractionForm } from './dockPresentation';
import { CollapsedInteractionBar, DockCardSurface, DockHeader } from './InteractionDockPrimitives';
import { LocalApprovalDock } from './LocalApprovalDock';
import { LocalQuestionDock } from './LocalQuestionDock';
import { RemoteInteractionDock } from './RemoteInteractionDock';

type ConversationInteractionHostProps = {
  children: ReactNode;
  composerDockProps: Omit<ComponentProps<typeof ComposerDock>, 'children'>;
  isSheet?: boolean;
  sessionId?: string;
  snapshot: ConversationSnapshot;
};

type RemoteFormRequest = {
  form: InteractionForm;
  key: string;
  onRespond(response: FormSubmission): Promise<'applied' | 'pending' | 'rejected'>;
};

type LocalQuestionRequest = UserQuestionFormProps & { key: string };

type QuestionAdapter = {
  allowSkip: boolean;
  questions: readonly QuestionFormQuestion[];
  response(answers: QuestionFormAnswer[]): ConversationInteractionResponse;
};

function desktopQuestion(question: InteractionQuestion): QuestionFormQuestion {
  return {
    id: question.question,
    header: question.header,
    question: question.question,
    selection: question.multiple ? 'multiple' : 'single',
    options: question.options.map((option) => ({
      id: option.label,
      label: option.label,
      description: option.description,
    })),
  };
}

function adaptQuestionValue(value: ResourceValue): QuestionAdapter | undefined {
  if (value.kind === 'user-question') {
    return {
      allowSkip: true,
      questions: value.question.questions,
      response: (answers) => ({ kind: 'user-answer', answer: { answers } }),
    };
  }
  if (value.kind === 'question') {
    return {
      allowSkip: false,
      questions: value.questions.map(desktopQuestion),
      response: (answers) => ({
        kind: 'answer',
        answers: Object.fromEntries(
          answers.map((answer) => [
            answer.questionId,
            [...answer.selectedOptionIds, ...(answer.text ? [answer.text] : [])].join(', '),
          ]),
        ),
      }),
    };
  }
  return undefined;
}

function interactionKeyOf(interaction: ConversationInteraction | undefined): string | undefined {
  if (!interaction) return undefined;
  return `${interaction.execution ?? ''}:${interaction.id}:${
    interaction.input.kind === 'deferred' ? interaction.input.key : ''
  }`;
}

/**
 * Replaces blocking full-screen modal sheets with a floating bottom dock card hosted inside ComposerDock.
 * Keeps active drafts across collapse/expand and temporary disconnections without blocking chat scroll.
 */
export function ConversationInteractionHost({
  children,
  composerDockProps,
  isSheet = false,
  sessionId,
  snapshot,
}: ConversationInteractionHostProps) {
  const retired = snapshot.freshness.state === 'retired';
  const hasPending = Boolean(
    sessionId && !retired && snapshot.interactions.some((item) => item.state === 'pending'),
  );
  const [activatedSessionId, setActivatedSessionId] = useState<string | undefined>(
    hasPending ? sessionId : undefined,
  );
  if (hasPending && activatedSessionId !== sessionId) setActivatedSessionId(sessionId);

  // Skip resource queries and interaction hooks on idle/draft screens with no pending requests.
  if (!sessionId || activatedSessionId !== sessionId) {
    return <ComposerDock {...composerDockProps}>{children}</ComposerDock>;
  }

  return (
    <ActiveConversationInteractionHost
      key={sessionId}
      composerDockProps={composerDockProps}
      isSheet={isSheet}
      snapshot={snapshot}
    >
      {children}
    </ActiveConversationInteractionHost>
  );
}

function ActiveConversationInteractionHost({
  children,
  composerDockProps,
  isSheet,
  snapshot,
}: Omit<ConversationInteractionHostProps, 'sessionId'>) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const retired = snapshot.freshness.state === 'retired';
  const isCurrentFresh = snapshot.freshness.state === 'current';

  const firstPending = retired
    ? undefined
    : snapshot.interactions.find((item) => item.state === 'pending');
  const leadingQuestion = retired
    ? undefined
    : snapshot.interactions.find((item) => item.state === 'pending' && item.kind === 'question');

  const approvalInteraction = firstPending?.kind === 'question' ? undefined : firstPending;
  const questionInteraction =
    leadingQuestion && (!leadingQuestion.hasForm || leadingQuestion === firstPending)
      ? leadingQuestion
      : undefined;

  const approvalInput = useConversationResourceValue(approvalInteraction?.input, retired);
  const questionInput = useConversationResourceValue(questionInteraction?.input, retired);

  const healthDataSharing = approvalInteraction?.healthDataSharing;
  const recipient = useQuery('/providers/:id', {
    enabled: Boolean(healthDataSharing?.providerId) && !retired,
    params: { id: healthDataSharing?.providerId ?? '' },
  });

  const isApprovalForm = Boolean(
    approvalInteraction &&
    (approvalInteraction.hasForm || approvalInput.data?.kind === 'interaction-form'),
  );
  const isQuestionForm = Boolean(
    questionInteraction &&
    questionInteraction === firstPending &&
    (questionInteraction.hasForm || questionInput.data?.kind === 'interaction-form'),
  );

  // Resolve the active desktop declarative form (approval priority, then question).
  const activeFormInteraction = isApprovalForm
    ? approvalInteraction
    : isQuestionForm
      ? questionInteraction
      : undefined;
  const activeFormInput = isApprovalForm
    ? approvalInput
    : isQuestionForm
      ? questionInput
      : undefined;
  const activeFormOpen = isCurrentFresh && Boolean(activeFormInteraction);

  const nextRemoteRequest: RemoteFormRequest | undefined =
    activeFormInteraction && activeFormInput?.data?.kind === 'interaction-form'
      ? {
          form: activeFormInput.data.form,
          key: JSON.stringify([
            activeFormInteraction.execution,
            activeFormInteraction.id,
            activeFormInteraction.input.kind === 'deferred'
              ? activeFormInteraction.input.key
              : null,
          ]),
          onRespond: async (response) => {
            if (!activeFormOpen || activeFormInteraction.respond?.availability.state !== 'enabled')
              return 'rejected';
            const result = await activeFormInteraction.respond.execute(response);
            return result.state === 'applied' || result.state === 'pending'
              ? result.state
              : 'rejected';
          },
        }
      : undefined;

  const [lastRemoteRequest, setLastRemoteRequest] = useState<RemoteFormRequest | undefined>(
    nextRemoteRequest,
  );
  if (
    nextRemoteRequest &&
    (nextRemoteRequest.key !== lastRemoteRequest?.key ||
      nextRemoteRequest.form !== lastRemoteRequest.form)
  ) {
    setLastRemoteRequest(nextRemoteRequest);
  }
  const shownRemoteRequest = retired ? undefined : (nextRemoteRequest ?? lastRemoteRequest);

  // Resolve active local / legacy question while preserving drafts behind priority approvals or offline recovery.
  const localQuestionOpen =
    isCurrentFresh &&
    Boolean(questionInteraction) &&
    firstPending === questionInteraction &&
    !isQuestionForm;
  const canRespondLocalQuestion =
    localQuestionOpen && questionInteraction?.respond?.availability.state === 'enabled';
  const localQuestionAdapter =
    !isQuestionForm && questionInteraction && questionInput.data
      ? adaptQuestionValue(questionInput.data)
      : undefined;

  const nextQuestionRequest: LocalQuestionRequest | undefined =
    questionInteraction && localQuestionAdapter
      ? {
          allowSkip: localQuestionAdapter.allowSkip,
          disabled: !canRespondLocalQuestion,
          key: interactionKeyOf(questionInteraction) ?? questionInteraction.id,
          onRespond: async (answers) => {
            if (!canRespondLocalQuestion) throw new Error('Question is no longer available');
            const result = await questionInteraction.respond!.execute(
              localQuestionAdapter.response(answers),
            );
            if (result.state === 'rejected' || result.state === 'interrupted') {
              throw new Error('Question response failed');
            }
            return result.state === 'applied' ? 'applied' : 'pending';
          },
          questions: localQuestionAdapter.questions,
        }
      : undefined;

  const [lastQuestionRequest, setLastQuestionRequest] = useState<LocalQuestionRequest | undefined>(
    nextQuestionRequest,
  );
  if (nextQuestionRequest && nextQuestionRequest.key !== lastQuestionRequest?.key) {
    setLastQuestionRequest(nextQuestionRequest);
  }
  const shownQuestionRequest = retired ? undefined : (nextQuestionRequest ?? lastQuestionRequest);

  const [remoteDismissedKey, setRemoteDismissedKey] = useState<string | undefined>();
  const shownRemoteKey = shownRemoteRequest?.key;
  const isRemoteDismissed = Boolean(shownRemoteKey && remoteDismissedKey === shownRemoteKey);
  const handleRemoteDismissedChange = useCallback(
    (next: boolean) => {
      setRemoteDismissedKey((current) =>
        next ? shownRemoteKey : current === shownRemoteKey ? undefined : current,
      );
    },
    [shownRemoteKey],
  );

  // Clear retained mounts once all pending interactions settle or retire.
  if (retired || !firstPending) {
    if (lastRemoteRequest !== undefined) setLastRemoteRequest(undefined);
    if (lastQuestionRequest !== undefined) setLastQuestionRequest(undefined);
    if (remoteDismissedKey !== undefined) setRemoteDismissedKey(undefined);
  }

  const activeHeadKey = firstPending
    ? (interactionKeyOf(firstPending) ?? firstPending.id)
    : undefined;
  const [collapseState, setCollapseState] = useState<{ collapsed: boolean; key?: string }>({
    collapsed: false,
    key: activeHeadKey,
  });
  const collapsed = collapseState.key === activeHeadKey ? collapseState.collapsed : false;
  const setCollapsed = (next: boolean) => setCollapseState({ collapsed: next, key: activeHeadKey });

  const showLocalApproval = Boolean(approvalInteraction && !isApprovalForm && isCurrentFresh);
  const canRespondApproval =
    showLocalApproval &&
    approvalInteraction?.respond?.availability.state === 'enabled' &&
    approvalInput.isSuccess;
  const canApproveLocal = !healthDataSharing || Boolean(recipient.data);

  const handleLocalApprovalRespond = async ({ approvalId, approved }: ToolApprovalRespondInput) => {
    if (!canRespondApproval || approvalInteraction?.id !== approvalId) return;
    const result = await approvalInteraction.respond!.execute({
      kind: approved ? 'approve' : 'deny',
    });
    if (result.state === 'rejected' || result.state === 'interrupted') {
      toast.show({ label: t('chat.tool.approval.failed'), variant: 'danger' });
    }
  };

  const showRemoteFallback = Boolean(
    isCurrentFresh &&
    activeFormInteraction &&
    activeFormInput &&
    !shownRemoteRequest &&
    (activeFormInput.isPending || activeFormInput.isError),
  );
  const showQuestionFallback = Boolean(
    isCurrentFresh &&
    questionInteraction &&
    firstPending === questionInteraction &&
    !isQuestionForm &&
    !localQuestionAdapter &&
    (questionInput.isPending || questionInput.isError),
  );

  const hasVisibleInteraction = Boolean(
    (shownRemoteRequest &&
      activeFormOpen &&
      shownRemoteRequest === nextRemoteRequest &&
      !isRemoteDismissed) ||
    showLocalApproval ||
    (shownQuestionRequest && localQuestionOpen && shownQuestionRequest === nextQuestionRequest) ||
    showRemoteFallback ||
    showQuestionFallback,
  );
  const showExpandedDock = hasVisibleInteraction && !collapsed;

  useComposerKeyboardInterruption(showExpandedDock);

  const fallbackInteraction = showRemoteFallback ? activeFormInteraction : questionInteraction;
  const fallbackInput = showRemoteFallback ? activeFormInput : questionInput;
  const showFallbackLoadingOrError =
    (showRemoteFallback || showQuestionFallback) &&
    fallbackInteraction &&
    fallbackInput &&
    (fallbackInput.isPending || fallbackInput.isError);

  const remoteForm =
    shownRemoteRequest &&
    activeFormOpen &&
    shownRemoteRequest === nextRemoteRequest &&
    !isRemoteDismissed
      ? shownRemoteRequest.form
      : undefined;
  const remoteSelectField =
    remoteForm &&
    isQuestionInteractionForm(remoteForm) &&
    remoteForm.fields?.length === 1 &&
    remoteForm.fields[0].kind === 'select'
      ? remoteForm.fields[0]
      : undefined;
  const localApprovalTitleKey = approvalInteraction
    ? getBuiltInToolTitleKey(approvalInteraction.toolName ?? '')
    : undefined;
  const localApprovalTitle = approvalInteraction
    ? localApprovalTitleKey
      ? t(localApprovalTitleKey)
      : approvalInteraction.title
    : undefined;
  const localQuestionTitle =
    shownQuestionRequest && localQuestionOpen && shownQuestionRequest === nextQuestionRequest
      ? shownQuestionRequest.questions[0]?.question
      : undefined;
  const collapsedTitle = remoteForm
    ? (remoteSelectField?.label ?? remoteForm.title)
    : showLocalApproval
      ? localApprovalTitle
      : localQuestionTitle
        ? localQuestionTitle
        : showFallbackLoadingOrError
          ? fallbackInteraction.title
          : undefined;

  const healthConsentText =
    showLocalApproval && healthDataSharing && recipient.data
      ? t('health.sharingConsent', { provider: recipient.data.name })
      : undefined;

  const healthStatusChildren =
    showLocalApproval && healthDataSharing && !recipient.data ? (
      recipient.isPending && healthDataSharing.providerId ? (
        <ContentState.Loading title={t('remoteAgent.loading')} />
      ) : (
        <ContentState.Error
          primaryAction={
            healthDataSharing.providerId
              ? { children: t('common.retry'), onPress: () => void recipient.refetch() }
              : undefined
          }
          title={t('health.recipientUnavailable')}
        />
      )
    ) : undefined;

  const activeDockNode = (
    <>
      {shownRemoteRequest ? (
        <RemoteInteractionDock
          key={shownRemoteRequest.key}
          avoidKeyboard={!isSheet}
          collapsed={collapsed}
          disabled={
            !activeFormOpen ||
            shownRemoteRequest !== nextRemoteRequest ||
            activeFormInteraction?.respond?.availability.state !== 'enabled'
          }
          form={shownRemoteRequest.form}
          onCollapse={() => setCollapsed(true)}
          onClosed={() => {
            if (!nextRemoteRequest) {
              setLastRemoteRequest((current) =>
                current?.key === shownRemoteRequest.key ? undefined : current,
              );
            }
          }}
          onDismissedChange={handleRemoteDismissedChange}
          onExpand={() => setCollapsed(false)}
          onHeightChange={composerDockProps.onHeightChange}
          onRespond={shownRemoteRequest.onRespond}
          open={activeFormOpen && shownRemoteRequest === nextRemoteRequest}
        />
      ) : null}
      {showLocalApproval && approvalInteraction ? (
        <LocalApprovalDock
          approval={{
            approvalId: approvalInteraction.id,
            displayName: approvalInteraction.title,
            input: approvalInput.data?.kind === 'json' ? approvalInput.data.value : undefined,
            toolName: approvalInteraction.toolName,
          }}
          avoidKeyboard={!isSheet}
          canApprove={canApproveLocal}
          canRespond={canRespondApproval}
          collapsed={collapsed}
          consentText={healthConsentText}
          isError={approvalInput.isError}
          isLoading={approvalInput.isPending}
          isOpen={showLocalApproval}
          onCollapse={() => setCollapsed(true)}
          onExpand={() => setCollapsed(false)}
          onHeightChange={composerDockProps.onHeightChange}
          onRespond={handleLocalApprovalRespond}
          onRetry={approvalInput.refetch}
          pendingCount={
            snapshot.interactions.filter(
              (item) => item.state === 'pending' && item.kind === 'decision',
            ).length
          }
        >
          {healthStatusChildren}
        </LocalApprovalDock>
      ) : null}
      {shownQuestionRequest ? (
        <LocalQuestionDock
          key={shownQuestionRequest.key}
          allowSkip={shownQuestionRequest.allowSkip}
          avoidKeyboard={!isSheet}
          collapsed={collapsed}
          disabled={!canRespondLocalQuestion || shownQuestionRequest !== nextQuestionRequest}
          onCollapse={() => setCollapsed(true)}
          onExpand={() => setCollapsed(false)}
          onHeightChange={composerDockProps.onHeightChange}
          onRespond={shownQuestionRequest.onRespond}
          open={
            !isQuestionForm && localQuestionOpen && shownQuestionRequest === nextQuestionRequest
          }
          questions={shownQuestionRequest.questions}
        />
      ) : null}
      {showFallbackLoadingOrError && !collapsed ? (
        <DockCardSurface
          avoidKeyboard={!isSheet}
          header={<DockHeader collapsible={false} title={fallbackInteraction.title} />}
          onHeightChange={composerDockProps.onHeightChange}
          testID="interaction-dock-loading"
        >
          <View className="px-5 pb-2">
            {fallbackInput.isPending ? (
              <ContentState.Loading title={t('remoteAgent.loading')} />
            ) : (
              <ContentState.Error
                primaryAction={
                  fallbackInput.isError
                    ? { children: t('common.retry'), onPress: fallbackInput.refetch }
                    : undefined
                }
                title={t('remoteAgent.interactionUnavailable')}
              />
            )}
          </View>
        </DockCardSurface>
      ) : null}
    </>
  );

  const showCollapsedBanner = hasVisibleInteraction && collapsed && Boolean(collapsedTitle);

  return (
    <>
      <ComposerDock
        {...composerDockProps}
        backgroundClassName={showExpandedDock ? undefined : composerDockProps.backgroundClassName}
        onHeightChange={showExpandedDock ? undefined : composerDockProps.onHeightChange}
      >
        {showExpandedDock ? null : (
          <View className={showCollapsedBanner ? 'gap-2' : undefined} pointerEvents="box-none">
            {showCollapsedBanner && collapsedTitle ? (
              <CollapsedInteractionBar
                onExpand={() => setCollapsed(false)}
                title={collapsedTitle}
              />
            ) : null}
            {children}
          </View>
        )}
      </ComposerDock>
      <View className="absolute right-0 bottom-0 left-0 z-20" pointerEvents="box-none">
        {activeDockNode}
      </View>
    </>
  );
}
