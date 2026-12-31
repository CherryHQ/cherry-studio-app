import {
  InteractionCard,
  ContentState,
  useComposerExpansion,
  useToast,
} from '@cherrystudio/ui/components';
import { ConversationFrame } from '@cherrystudio/ui/layout';
import {
  Activity,
  type ComponentProps,
  memo,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import {
  type ConversationInteraction,
  type ConversationInteractionResponse,
  type ConversationSnapshot,
  type ResourceValue,
  useConversationResourceValue,
} from '@/frontend/appShell/conversation';
import { useHideFloatingDock } from '@/frontend/appShell/navigationShell/state';
import { ComposerDock, useComposerKeyboardInterruption } from '@/frontend/components/Composer';
import { useQuery } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';
import type { InteractionForm, InteractionQuestion } from '@/shared/contracts/interaction';
import { mcpServerPaths } from '@/shared/data/api/mcpServerPaths';

import type { FormSubmission } from '../../RemoteInteractionSheet/useRemoteInteractionForm';
import type { PendingToolApproval, ToolApprovalRespondInput } from '../../ToolApprovalContent';
import type {
  QuestionFormAnswer,
  QuestionFormQuestion,
  UserQuestionFormProps,
} from '../../UserQuestionSheet/useUserQuestionForm';
import { formatCollapsedToolApprovalTitle, isQuestionInteractionForm } from '../dockPresentation';
import { CollapsedInteractionBar, DockHeader } from '../InteractionDockContent';
import { LocalApprovalDock } from '../LocalApprovalDock';
import { LocalQuestionDock } from '../LocalQuestionDock';
import { RemoteInteractionDock } from '../RemoteInteractionDock';
import { ServiceSetupDock } from '../ServiceSetupDock';

type ConversationInteractionSnapshot = Pick<ConversationSnapshot, 'freshness' | 'interactions'> & {
  failedInteractionResponses?: Readonly<Record<string, string>>;
};

type ConversationInteractionHostProps = {
  children: ReactNode;
  composerDockProps: Omit<ComponentProps<typeof ComposerDock>, 'children'>;
  extraPendingCount?: number;
  floatingAccessory?: ReactNode;
  onComposerHiddenChange?: (hidden: boolean) => void;
  isSheet?: boolean;
  sessionId?: string;
  snapshot: ConversationInteractionSnapshot;
  sourceLabel?: string;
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

type DockOverlayState = {
  collapsedTitle?: string;
  expanded: boolean;
  onExpand?: () => void;
};

const INACTIVE_OVERLAY: DockOverlayState = { expanded: false };
/**
 * Replaces blocking full-screen modal sheets with a floating bottom dock card layered over
 * ComposerDock. Keeps ComposerDock mounted and syncs expanded dock height to transcript clearance.
 */
export const ConversationInteractionHost = memo(function ConversationInteractionHost({
  children,
  composerDockProps,
  extraPendingCount = 0,
  floatingAccessory,
  isSheet = false,
  onComposerHiddenChange,
  sessionId,
  snapshot,
  sourceLabel,
}: ConversationInteractionHostProps) {
  const retired = snapshot.freshness.state === 'retired';
  const hasPending = Boolean(
    sessionId && !retired && snapshot.interactions.some((item) => item.state === 'pending'),
  );
  const [activatedSessionId, setActivatedSessionId] = useState<string | undefined>(
    hasPending ? sessionId : undefined,
  );
  if (hasPending && activatedSessionId !== sessionId) setActivatedSessionId(sessionId);

  const [consumedFailures, setConsumedFailures] = useState<{
    sessionId?: string;
    responses: ConversationInteractionSnapshot['failedInteractionResponses'];
  }>();
  const { failedInteractionResponses } = snapshot;
  const hasUnconsumedFailures =
    failedInteractionResponses &&
    (consumedFailures?.sessionId !== sessionId ||
      consumedFailures?.responses !== failedInteractionResponses);
  const isActive = Boolean(
    sessionId &&
    !retired &&
    (hasPending || (activatedSessionId === sessionId && hasUnconsumedFailures)),
  );
  const handleFailuresConsumed = useCallback(
    (responses: ConversationInteractionSnapshot['failedInteractionResponses']) => {
      setConsumedFailures({ sessionId, responses });
    },
    [sessionId],
  );
  const [overlay, setOverlay] = useState<DockOverlayState>(INACTIVE_OVERLAY);
  const activeOverlay = isActive ? overlay : INACTIVE_OVERLAY;
  const showExpandedDock = activeOverlay.expanded;
  const showCollapsedBanner = !showExpandedDock && Boolean(activeOverlay.collapsedTitle);

  useHideFloatingDock(!isSheet && showExpandedDock);
  useLayoutEffect(() => {
    onComposerHiddenChange?.(showExpandedDock);
  }, [onComposerHiddenChange, showExpandedDock]);

  const expansion = useComposerExpansion();
  const isComposerPresented = expansion?.state.isPresented ?? false;
  const isComposerExpanded = expansion?.state.isExpanded ?? false;
  const compactDockHeight = expansion?.meta.compactDockHeight;
  const collapseComposer = expansion?.actions.collapse;
  const isComposerPresentedRef = useRef(isComposerPresented);
  const wasShowingExpandedDockRef = useRef(showExpandedDock);
  const composerHeightRef = useRef(0);
  const expandedDockHeightRef = useRef(0);
  const { onHeightChange: onComposerHeightChange } = composerDockProps;

  useLayoutEffect(() => {
    isComposerPresentedRef.current = isComposerPresented;
  }, [isComposerPresented]);

  const handleComposerHeightChange = useCallback(
    (height: number) => {
      if (isComposerPresentedRef.current) return;
      composerHeightRef.current = Math.ceil(height);
      if (showExpandedDock) {
        if (expandedDockHeightRef.current > 0) {
          compactDockHeight?.set(expandedDockHeightRef.current);
        }
        return;
      }
      onComposerHeightChange?.(height);
    },
    [compactDockHeight, onComposerHeightChange, showExpandedDock],
  );

  const handleExpandedDockHeightChange = useCallback(
    (height: number) => {
      expandedDockHeightRef.current = Math.ceil(height);
      if (!showExpandedDock) return;
      compactDockHeight?.set(expandedDockHeightRef.current);
      onComposerHeightChange?.(height);
    },
    [compactDockHeight, onComposerHeightChange, showExpandedDock],
  );

  useLayoutEffect(() => {
    if (showExpandedDock) {
      wasShowingExpandedDockRef.current = true;
      if (isComposerExpanded) collapseComposer?.();
      if (expandedDockHeightRef.current > 0) {
        compactDockHeight?.set(expandedDockHeightRef.current);
        onComposerHeightChange?.(expandedDockHeightRef.current);
      }
      return;
    }
    const wasShowingExpandedDock = wasShowingExpandedDockRef.current;
    wasShowingExpandedDockRef.current = false;
    expandedDockHeightRef.current = 0;
    if (wasShowingExpandedDock && !isComposerPresented && composerHeightRef.current > 0) {
      compactDockHeight?.set(composerHeightRef.current);
      onComposerHeightChange?.(composerHeightRef.current);
    }
  }, [
    collapseComposer,
    compactDockHeight,
    isComposerExpanded,
    isComposerPresented,
    onComposerHeightChange,
    showExpandedDock,
  ]);

  const handleOverlayChange = useCallback((next: DockOverlayState) => {
    setOverlay((current) =>
      current.expanded === next.expanded &&
      current.collapsedTitle === next.collapsedTitle &&
      current.onExpand === next.onExpand
        ? current
        : next,
    );
  }, []);

  return (
    <ConversationFrame.Controls composerHidden={showExpandedDock}>
      <InteractionCard.ComposerSlot hidden={showExpandedDock}>
        <ComposerDock
          {...composerDockProps}
          floatingAccessory={floatingAccessory}
          surface={showExpandedDock ? undefined : composerDockProps.surface}
          onHeightChange={handleComposerHeightChange}
        >
          <InteractionCard.ComposerStack
            banner={
              showCollapsedBanner && activeOverlay.collapsedTitle && activeOverlay.onExpand ? (
                <CollapsedInteractionBar
                  onExpand={activeOverlay.onExpand}
                  title={activeOverlay.collapsedTitle}
                />
              ) : null
            }
          >
            {children}
          </InteractionCard.ComposerStack>
        </ComposerDock>
      </InteractionCard.ComposerSlot>
      {isActive ? (
        <ActiveConversationInteractionOverlay
          key={sessionId}
          extraPendingCount={extraPendingCount}
          isSheet={isSheet}
          onFailuresConsumed={handleFailuresConsumed}
          onHeightChange={handleExpandedDockHeightChange}
          onOverlayChange={handleOverlayChange}
          snapshot={snapshot}
          sourceLabel={sourceLabel}
        />
      ) : null}
    </ConversationFrame.Controls>
  );
});

function ActiveConversationInteractionOverlay({
  extraPendingCount,
  isSheet,
  onFailuresConsumed,
  onHeightChange,
  onOverlayChange,
  snapshot,
  sourceLabel,
}: {
  extraPendingCount: number;
  isSheet: boolean;
  onFailuresConsumed: (
    responses: ConversationInteractionSnapshot['failedInteractionResponses'],
  ) => void;
  onHeightChange: (height: number) => void;
  onOverlayChange: (state: DockOverlayState) => void;
  snapshot: ConversationInteractionSnapshot;
  sourceLabel?: string;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const retired = snapshot.freshness.state === 'retired';
  const isCurrentFresh = snapshot.freshness.state === 'current';
  const isFreshEnoughToDisplay = isCurrentFresh || snapshot.freshness.state === 'cached';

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
  const localMcp = approvalInteraction?.localMcp;
  const serverId = localMcp?.serverId;
  const server = useQuery(mcpServerPaths.byId, {
    enabled: !!serverId && !retired,
    params: { id: serverId ?? '' },
  });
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
  const activeFormOpen = isFreshEnoughToDisplay && Boolean(activeFormInteraction);
  const canRespondActiveForm =
    isCurrentFresh && activeFormInteraction?.respond?.availability.state === 'enabled';

  const [pendingSubmission, setPendingSubmission] = useState<{
    dismissed: boolean;
    failureToastKey: 'chat.question.failed' | 'chat.tool.approval.failed';
    interactionId: string;
    key: string;
    operationId?: string;
  }>();
  const [failedSubmission, setFailedSubmission] = useState<{
    operationId: string;
    toastKey: 'chat.question.failed' | 'chat.tool.approval.failed';
  }>();

  const activeFormKey = interactionKeyOf(activeFormInteraction) ?? activeFormInteraction?.id;
  const nextRemoteRequest: RemoteFormRequest | undefined =
    activeFormInteraction && activeFormKey && activeFormInput?.data?.kind === 'interaction-form'
      ? {
          form: activeFormInput.data.form,
          key: activeFormKey,
          onRespond: async (response) => {
            if (!canRespondActiveForm || !activeFormInteraction.respond) return 'rejected';
            const result = await activeFormInteraction.respond.execute(response);
            if (result.state === 'pending') {
              setPendingSubmission((current) => ({
                dismissed: current?.key === activeFormKey ? current.dismissed : false,
                failureToastKey: 'chat.question.failed',
                interactionId: activeFormInteraction.id,
                key: activeFormKey,
                operationId: result.operationId,
              }));
              return 'pending';
            }
            if (result.state === 'applied') return 'applied';
            setPendingSubmission((current) =>
              current?.key === activeFormKey ? undefined : current,
            );
            return 'rejected';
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
    isFreshEnoughToDisplay &&
    Boolean(questionInteraction) &&
    firstPending === questionInteraction &&
    !isQuestionForm;
  const canRespondLocalQuestion =
    localQuestionOpen &&
    isCurrentFresh &&
    questionInteraction?.respond?.availability.state === 'enabled';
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
            if (result.state === 'pending') {
              const key = interactionKeyOf(questionInteraction) ?? questionInteraction.id;
              setPendingSubmission({
                dismissed: false,
                failureToastKey: 'chat.question.failed',
                interactionId: questionInteraction.id,
                key,
                operationId: result.operationId,
              });
              return 'pending';
            }
            return 'applied';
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

  const shownRemoteKey = shownRemoteRequest?.key;
  const shownRemoteInteractionId = activeFormInteraction?.id;
  const isRemoteDismissed = Boolean(
    shownRemoteKey && pendingSubmission?.dismissed && pendingSubmission.key === shownRemoteKey,
  );
  const handleRemoteDismissedChange = (next: boolean) => {
    setPendingSubmission((current) =>
      next && shownRemoteKey && shownRemoteInteractionId
        ? {
            dismissed: true,
            failureToastKey: 'chat.question.failed',
            interactionId: shownRemoteInteractionId,
            key: shownRemoteKey,
            operationId: current?.key === shownRemoteKey ? current.operationId : undefined,
          }
        : current?.key === shownRemoteKey
          ? undefined
          : current,
    );
  };

  const pendingKeys = new Set(
    retired
      ? []
      : snapshot.interactions
          .filter((item) => item.state === 'pending')
          .map((item) => interactionKeyOf(item) ?? item.id),
  );
  if (lastRemoteRequest && !pendingKeys.has(lastRemoteRequest.key)) {
    setLastRemoteRequest(undefined);
  }
  if (lastQuestionRequest && !pendingKeys.has(lastQuestionRequest.key)) {
    setLastQuestionRequest(undefined);
  }
  if (pendingSubmission && !pendingKeys.has(pendingSubmission.key)) {
    setPendingSubmission(undefined);
  }

  const { failedInteractionResponses } = snapshot;
  const failedOperationId =
    pendingSubmission?.operationId && failedInteractionResponses
      ? failedInteractionResponses[pendingSubmission.interactionId]
      : undefined;
  if (pendingSubmission?.operationId && failedOperationId === pendingSubmission.operationId) {
    const failed = {
      operationId: pendingSubmission.operationId,
      toastKey: pendingSubmission.failureToastKey,
    };
    setPendingSubmission(undefined);
    setFailedSubmission(failed);
  }

  const notifiedFailureRef = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (failedSubmission && notifiedFailureRef.current !== failedSubmission.operationId) {
      notifiedFailureRef.current = failedSubmission.operationId;
      toast.show({ label: t(failedSubmission.toastKey), variant: 'danger' });
    }
  }, [failedSubmission, t, toast]);

  useLayoutEffect(() => {
    if (failedInteractionResponses) onFailuresConsumed(failedInteractionResponses);
  }, [failedInteractionResponses, onFailuresConsumed]);

  const activeHeadKey = firstPending
    ? (interactionKeyOf(firstPending) ?? firstPending.id)
    : undefined;
  const defaultCollapsed = !isCurrentFresh;
  const [collapseState, setCollapseState] = useState<{ collapsed: boolean; key?: string }>({
    collapsed: defaultCollapsed,
    key: activeHeadKey,
  });
  const collapsed =
    collapseState.key === activeHeadKey ? collapseState.collapsed : defaultCollapsed;
  const setCollapsed = (next: boolean) => setCollapseState({ collapsed: next, key: activeHeadKey });

  const showLocalApproval = Boolean(
    approvalInteraction && !isApprovalForm && isFreshEnoughToDisplay,
  );
  const canRespondApproval =
    showLocalApproval &&
    isCurrentFresh &&
    approvalInteraction?.respond?.availability.state === 'enabled' &&
    approvalInput.isSuccess;
  const canApproveLocal = !healthDataSharing || Boolean(recipient.data);

  const handleLocalApprovalRespond = async ({
    approvalId,
    approved,
    rememberForSession,
  }: ToolApprovalRespondInput) => {
    if (!canRespondApproval || approvalInteraction?.id !== approvalId) return;
    const result = await approvalInteraction.respond!.execute(
      approved
        ? { kind: 'approve', ...(rememberForSession ? { rememberForSession } : {}) }
        : { kind: 'deny' },
    );
    if (result.state === 'pending') {
      const key = interactionKeyOf(approvalInteraction) ?? approvalInteraction.id;
      setPendingSubmission({
        dismissed: false,
        failureToastKey: 'chat.tool.approval.failed',
        interactionId: approvalInteraction.id,
        key,
        operationId: result.operationId,
      });
    } else if (result.state === 'rejected' || result.state === 'interrupted') {
      toast.show({ label: t('chat.tool.approval.failed'), variant: 'danger' });
    }
  };

  const showRemoteFallback = Boolean(
    isFreshEnoughToDisplay &&
    activeFormInteraction &&
    activeFormInput &&
    !nextRemoteRequest &&
    (activeFormInput.isPending || activeFormInput.isError || activeFormInput.isSuccess),
  );
  const showQuestionFallback = Boolean(
    isFreshEnoughToDisplay &&
    questionInteraction &&
    firstPending === questionInteraction &&
    !isQuestionForm &&
    !localQuestionAdapter &&
    (questionInput.isPending || questionInput.isError || questionInput.isSuccess),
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
  const showFallbackLoadingOrError = Boolean(
    (showRemoteFallback || showQuestionFallback) && fallbackInteraction && fallbackInput,
  );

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
  const localApproval: PendingToolApproval | undefined = approvalInteraction
    ? {
        approvalId: approvalInteraction.id,
        displayName: approvalInteraction.title,
        mcp: localMcp
          ? {
              ...localMcp,
              serverName:
                server.data?.id === localMcp.serverId
                  ? server.data.name.trim() || localMcp.serverId
                  : localMcp.serverId,
            }
          : undefined,
        input: approvalInput.data?.kind === 'json' ? approvalInput.data.value : undefined,
        toolName: approvalInteraction.toolName,
        canRemember: approvalInteraction.canRemember,
      }
    : undefined;
  const localApprovalTitle = localApproval
    ? formatCollapsedToolApprovalTitle(localApproval, t)
    : undefined;
  const localQuestionTitle =
    shownQuestionRequest && localQuestionOpen && shownQuestionRequest === nextQuestionRequest
      ? shownQuestionRequest.questions[0]?.question
      : undefined;
  const rawCollapsedTitle = remoteForm
    ? remoteSelectField?.label.trim() || remoteForm.title.trim()
    : showLocalApproval
      ? localApprovalTitle?.trim()
      : localQuestionTitle?.trim() ||
        (showFallbackLoadingOrError ? fallbackInteraction?.title.trim() : undefined);
  const baseCollapsedTitle = hasVisibleInteraction
    ? rawCollapsedTitle || t('remoteAgent.awaitingApproval')
    : undefined;
  const collapsedTitle =
    baseCollapsedTitle && sourceLabel
      ? `${sourceLabel} · ${baseCollapsedTitle}`
      : baseCollapsedTitle;

  const consentText =
    showLocalApproval && healthDataSharing && recipient.data
      ? t('health.sharingConsent', { provider: recipient.data.name })
      : localApproval?.toolName === 'browser_open'
        ? t('browser.openConsent')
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
          disabled={!canRespondActiveForm || shownRemoteRequest !== nextRemoteRequest}
          dismissed={isRemoteDismissed}
          form={shownRemoteRequest.form}
          onCollapse={() => setCollapsed(true)}
          onDismissedChange={handleRemoteDismissedChange}
          onHeightChange={onHeightChange}
          onRespond={shownRemoteRequest.onRespond}
          open={activeFormOpen && shownRemoteRequest === nextRemoteRequest}
        />
      ) : null}
      {showLocalApproval && approvalInteraction?.localServiceSetup && localApproval ? (
        canRespondApproval ? (
          // Keep private drafts inside this approval's component tree, never in the chat draft.
          <Activity mode={collapsed ? 'hidden' : 'visible'}>
            <ServiceSetupDock
              key={JSON.stringify([localApproval.approvalId, localApproval.input])}
              approval={localApproval}
              avoidKeyboard={!isSheet}
              onCollapse={() => setCollapsed(true)}
              onHeightChange={onHeightChange}
              onRespond={handleLocalApprovalRespond}
            />
          </Activity>
        ) : null
      ) : showLocalApproval && approvalInteraction && localApproval ? (
        <LocalApprovalDock
          approval={localApproval}
          avoidKeyboard={!isSheet}
          canApprove={canApproveLocal}
          canRespond={canRespondApproval}
          collapsed={collapsed}
          consentText={consentText}
          isError={approvalInput.isError}
          isLoading={approvalInput.isPending}
          isOpen={showLocalApproval}
          onCollapse={() => setCollapsed(true)}
          onHeightChange={onHeightChange}
          onRespond={handleLocalApprovalRespond}
          onRetry={approvalInput.refetch}
          pendingCount={
            snapshot.interactions.filter(
              (item) => item.state === 'pending' && item.kind === 'decision',
            ).length + extraPendingCount
          }
          subtitle={sourceLabel}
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
          onHeightChange={onHeightChange}
          onRespond={shownQuestionRequest.onRespond}
          open={
            !isQuestionForm && localQuestionOpen && shownQuestionRequest === nextQuestionRequest
          }
          questions={shownQuestionRequest.questions}
          subtitle={sourceLabel}
        />
      ) : null}
      {showFallbackLoadingOrError && !collapsed && fallbackInteraction && fallbackInput ? (
        <InteractionCard
          avoidKeyboard={!isSheet}
          header={
            <DockHeader
              onCollapse={() => setCollapsed(true)}
              subtitle={sourceLabel}
              title={fallbackInteraction.title.trim() || t('remoteAgent.awaitingApproval')}
            />
          }
          onHeightChange={onHeightChange}
          testID="interaction-dock-loading"
        >
          <InteractionCard.Body layout="status">
            {fallbackInput.isPending ? (
              <ContentState.Loading title={t('remoteAgent.loading')} />
            ) : (
              <ContentState.Error
                primaryAction={{ children: t('common.retry'), onPress: fallbackInput.refetch }}
                title={t('remoteAgent.interactionUnavailable')}
              />
            )}
          </InteractionCard.Body>
        </InteractionCard>
      ) : null}
    </>
  );

  const showCollapsedBanner = hasVisibleInteraction && collapsed && Boolean(collapsedTitle);
  const activeHeadKeyRef = useRef(activeHeadKey);
  const handleExpand = useCallback(() => {
    setCollapseState({ collapsed: false, key: activeHeadKeyRef.current });
  }, [setCollapseState]);

  useLayoutEffect(() => {
    activeHeadKeyRef.current = activeHeadKey;
    onOverlayChange({
      collapsedTitle: showCollapsedBanner ? collapsedTitle : undefined,
      expanded: showExpandedDock,
      onExpand: handleExpand,
    });
  }, [
    activeHeadKey,
    collapsedTitle,
    handleExpand,
    onOverlayChange,
    showCollapsedBanner,
    showExpandedDock,
  ]);

  useLayoutEffect(() => () => onOverlayChange(INACTIVE_OVERLAY), [onOverlayChange]);

  return <InteractionCard.Overlay>{activeDockNode}</InteractionCard.Overlay>;
}
