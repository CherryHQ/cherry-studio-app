import {
  CHERRY_IP_COLOR_IDS,
  CHERRY_IP_OUTFIT_IDS,
  type CherryIpColorId,
  type CherryIpOutfitId,
  parseCherryIpAvatarSpec,
  tagCherryIpAvatar,
} from '@cherrystudio/cherry-avatar';
import { AgentCreation, type AgentCreateSummaryRow, useToast } from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { avatarMetrics } from '@cherrystudio/ui/layout';
import { loggerService } from '@logger';
import { useIsFocused, usePathname, useRouter } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { type HeaderToolbarAction, RouteHeader } from '@/frontend/appShell/header';
import { useOpenProviderSetup } from '@/frontend/appShell/navigation';
import { chatHref } from '@/frontend/appShell/navigation/chat';
import { AgentEditor } from '@/frontend/components/AgentEditor';
import { AgentAvatar, AgentAvatarPickerSheet } from '@/frontend/components/Avatar';
import type { AvatarStudioSelection } from '@/frontend/components/AvatarStudio';
import {
  ModelPickerDrawer,
  ModelPickerIcon,
  type ModelPickerModelItem,
  useModelPickerData,
} from '@/frontend/components/ModelPicker';
import { usePreference } from '@/frontend/data/hooks';
import {
  type AgentCreateDraft,
  type CreatedAgentSummary,
  useAgentAutoCreate,
  useCelebrationHold,
} from '@/frontend/hooks/agent';
import { useMcpServersApi } from '@/frontend/hooks/mcp/useMcpServers';
import { useSkillsApi } from '@/frontend/hooks/skill';
import type { AgentMode, AgentToolApprovalMode } from '@/shared/data/types/agent';
import type { UniqueModelId } from '@/shared/data/types/model';

type CreateWizardView = 'entry' | 'manual' | 'working' | 'result';

const DEFAULT_CREATE_AVATAR = tagCherryIpAvatar('sprout', 'emerald');
const logger = loggerService.withContext('AgentCreateScreen');

function pickRandomCherryIpAvatar(currentAvatar: string | null): string {
  const currentSpec = parseCherryIpAvatarSpec(currentAvatar ?? undefined);
  const outfit =
    CHERRY_IP_OUTFIT_IDS[Math.floor(Math.random() * CHERRY_IP_OUTFIT_IDS.length)] ?? 'sprout';
  let color =
    CHERRY_IP_COLOR_IDS[Math.floor(Math.random() * CHERRY_IP_COLOR_IDS.length)] ?? 'emerald';
  if (currentSpec && currentSpec.outfit === outfit && currentSpec.color === color) {
    const nextIndex = (CHERRY_IP_COLOR_IDS.indexOf(color) + 1) % CHERRY_IP_COLOR_IDS.length;
    color = CHERRY_IP_COLOR_IDS[nextIndex] ?? color;
  }
  return tagCherryIpAvatar(outfit, color);
}

function buildPromptPreviewLines(prompt: string) {
  const entries: { id: string; text: string }[] = [];
  const rawLines = prompt.split('\n');
  for (let i = 0; i < rawLines.length; i++) {
    const trimmed = rawLines[i]?.trim();
    if (trimmed) {
      entries.push({ id: `prompt-line-${i}`, text: trimmed });
    }
  }
  return entries.slice(-3);
}

/**
 * Mobile-first Agent creation flow:
 * 1. Choose Avatar -> Name -> Purpose (optional) -> Model -> Auto create
 * 2. Animated Cherry IP working stage powered silently by global default model (fallback on failure)
 * 3. Celebration summary -> Start chatting / Customize, plus header Manual fallback.
 */
export function AgentCreateScreen({ shouldStartChat = false }: { shouldStartChat?: boolean }) {
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const isFocused = useIsFocused();
  const headerHeight = useHeaderHeight();
  const { toast } = useToast();

  const [view, setView] = useState<CreateWizardView>('entry');
  const [draft, setDraft] = useState<AgentCreateDraft>({
    avatar: DEFAULT_CREATE_AVATAR,
    avatarUri: null,
    name: '',
    purpose: '',
    model: null,
  });
  const [hasPickedModel, setHasPickedModel] = useState(false);
  const [seededModelId, setSeededModelId] = useState<UniqueModelId | null>(null);
  const [isAvatarPickerOpen, setIsAvatarPickerOpen] = useState(false);
  const [isModelPickerOpen, setIsModelPickerOpen] = useState(false);
  const [popTrigger, setPopTrigger] = useState(0);
  const [createdSummary, setCreatedSummary] = useState<CreatedAgentSummary | null>(null);

  const [defaultModelPreference] = usePreference('agent.default_model_id');
  const modelPickerData = useModelPickerData({ modelType: 'all' });
  const defaultModelId = modelPickerData.getModelItem(defaultModelPreference)?.modelId ?? null;

  if (!hasPickedModel && defaultModelId !== seededModelId) {
    setSeededModelId(defaultModelId);
    setDraft((current) => ({ ...current, model: defaultModelId }));
  }

  const { servers } = useMcpServersApi();
  const { skills } = useSkillsApi({ scope: 'library', limit: 200 });

  const formatModeLabel = useCallback(
    (mode: AgentMode) =>
      t(
        mode === 'pure'
          ? 'agent.mode.pure.label'
          : mode === 'minimal'
            ? 'agent.mode.minimal.label'
            : 'agent.mode.standard.label',
      ),
    [t],
  );
  const formatApprovalLabel = useCallback(
    (mode: AgentToolApprovalMode) =>
      t(
        mode === 'auto'
          ? 'agent.toolApproval.mode.auto.label'
          : 'agent.toolApproval.mode.default.label',
      ),
    [t],
  );
  const handleAvatarSaveFailed = useCallback(() => {
    toast.show({ label: t('agent.toast.avatarSaveFailed'), variant: 'danger' });
  }, [t, toast]);

  const { cancel, progress, start } = useAgentAutoCreate({
    servers,
    skills,
    formatModeLabel,
    formatApprovalLabel,
    onAvatarSaveFailed: handleAvatarSaveFailed,
  });

  const isCelebrating = useCelebrationHold(view === 'result');

  const returnTo = shouldStartChat ? '/agents/new?startChat=true' : pathname;
  const openProviderSetup = useOpenProviderSetup(returnTo);

  const selectedModel = modelPickerData.getModelItem(draft.model);
  const summaryModel = modelPickerData.getModelItem(createdSummary?.model ?? null);

  const handleRandomizeAvatar = useCallback(() => {
    haptics.selection();
    setDraft((current) => ({
      ...current,
      avatar: pickRandomCherryIpAvatar(current.avatar),
      avatarUri: null,
      avatarMotionUri: null,
      avatarMotionFrameStyle: null,
    }));
    setPopTrigger((count) => count + 1);
  }, []);

  const handleSelectImage = useCallback((sourceUri: string) => {
    setDraft((current) => ({
      ...current,
      avatarUri: sourceUri,
      avatarMotionUri: null,
      avatarMotionFrameStyle: null,
    }));
  }, []);

  const handleSelectMotionAvatar = useCallback((selection: AvatarStudioSelection) => {
    setDraft((current) => ({
      ...current,
      avatarUri: selection.posterUri,
      avatarMotionUri: selection.cavatarUri,
      avatarMotionFrameStyle: selection.frameStyle,
    }));
  }, []);

  const handleSelectPreset = useCallback((outfit: CherryIpOutfitId, color: CherryIpColorId) => {
    setDraft((current) => ({
      ...current,
      avatar: tagCherryIpAvatar(outfit, color),
      avatarUri: null,
      avatarMotionUri: null,
      avatarMotionFrameStyle: null,
    }));
  }, []);

  const handleAvatarPickError = useCallback(
    (error: unknown) => {
      logger.error('Failed to pick an agent avatar', error as Error);
      toast.show({ label: t('agent.toast.avatarSaveFailed'), variant: 'danger' });
    },
    [t, toast],
  );

  const handleSelectModel = useCallback((item: ModelPickerModelItem) => {
    setHasPickedModel(true);
    setDraft((current) => ({ ...current, model: item.modelId }));
    setIsModelPickerOpen(false);
  }, []);

  const handleAddProvider = useCallback(() => {
    setIsModelPickerOpen(false);
    openProviderSetup();
  }, [openProviderSetup]);

  const handleStartCreate = useCallback(async () => {
    if (view !== 'entry' || !draft.name.trim()) return;
    setView('working');
    const result = await start(draft);
    if (result.status === 'created') {
      setCreatedSummary(result.summary);
      setView('result');
      return;
    }
    if (result.status === 'save-failed') {
      toast.show({ label: t('agent.toast.saveFailed'), variant: 'danger' });
    }
    setView('entry');
  }, [draft, start, t, toast, view]);

  const handleCancelWorking = useCallback(() => {
    cancel();
    setView('entry');
  }, [cancel]);

  const handleStartChat = useCallback(() => {
    if (!createdSummary) return;
    router.dismissTo(chatHref({ agentId: createdSummary.id, kind: 'draft' }));
  }, [createdSummary, router]);

  const handleCustomizeCreated = useCallback(() => {
    if (!createdSummary) return;
    router.replace({
      pathname: '/agents/[agentId]/edit',
      params: { agentId: createdSummary.id },
    });
  }, [createdSummary, router]);

  const entryActions = useMemo<HeaderToolbarAction[]>(
    () => [
      {
        accessibilityLabel: t('agent.create.wizard.manual'),
        key: 'manual',
        label: t('agent.create.wizard.manual'),
        onPress: () => setView('manual'),
        type: 'label',
      },
    ],
    [t],
  );

  const workingActions = useMemo<HeaderToolbarAction[]>(
    () => [
      {
        accessibilityLabel: t('common.cancel'),
        key: 'cancel',
        label: t('common.cancel'),
        onPress: handleCancelWorking,
        type: 'label',
      },
    ],
    [handleCancelWorking, t],
  );

  const promptLines = useMemo(() => buildPromptPreviewLines(progress.prompt), [progress.prompt]);

  if (view === 'manual') {
    return (
      <AgentEditor
        initialDraft={{
          avatar: draft.avatar,
          avatarUri: draft.avatarUri,
          instructions: draft.purpose.trim(),
          model: draft.model,
          name: draft.name,
        }}
        shouldStartChat={shouldStartChat}
      />
    );
  }

  if (view === 'working') {
    const showTools =
      progress.promptDone ||
      progress.phase === 'tools' ||
      progress.phase === 'skills' ||
      progress.phase === 'saving' ||
      progress.phase === 'ready';
    const showSkills =
      (progress.hasAvailableSkills || progress.skillPicks.length > 0) &&
      (progress.toolsDone ||
        progress.phase === 'skills' ||
        progress.phase === 'saving' ||
        progress.phase === 'ready');
    const showSaving =
      progress.phase === 'saving' ||
      progress.phase === 'ready' ||
      (progress.promptDone &&
        progress.toolsDone &&
        (!progress.hasAvailableSkills || progress.skillsDone));
    const cherryState = progress.phase === 'instructions' ? 'thinking' : 'running';

    return (
      <>
        <RouteHeader rightActions={workingActions} title={t('agent.create.wizard.workingTitle')} />
        <AgentCreation.Working
          name={draft.name}
          promptAside={
            progress.prompt.length > 0
              ? t('agent.create.wizard.promptChars', { count: progress.prompt.length })
              : undefined
          }
          promptDone={progress.promptDone}
          promptLabel={
            progress.promptDone
              ? t('agent.create.wizard.stepInstructionsDone')
              : t('agent.create.wizard.stepInstructionsActive')
          }
          promptLines={promptLines}
          purpose={draft.purpose}
          renderAvatar={(avatarSize) => (
            <AgentAvatar
              animated
              avatar={draft.avatar}
              cherryState={cherryState}
              motionFrame={draft.avatarMotionFrameStyle}
              motionUri={draft.avatarMotionUri}
              name={draft.name}
              size={avatarSize}
              uri={draft.avatarUri}
              variant="detail"
            />
          )}
          savingDone={progress.savingDone}
          savingLabel={
            progress.savingDone
              ? t('agent.create.wizard.stepSavingDone')
              : t('agent.create.wizard.stepSavingActive')
          }
          showSaving={showSaving}
          showSkills={showSkills}
          showTools={showTools}
          skillPicks={progress.skillPicks}
          skillsDone={progress.skillsDone}
          skillsLabel={
            progress.skillsDone
              ? t('agent.create.wizard.stepSkillsDone')
              : t('agent.create.wizard.stepSkillsActive')
          }
          subtitle={t('agent.create.wizard.workingSubtitle')}
          toolPicks={progress.toolPicks}
          toolsDone={progress.toolsDone}
          toolsLabel={
            progress.toolsDone
              ? t('agent.create.wizard.stepToolsDone')
              : t('agent.create.wizard.stepToolsActive')
          }
        />
      </>
    );
  }

  if (view === 'result' && createdSummary) {
    const listSeparator = t('agent.create.wizard.listSeparator');
    const noneLabel = t('agent.create.wizard.none');
    const promptSummary =
      createdSummary.instructionsState === 'generated'
        ? t('agent.create.wizard.promptGenerated')
        : createdSummary.instructionsState === 'filled'
          ? t('agent.create.wizard.promptFilled')
          : t('agent.create.wizard.promptDefault');
    const modeSummary = formatModeLabel(createdSummary.mode);
    const summaryRows: readonly AgentCreateSummaryRow[] = [
      { id: 'instructions', label: t('agent.form.instructions'), value: promptSummary },
      {
        id: 'model',
        label: t('agent.form.model'),
        value: summaryModel?.model.name ?? t('agent.model.none'),
      },
      { id: 'mode', label: t('agent.mode.title'), value: modeSummary },
      {
        id: 'mcp',
        label: t('agent.create.wizard.mcpLabel'),
        value:
          createdSummary.mcpServerNames.length > 0
            ? createdSummary.mcpServerNames.join(listSeparator)
            : noneLabel,
      },
      {
        id: 'skills',
        label: t('agent.create.wizard.skillsLabel'),
        value:
          createdSummary.skillNames.length > 0
            ? createdSummary.skillNames.join(listSeparator)
            : noneLabel,
      },
    ];

    return (
      <>
        <RouteHeader title={t('agent.create.wizard.readyTitle')} />
        <AgentCreation.Result
          customizeLabel={t('agent.create.wizard.customize')}
          description={createdSummary.description}
          fallbackHint={
            createdSummary.usedFallback ? t('agent.create.wizard.fallbackHint') : undefined
          }
          name={createdSummary.name}
          onCustomize={handleCustomizeCreated}
          onStartChat={handleStartChat}
          renderAvatar={(avatarSize) => (
            <AgentAvatar
              animated={isCelebrating}
              avatar={createdSummary.avatar}
              cherryState={isCelebrating ? 'success' : 'idle'}
              motionFrame={createdSummary.avatarMotionFrameStyle}
              motionUri={createdSummary.avatarMotionUri}
              name={createdSummary.name}
              size={avatarSize}
              uri={createdSummary.avatarUri}
              variant="detail"
            />
          )}
          rows={summaryRows}
          startChatLabel={t('agent.create.wizard.startChat')}
        />
      </>
    );
  }

  return (
    <>
      <RouteHeader rightActions={entryActions} title={t('agent.create.title')} />
      <AgentCreation.Entry
        avatarAccessibilityLabel={t('agent.form.setAvatar')}
        canStart={draft.name.trim().length > 0}
        customizeAvatarLabel={t('agent.create.wizard.customizeAvatar')}
        headerHeight={headerHeight}
        modelLabel={t('agent.create.wizard.modelLabel')}
        modelRowLabel={t('agent.form.model')}
        name={draft.name}
        nameLabel={t('agent.form.name')}
        namePlaceholder={t('agent.create.wizard.namePlaceholder')}
        onChangeName={(name) => setDraft((current) => ({ ...current, name }))}
        onChangePurpose={(purpose) => setDraft((current) => ({ ...current, purpose }))}
        onOpenAvatarPicker={() => setIsAvatarPickerOpen(true)}
        onOpenModelPicker={() => setIsModelPickerOpen(true)}
        onRandomizeAvatar={handleRandomizeAvatar}
        onStartCreate={() => void handleStartCreate()}
        optionalLabel={t('agent.create.wizard.optional')}
        popTrigger={popTrigger}
        purpose={draft.purpose}
        purposeHint={t('agent.create.wizard.purposeHint')}
        purposeLabel={t('agent.create.wizard.purposeLabel')}
        purposePlaceholder={t('agent.create.wizard.purposePlaceholder')}
        randomAvatarLabel={t('agent.avatar.random')}
        renderAvatar={(avatarSize) => (
          <AgentAvatar
            accessibilityLabel={t('agent.form.setAvatar')}
            animated={isFocused && !isAvatarPickerOpen}
            avatar={draft.avatar}
            cherryState="idle"
            motionFrame={draft.avatarMotionFrameStyle}
            motionUri={draft.avatarMotionUri}
            name={draft.name}
            size={avatarSize}
            uri={draft.avatarUri}
            variant="detail"
          />
        )}
        selectedModelIcon={
          selectedModel ? (
            <ModelPickerIcon
              model={selectedModel.model}
              provider={selectedModel.provider}
              size={avatarMetrics.control}
            />
          ) : undefined
        }
        selectedModelName={selectedModel?.model.name ?? t('agent.model.none')}
        startCreateLabel={t('agent.create.wizard.startCreate')}
      />
      <AgentAvatarPickerSheet
        agentInstructions={draft.purpose}
        agentName={draft.name}
        currentAvatar={draft.avatar}
        currentAvatarMotionFrame={draft.avatarMotionFrameStyle}
        currentAvatarMotionUri={draft.avatarMotionUri}
        currentAvatarUri={draft.avatarUri}
        onClose={() => setIsAvatarPickerOpen(false)}
        onImagePickError={handleAvatarPickError}
        onSelectImage={handleSelectImage}
        onSelectMotionAvatar={handleSelectMotionAvatar}
        onSelectPreset={handleSelectPreset}
        open={isAvatarPickerOpen}
      />
      <ModelPickerDrawer
        loginReturnTo={returnTo}
        modelType="all"
        onAddProvider={handleAddProvider}
        onClose={() => setIsModelPickerOpen(false)}
        onSelect={handleSelectModel}
        open={isModelPickerOpen}
        selectedModelId={draft.model}
        title={t('agent.form.modelSelect')}
      />
    </>
  );
}
