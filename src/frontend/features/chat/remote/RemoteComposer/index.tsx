import FolderIcon from '@cherrystudio/app-icons/icons/folder';
import {
  Button,
  Composer,
  ComposerNotice,
  EffortPicker,
  Glyph,
  Typography,
  useToast,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline, avatarMetrics } from '@cherrystudio/ui/layout';
import {
  type ComponentProps,
  memo,
  useCallback,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';

import {
  type AgentSummary,
  type useConversationWorkspaces,
  type WorkspaceSummary,
} from '@/frontend/appShell/conversation';
import {
  type DraftId,
  getRemoteEffortLabel,
  type RemoteDraftHandoff,
  type RemoteConversationSnapshot,
  RemoteModelPicker,
  resolveRemoteModelAvatarProps,
  restoreRemoteInput,
  type useConversationDraft,
  useRemoteDraftAttachmentRecovery,
  type useRemoteDraftModel,
  useRemoteDraftPromotion,
} from '@/frontend/appShell/conversation/remote';
import { useFocusedBackPress } from '@/frontend/appShell/navigation';
import { AgentAvatar } from '@/frontend/components/Avatar';
import {
  ComposerAttachments,
  ComposerModelPillButton,
  ComposerSurface,
  useComposerActions,
  useComposerAttachments,
  useComposerEvents,
  useComposerHasSendableContent,
  useComposerIsSubmitting,
  useComposerPresentationActions,
} from '@/frontend/components/Composer';
import { ModelPickerIcon } from '@/frontend/components/ModelPicker';
import { useBackendModule } from '@/frontend/data';
import { useAutoLoadNextPage } from '@/frontend/data/hooks';
import { useI18n } from '@/frontend/i18n';
import type { RemoteEffortOption, RemoteEffortSelection } from '@/shared/contracts/remoteAgent';
import { deepEqual } from '@/shared/utils/deepEqual';

import {
  ChatInputAccessories,
  ChatInputSurface,
} from '../../components/ChatInput/ChatInputSurface';
import { toAgentInputParts } from '../../components/ChatInput/utils/agentInputParts';
import { ConversationActionError, conversationFailureKey } from '../../runtime/conversationFailure';
import { RemoteComposerMenu, RemoteWorkspaceSheet } from '../RemoteComposerMenu';
import { RemoteInputQueue } from '../RemoteInputQueue';
import { UndeliveredMessageRow } from '../UndeliveredMessageRow';
import { useRemoteComposerControls } from '../useRemoteComposerControls';

const EMPTY_EFFORT_OPTIONS: readonly RemoteEffortOption[] = [];

function EffortBackHandler({ enabled, onBack }: { enabled: boolean; onBack: () => void }) {
  useFocusedBackPress(onBack, enabled);
  return null;
}

export const RemoteComposer = memo(function RemoteComposer({
  agent,
  agentAvatarUri,
  selectedModel,
  setModel,
  draftEffortSelection,
  draftEffortValue,
  onSelectDraftEffort,
  controls,
  setSessionModel,
  setSessionEffort,
  setSessionConfigOption,
  setSessionWorkspace,
  followupsSummary,
  followupActions,
  activeExecutionId,
  sessionId,
  isSessionEmpty = false,
  hasSession,
  workspaceId: sessionWorkspaceId,
  workspaceKind,
  send,
  cancel,
  undelivered,
  upload,
  preparation,
  draftId,
  draftKey,
  draftState,
  draftError,
  workspaces,
  workspaceProgress,
  selectedWorkspace,
  supportsAttachments,
  onSelectWorkspace,
  onSessionCreated,
}: {
  agent?: AgentSummary;
  agentAvatarUri?: string;
  selectedModel: ReturnType<typeof useRemoteDraftModel>['model'];
  setModel: ReturnType<typeof useRemoteDraftModel>['setModel'];
  draftEffortSelection?: RemoteEffortSelection;
  draftEffortValue?: string;
  onSelectDraftEffort?: (value: string) => void;
  controls?: RemoteConversationSnapshot['controls'];
  setSessionModel?: RemoteConversationSnapshot['actions']['setModel'];
  setSessionEffort?: RemoteConversationSnapshot['actions']['setEffort'];
  setSessionConfigOption?: RemoteConversationSnapshot['actions']['setConfigOption'];
  setSessionWorkspace?: RemoteConversationSnapshot['actions']['setWorkspace'];
  followupsSummary?: RemoteConversationSnapshot['followups'];
  followupActions?: RemoteConversationSnapshot['actions']['followups'];
  activeExecutionId?: string;
  sessionId?: string;
  isSessionEmpty?: boolean;
  hasSession: boolean;
  workspaceId?: RemoteConversationSnapshot['workspaceId'];
  workspaceKind?: RemoteConversationSnapshot['workspaceKind'];
  send?: RemoteConversationSnapshot['actions']['send'];
  cancel?: RemoteConversationSnapshot['executions'][number]['cancel'];
  undelivered?: RemoteConversationSnapshot['undelivered'];
  upload?: RemoteConversationSnapshot['upload'];
  preparation?: RemoteConversationSnapshot['attachmentPreparation'];
  draftId?: DraftId;
  draftKey: string;
  draftState: ReturnType<typeof useConversationDraft>['state'];
  draftError: boolean;
  workspaces: ComponentProps<typeof RemoteWorkspaceSheet>['workspaces'];
  workspaceProgress: ReturnType<typeof useConversationWorkspaces>['data'];
  selectedWorkspace?: WorkspaceSummary;
  supportsAttachments: boolean;
  onSelectWorkspace: (workspace: WorkspaceSummary) => void;
  onSessionCreated?(created: RemoteDraftHandoff): boolean;
}) {
  const { t, format } = useI18n();
  const { toast } = useToast();
  const existing = draftId === undefined;
  const attachments = useComposerAttachments();
  const hasContent = useComposerHasSendableContent();
  const isComposerSubmitting = useComposerIsSubmitting();
  const files = useBackendModule('file');
  const { getState, setAttachments, setDraft, addAttachments } = useComposerActions();
  const { runInputReplacement } = useComposerPresentationActions();
  const [choosingModel, setChoosingModel] = useState(false);
  const [choosingWorkspace, setChoosingWorkspace] = useState(false);
  useRemoteDraftPromotion(draftState?.created, hasSession, onSessionCreated);

  const startAvailability = draftState?.start.availability;
  const starting = startAvailability?.state === 'disabled' && startAvailability.reason === 'busy';
  const needsDefaultModel =
    startAvailability?.state === 'disabled' && startAvailability.reason === 'model-unavailable';
  const action = existing ? send : draftState?.start;
  const boundTarget = preparation?.draft?.draftTarget;
  const stagedModel = boundTarget?.model;
  const boundWorkspace = boundTarget?.workspace;
  const visibleWorkspace =
    boundWorkspace?.kind === 'registered'
      ? workspaces.items.find((item) => item.id === boundWorkspace.id)
      : selectedWorkspace;
  const workspaceId =
    boundWorkspace?.kind === 'registered' ? boundWorkspace.id : sessionWorkspaceId;
  useAutoLoadNextPage({
    needsMore: workspaceKind !== 'system' && Boolean(workspaceId) && !visibleWorkspace,
    hasNextPage: workspaces.hasNextPage,
    isFetching: workspaces.isFetchingNextPage,
    hasError: workspaces.isError,
    progress: workspaceProgress,
    fetchNextPage: workspaces.fetchNextPage,
  });
  const modelLocked = !preparation?.reviseModel && (attachments.length > 0 || !!preparation?.draft);
  const {
    modelState,
    effortState,
    configOptions,
    canChangeConfigOptions,
    isUpdatingWorkspace,
    handleSelectSessionModel,
    handleEffortChange,
    handleSelectConfigOption,
    handleSelectWorkspace,
  } = useRemoteComposerControls({
    existing,
    draftKey,
    agent,
    selectedModel,
    boundTargetModel: stagedModel,
    hasBoundTarget: Boolean(boundTarget),
    draftState,
    draftEffortValue,
    onSelectDraftEffort,
    draftDisabled: starting || modelLocked,
    controls,
    setSessionModel,
    setSessionEffort,
    setSessionConfigOption,
    setSessionWorkspace,
    onSelectDraftWorkspace: onSelectWorkspace,
    onCloseModelPicker: () => setChoosingModel(false),
  });
  const canSelectModel = modelState.canSelect;
  const modelIdentity = modelState.identity;
  const modelName = modelState.name;
  if (choosingModel && (!canSelectModel || modelState.disabled)) {
    setChoosingModel(false);
  }
  const selectedDraftModelIdentity = selectedModel
    ? { providerId: selectedModel.providerId, modelId: selectedModel.modelId }
    : undefined;
  const activeDraftEffort =
    !existing &&
    draftEffortSelection &&
    (!boundTarget || deepEqual(boundTarget.model, selectedDraftModelIdentity))
      ? draftEffortSelection
      : undefined;

  const selectDraftModel: typeof setModel = (model) => {
    try {
      preparation?.reviseModel?.(model);
      setModel(model);
    } catch {
      toast.show({ label: t('remoteAgent.loadFailed'), variant: 'danger' });
    }
    setChoosingModel(false);
  };

  const canChangeWorkspace =
    (!existing && !starting && attachments.length === 0 && !boundTarget) ||
    (existing &&
      isSessionEmpty &&
      attachments.length === 0 &&
      setSessionWorkspace?.availability.state === 'enabled' &&
      !isUpdatingWorkspace);
  if (choosingWorkspace && !canChangeWorkspace) {
    setChoosingWorkspace(false);
  }
  const showWorkspaceRow = !existing || workspaceKind === 'system' || Boolean(sessionWorkspaceId);
  const hasMenuContent = supportsAttachments || showWorkspaceRow || Boolean(configOptions?.length);
  const workspaceValue =
    workspaceKind === 'system' ||
    boundWorkspace?.kind === 'system' ||
    visibleWorkspace?.kind === 'system'
      ? t('remoteAgent.systemWorkspace')
      : (visibleWorkspace?.name ??
        (workspaces.isLoading || workspaces.isFetchingNextPage
          ? t('remoteAgent.loading')
          : undefined));
  const isWorkspaceRequired =
    !existing &&
    !workspaces.isLoading &&
    !selectedWorkspace &&
    startAvailability?.state === 'disabled' &&
    startAvailability.reason === 'workspace-required';
  const stageAttachments = useCallback(
    (items: typeof attachments) => {
      try {
        const readyFiles = items.flatMap((file) =>
          file.status === 'ready'
            ? [{ fileEntryId: file.fileEntryId, name: file.name, mediaType: file.mediaType }]
            : [],
        );
        if (activeDraftEffort) preparation?.stage(readyFiles, { effort: activeDraftEffort });
        else preparation?.stage(readyFiles);
      } catch {
        toast.show({ label: t('remoteAgent.loadFailed'), variant: 'danger' });
      }
    },
    [activeDraftEffort, preparation, t, toast],
  );
  useRemoteDraftAttachmentRecovery(draftKey, preparation, (restored) => {
    toast.show({
      label: t('remoteAgent.missingAttachments', { names: restored.missing.join(', ') }),
      variant: 'danger',
    });
    stageAttachments(restored.attachments);
  });
  useComposerEvents({ onAttachmentsChange: stageAttachments });
  const stageDeferredAttachments = useEffectEvent(() => {
    if (
      attachments.some(
        (file) =>
          file.status === 'ready' &&
          !preparation?.draft?.items.some((item) => item.fileEntryId === file.fileEntryId),
      )
    ) {
      stageAttachments(attachments);
    }
  });
  const canStageDraftAttachments = !existing && !starting && Boolean(preparation);
  useLayoutEffect(() => {
    if (canStageDraftAttachments) stageDeferredAttachments();
  }, [canStageDraftAttachments, draftKey]);

  const uploadsReady =
    !attachments.length ||
    Boolean(
      preparation &&
      !preparation.draft?.busy &&
      attachments.every(
        (file) =>
          file.status === 'ready' &&
          preparation.draft?.items.some(
            (item) => item.fileEntryId === file.fileEntryId && item.state === 'ready',
          ),
      ),
    );
  const canStop = Boolean(cancel);
  const canEnqueueFollowup =
    existing &&
    canStop &&
    action?.availability.state !== 'enabled' &&
    followupActions?.enqueue.availability.state === 'enabled';
  const allowFollowUp =
    existing && (action?.availability.state === 'enabled' || canEnqueueFollowup);
  const handleStop = async () => {
    const result = await cancel?.execute(undefined);
    if (result?.state === 'rejected' || result?.state === 'interrupted')
      toast.show({ label: t('chat.input.stopFailed'), variant: 'danger' });
  };
  const hasComposerDraft = useCallback(() => {
    const current = getState();
    return current.draft.length > 0 || current.attachments.length > 0;
  }, [getState]);
  const handleTakeBackFollowup = useCallback(
    (text: string) => {
      setDraft(text);
      setAttachments([]);
      stageAttachments([]);
    },
    [setAttachments, setDraft, stageAttachments],
  );
  const effortOptions = useMemo(
    () =>
      (effortState?.options ?? EMPTY_EFFORT_OPTIONS).map((option) => ({
        label: getRemoteEffortLabel(option, t),
        value: option.value,
      })),
    [effortState?.options, t],
  );
  const isNativeDefaultPill =
    !modelName && !modelIdentity && agent?.modelDefaultKind === 'native-default';
  const modelPillLabel =
    modelName ?? (isNativeDefaultPill ? t('remoteAgent.detail.cliDefaultModel') : undefined);
  return (
    <>
      <Composer.ExpansionMeasure>
        <RemoteInputQueue
          actions={followupActions}
          activeExecutionId={activeExecutionId}
          getComposerSnapshot={getState}
          hasComposerDraft={hasComposerDraft}
          isComposerSubmitting={isComposerSubmitting}
          onTakeBack={handleTakeBackFollowup}
          sessionId={sessionId}
          summary={followupsSummary}
        />
        <UndeliveredMessageRow
          agentAvatarUri={agentAvatarUri}
          message={undelivered}
          onEdit={async (input) => {
            const restored = await restoreRemoteInput(input, (id) => files.getUri(id));
            addAttachments(restored.attachments);
            setDraft((current) => [restored.text, current].filter(Boolean).join('\n'));
            if (restored.missing.length)
              toast.show({
                label: t('remoteAgent.missingAttachments', { names: restored.missing.join(', ') }),
                variant: 'danger',
              });
          }}
        />
        {draftError ? (
          <ComposerNotice.Delivery state="error" label={t('remoteAgent.loadFailed')} />
        ) : null}
      </Composer.ExpansionMeasure>
      <EffortPicker
        BackHandler={EffortBackHandler}
        enabled={Boolean(effortState?.enabled && effortState.options.length > 1)}
        onChange={(value) => void handleEffortChange(value)}
        options={effortOptions}
        selectionScope={effortState?.selectionScope ?? draftKey}
        testID="remote-composer-effort"
        title={t('chat.reasoning.title')}
        value={effortState?.value ?? ''}
      >
        <ComposerSurface
          allowFollowUp={allowFollowUp}
          getSendErrorLabel={(error) =>
            error instanceof ConversationActionError
              ? t(conversationFailureKey(error.failure))
              : undefined
          }
          canSend={
            (action?.availability.state === 'enabled' || canEnqueueFollowup) &&
            !upload &&
            uploadsReady &&
            hasContent &&
            (!attachments.length || supportsAttachments)
          }
          streaming={canStop}
          dismissKeyboardOnSend
          onSend={async (input) => {
            if (action?.availability.state === 'enabled') {
              const result = await action.execute({
                parts: toAgentInputParts(input),
                ...(activeDraftEffort ? { remoteEffort: activeDraftEffort } : {}),
              });
              // A recorded rejection is held by the undelivered row; only unadmitted input returns here.
              if (result.state === 'rejected' && !result.operationId)
                throw new ConversationActionError(result.failure);
              // Pending work is recovered by the journal; never create a second send here.
              return;
            }
            if (canEnqueueFollowup && followupActions) {
              const result = await followupActions.enqueue.execute({
                parts: toAgentInputParts(input),
                mode: 'queue',
                ...(activeExecutionId ? { expectedExecutionId: activeExecutionId } : {}),
              });
              if (result.state === 'rejected') throw new ConversationActionError(result.failure);
              return;
            }
            throw new Error('UNAVAILABLE');
          }}
          onStop={handleStop}
          testID="chat-composer"
        >
          <ChatInputAccessories>
            <ComposerAttachments
              transfer={(file) => {
                if (!preparation) return undefined;
                const item = preparation.draft?.items.find(
                  (item) => item.fileEntryId === file.fileEntryId,
                );
                if (item?.state === 'ready') return undefined;
                const progress = item ? item.sent / Math.max(1, item.total) : undefined;
                return {
                  progress,
                  state: item?.state === 'failed' ? 'failed' : 'uploading',
                  label:
                    item?.state === 'failed'
                      ? t(
                          item.error === 'MODEL_UNAVAILABLE'
                            ? 'settings.model.unavailable'
                            : item.error === 'UPLOAD_SOURCE_CHANGED'
                              ? 'remoteAgent.uploadSourceChanged'
                              : item.error === 'CHECKSUM_MISMATCH'
                                ? 'remoteAgent.uploadChecksumMismatch'
                                : item.error === 'VERIFICATION_FAILED'
                                  ? 'remoteAgent.uploadVerificationFailed'
                                  : item.error === 'NATIVE_HASH_UNAVAILABLE'
                                    ? 'remoteAgent.uploadNativeUnavailable'
                                    : 'remoteAgent.loadFailed',
                        )
                      : item?.state === 'verifying'
                        ? t('remoteAgent.uploadVerifying')
                        : t('remoteAgent.uploadProgress', {
                            percent: format.percent(Math.floor((progress ?? 0) * 100) / 100),
                          }),
                };
              }}
            />
            {!needsDefaultModel &&
            preparation?.draft?.items.some((item) => item.state === 'failed') ? (
              <ComposerNotice.Transfer
                label={t(preparation.reviseModel ? 'chat.model.select' : 'common.retry')}
                onPress={() =>
                  preparation.reviseModel
                    ? void runInputReplacement(() => setChoosingModel(true))
                    : stageAttachments(attachments)
                }
              />
            ) : null}
            {upload ? (
              <ComposerNotice.Transfer
                progress={t('remoteAgent.uploadProgress', {
                  percent: format.percent(
                    Math.floor((upload.sent / Math.max(1, upload.total)) * 100) / 100,
                  ),
                })}
                label={t('common.cancel')}
                onPress={upload.cancel}
              />
            ) : null}
          </ChatInputAccessories>
          <ChatInputSurface
            attachmentMode={supportsAttachments ? 'images' : 'text-only'}
            dictation
            leadingAction={
              hasMenuContent ? (
                <RemoteComposerMenu
                  attachmentsCount={attachments.length}
                  canChangeConfigOptions={canChangeConfigOptions}
                  canChangeWorkspace={canChangeWorkspace}
                  configOptions={configOptions}
                  enabled
                  onSelectConfigOption={handleSelectConfigOption}
                  onSelectWorkspace={(item) => void handleSelectWorkspace(item)}
                  selectedWorkspace={visibleWorkspace}
                  showWorkspaceRow={showWorkspaceRow}
                  supportsAttachments={supportsAttachments}
                  workspaceValue={workspaceValue}
                  workspaces={workspaces}
                />
              ) : undefined
            }
            secondaryAction={
              canSelectModel || needsDefaultModel || isWorkspaceRequired ? (
                <Inline gap="tight" size="compress">
                  {canSelectModel ? (
                    <ComposerModelPillButton
                      disabled={modelState.disabled}
                      icon={
                        modelState.displayModel ? (
                          <ModelPickerIcon
                            {...resolveRemoteModelAvatarProps(
                              modelState.displayModel,
                              agentAvatarUri,
                            )}
                            size={avatarMetrics.control}
                          />
                        ) : isNativeDefaultPill && agent ? (
                          <AgentAvatar
                            avatar={agent.avatar}
                            emoji={agent.emoji}
                            name={agent.name}
                            size={avatarMetrics.control}
                            uri={agentAvatarUri ?? agent.avatarUri}
                          />
                        ) : undefined
                      }
                      label={modelPillLabel}
                      onPress={() => setChoosingModel(true)}
                      testID="remote-composer-model-button"
                    />
                  ) : needsDefaultModel ? (
                    <ContentStack size="compress">
                      <Button size="xs" variant="ghost" onPress={() => selectDraftModel()}>
                        <Button.Label numberOfLines={1}>
                          {t('remoteAgent.followAgentModel')}
                        </Button.Label>
                      </Button>
                    </ContentStack>
                  ) : null}
                  {isWorkspaceRequired ? (
                    <ContentStack
                      size={canSelectModel || needsDefaultModel ? 'pairedAccessory' : 'compress'}
                    >
                      <Composer.Pill
                        accessibilityLabel={t('remoteAgent.workspace')}
                        disabled={!canChangeWorkspace}
                        onPress={() => void runInputReplacement(() => setChoosingWorkspace(true))}
                        icon={<Glyph icon={FolderIcon} size="control" />}
                        testID="composer-workspace-button"
                      >
                        <Typography.Compact emphasis="strong" fit="compress" numberOfLines={1}>
                          {t('remoteAgent.workspace')}
                        </Typography.Compact>
                      </Composer.Pill>
                    </ContentStack>
                  ) : null}
                </Inline>
              ) : undefined
            }
            trailingAction={
              effortState ? (
                <EffortPicker.Trigger testID="remote-composer-effort-gauge" />
              ) : undefined
            }
          />
        </ComposerSurface>
      </EffortPicker>
      {agent ? (
        <RemoteModelPicker
          agent={agent.ref}
          agentAvatarUri={agentAvatarUri}
          open={choosingModel && canSelectModel && !modelState.disabled}
          defaultModelIdentity={agent.modelIdentity}
          selected={existing ? modelIdentity : boundTarget ? stagedModel : selectedModel}
          onClose={() => setChoosingModel(false)}
          onSelect={existing ? (option) => void handleSelectSessionModel(option) : selectDraftModel}
        />
      ) : null}
      {choosingWorkspace && canChangeWorkspace ? (
        <RemoteWorkspaceSheet
          disabled={starting}
          onClose={() => setChoosingWorkspace(false)}
          onSelect={(item) => {
            void handleSelectWorkspace(item);
            setChoosingWorkspace(false);
          }}
          open
          presentation="default"
          selectedWorkspace={visibleWorkspace}
          workspaces={workspaces}
        />
      ) : null}
    </>
  );
});
