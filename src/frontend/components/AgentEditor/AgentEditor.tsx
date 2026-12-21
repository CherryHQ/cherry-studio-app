import {
  type CherryIpColorId,
  type CherryIpOutfitId,
  tagCherryIpAvatar,
} from '@cherrystudio/cherry-avatar';
import {
  BottomSheet,
  Button,
  ContentState,
  OptionPickerBottomSheet,
  Profile,
  Section,
  TactilePressable,
  Typography,
  useAlert,
  useToast,
} from '@cherrystudio/ui/components';
import { ContentStack, StateRegion, avatarMetrics } from '@cherrystudio/ui/layout';
import { loggerService } from '@logger';
import { useIsFocused, usePathname, useRouter } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

import type { HeaderToolbarAction } from '@/frontend/appShell/header';
import { RouteHeader } from '@/frontend/appShell/header/RouteHeader';
import { useOpenProviderSetup } from '@/frontend/appShell/navigation';
import {
  chatHref,
  createChatComposerHandoff,
  createNewConversationHref,
} from '@/frontend/appShell/navigation/chat';
import { AgentAvatar, AgentAvatarPickerSheet } from '@/frontend/components/Avatar';
import { FileWorkspaceFolderSheet } from '@/frontend/components/FileFolderPicker';
import {
  ModelPickerDrawer,
  ModelPickerIcon,
  type ModelPickerModelItem,
  useModelPickerData,
} from '@/frontend/components/ModelPicker';
import {
  ManagedMark,
  PolicyDeletable,
  PolicyEditable,
  PolicyGroup,
  PolicyManaged,
  PolicyScope,
  PolicySecret,
  PolicySelectItem,
  useModelChoice,
  withCapability,
} from '@/frontend/components/Policy';
import { usePreference, useQuery } from '@/frontend/data/hooks';
import {
  useAgentApiById,
  useAgentMutations,
  useAgentToolBindingMutations,
  useAgentToolBindingsApi,
  useHasReplyingAgentSessions,
} from '@/frontend/hooks/agent';
import { useMcpServersApi } from '@/frontend/hooks/mcp/useMcpServers';
import { useAgentSkillsApi } from '@/frontend/hooks/skill';
import { formatSshTarget, useSshProfiles } from '@/frontend/hooks/ssh';
import type { WriteAgentToolBinding } from '@/shared/data/api/schemas/agentToolBindings';
import { agentPolicy } from '@/shared/data/managedPolicy';
import type { Agent, AgentMode } from '@/shared/data/types/agent';
import type { AgentTemplate } from '@/shared/data/types/agentTemplate';
import type { AgentToolBinding } from '@/shared/data/types/agentToolBinding';
import type { FileFolder } from '@/shared/data/types/fileLibrary';
import type { McpServer } from '@/shared/data/types/mcpServer';
import type { UniqueModelId } from '@/shared/data/types/model';
import type { SkillListItem } from '@/shared/data/types/skill';
import { resolveAvatarMotionModelSupport } from '@/shared/utils/avatarMotionSupport';

import { AgentInstructionsSection } from './components/AgentInstructionsSection';
import { AgentSkillsSection } from './components/AgentSkillsSection';
import { AgentToolsSection } from './components/AgentToolsSection';
import { useAgentAutoSave } from './hooks/useAgentAutoSave';
import {
  type AgentFormInitialDraft,
  type AgentFormState,
  buildAgentDto,
  createAgentFormState,
} from './utils/agentForm';
import { createAgentSkillBindingDraft } from './utils/agentSkillSettings';
import { createAgentToolBindingDraft } from './utils/agentToolSettings';

const EMPTY_FOLDERS: readonly FileFolder[] = [];
const CLEARED_AVATAR_FIELDS = {
  avatarUri: null,
  avatarMotionUri: null,
  avatarMotionFrameStyle: null,
} as const;
const logger = loggerService.withContext('AgentEditor');
// Organization providers cannot be added from here.
const AddProviderButton = withCapability('providerSettings', Button);
const MODE_LABEL_KEYS = {
  standard: 'agent.mode.standard.label',
  minimal: 'agent.mode.minimal.label',
  pure: 'agent.mode.pure.label',
} as const satisfies Record<AgentMode, string>;

type AgentEditorPresentation =
  | { presentation?: 'page'; onClose?: never }
  | { presentation: 'sheet'; onClose: () => void };

type AgentEditorProps = AgentEditorPresentation & {
  agentId?: string;
  initialDraft?: AgentFormInitialDraft;
  loginReturnTo?: string;
  shouldStartChat?: boolean;
  template?: { content: AgentTemplate; language: string };
};

/** Shared editing workflow for the management page and the current chat Agent. */
export function AgentEditor({
  agentId,
  initialDraft,
  loginReturnTo,
  shouldStartChat = false,
  template,
  ...presentation
}: AgentEditorProps) {
  const { t } = useTranslation();
  const headerHeight = useHeaderHeight();
  const focused = useIsFocused();
  const closeOnBlur = useEffectEvent(() => {
    if (presentation.presentation === 'sheet') presentation.onClose();
  });
  useEffect(() => {
    if (!focused) closeOnBlur();
  }, [focused]);
  const { agent, isLoading, refetch } = useAgentApiById(agentId);
  const {
    bindings,
    error: bindingsError,
    isLoading: areBindingsLoading,
    refetch: refetchBindings,
  } = useAgentToolBindingsApi(agentId);
  const {
    error: serversError,
    isLoading: areServersLoading,
    refetch: refetchServers,
    servers,
  } = useMcpServersApi();
  const {
    error: skillsError,
    isLoading: areSkillsLoading,
    refetch: refetchSkills,
    skills,
  } = useAgentSkillsApi(agentId);
  const isLoadingEditData =
    Boolean(agentId) && (isLoading || areBindingsLoading || areServersLoading || areSkillsLoading);
  const hasEditDataError = Boolean(agentId) && (bindingsError || serversError || skillsError);

  // The form seeds its fields from the record when it mounts, so it must not mount
  // before the record is there — an empty form that reseeds a commit later would throw
  // away whatever the user had already typed into it.
  let content: ReactNode;
  if (isLoadingEditData) {
    content = (
      <AgentEditorFrame presentation={presentation} title={t('agent.edit.title')}>
        <StateRegion spacing="card">
          <ContentState.Loading title={t('agent.form.loading')} />
        </StateRegion>
      </AgentEditorFrame>
    );
  } else if (agentId && (!agent || hasEditDataError)) {
    content = (
      <AgentEditorFrame presentation={presentation} title={t('agent.edit.title')}>
        <StateRegion spacing="card">
          <ContentState.Error
            primaryAction={{
              children: t('agent.actions.retry'),
              onPress: () => {
                void Promise.all([refetch(), refetchBindings(), refetchServers(), refetchSkills()]);
              },
            }}
            title={t('agent.form.loadFailed')}
          />
        </StateRegion>
      </AgentEditorFrame>
    );
  } else {
    content = (
      // An organization Agent's fields, bindings and model pool follow its policy.
      <PolicyScope policy={agentPolicy(agent)}>
        <AgentEditForm
          key={agentId ?? (template ? `${template.content.id}:${template.language}` : 'new')}
          agent={agent}
          agentId={agentId}
          hasServersError={Boolean(serversError)}
          headerHeight={headerHeight}
          initialDraft={agentId ? undefined : initialDraft}
          isFocused={focused}
          isServersLoading={areServersLoading}
          loginReturnTo={loginReturnTo}
          originalToolBindings={bindings}
          servers={servers}
          shouldStartChat={shouldStartChat}
          presentation={presentation}
          skills={skills}
          template={agentId ? undefined : template}
        />
      </PolicyScope>
    );
  }

  // Keep the native sheet mounted while its loading, error and form content changes.
  return presentation.presentation === 'sheet' ? (
    <BottomSheet
      avoidKeyboard
      onClose={presentation.onClose}
      open
      presentation="overlay"
      size="large"
      title={agentId ? t('agent.edit.title') : t('agent.create.title')}
    >
      {content}
    </BottomSheet>
  ) : (
    content
  );
}

function AgentEditorFrame({
  children,
  presentation,
  rightActions,
  title,
}: {
  children: ReactNode;
  presentation: AgentEditorPresentation;
  rightActions?: readonly HeaderToolbarAction[];
  title: string;
}) {
  return presentation.presentation === 'sheet' ? (
    children
  ) : (
    <>
      <RouteHeader rightActions={rightActions} title={title} />
      {children}
    </>
  );
}

function AgentEditForm({
  agent,
  agentId,
  hasServersError,
  headerHeight,
  initialDraft,
  isFocused,
  isServersLoading,
  loginReturnTo,
  originalToolBindings,
  servers,
  shouldStartChat,
  skills,
  presentation,
  template,
}: {
  presentation: AgentEditorPresentation;
  agent: Agent | undefined;
  agentId?: string;
  hasServersError: boolean;
  headerHeight: number;
  initialDraft?: AgentFormInitialDraft;
  isFocused: boolean;
  isServersLoading: boolean;
  loginReturnTo?: string;
  originalToolBindings: readonly AgentToolBinding[];
  servers: readonly McpServer[];
  shouldStartChat: boolean;
  skills: readonly SkillListItem[];
  template?: AgentEditorProps['template'];
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const { alert } = useAlert();
  const { toast } = useToast();
  const isEditing = Boolean(agentId);
  const { createAgent, deleteAgents, isCreating, isSettingAvatar, setAgentAvatar } =
    useAgentMutations();
  const hasReplyingAgentSessions = useHasReplyingAgentSessions();
  const { replaceAgentToolBindings } = useAgentToolBindingMutations();
  const {
    flush,
    hasFailedSave,
    hasUnsavedDefaultSshProfile,
    hasUnsavedDefaultWorkspaceFolder,
    retry,
    saveField,
    saveSkillBindings,
    saveToolBindings,
    skillBindingUpdates,
  } = useAgentAutoSave(agentId, isFocused);
  const modelPickerData = useModelPickerData({ modelType: 'all' });
  const paintingModelPickerData = useModelPickerData({ modelType: 'image' });
  const createReturnTo = template
    ? `/agents/new?startChat=true&templateId=${encodeURIComponent(template.content.id)}&templateLanguage=${encodeURIComponent(template.language)}`
    : shouldStartChat
      ? '/agents/new?startChat=true'
      : undefined;
  const openProviderSetup = useOpenProviderSetup(createReturnTo ?? loginReturnTo ?? pathname);
  const [isModelPickerOpen, setIsModelPickerOpen] = useState(false);
  const [isPaintingModelPickerOpen, setIsPaintingModelPickerOpen] = useState(false);
  const [isAvatarPickerOpen, setIsAvatarPickerOpen] = useState(false);
  const [isModePickerOpen, setIsModePickerOpen] = useState(false);
  const [isToolApprovalModePickerOpen, setIsToolApprovalModePickerOpen] = useState(false);
  const [isDefaultSshPickerOpen, setIsDefaultSshPickerOpen] = useState(false);
  const [isWorkspacePickerOpen, setIsWorkspacePickerOpen] = useState(false);
  const [defaultModelPreference] = usePreference('agent.default_model_id');
  const [defaultPaintingModelId, setDefaultPaintingModelId] = usePreference(
    'feature.paintings.default_model_id',
  );
  const [form, setForm] = useState<AgentFormState>(() =>
    createAgentFormState(agent, template?.content, initialDraft),
  );
  const [syncedDefaultSshProfileId, setSyncedDefaultSshProfileId] = useState(
    agent?.defaultSshProfileId ?? null,
  );
  const serverDefaultSshProfileId = agent?.defaultSshProfileId ?? null;
  if (serverDefaultSshProfileId !== syncedDefaultSshProfileId) {
    setSyncedDefaultSshProfileId(serverDefaultSshProfileId);
    if (!serverDefaultSshProfileId && form.defaultSshProfileId && !hasUnsavedDefaultSshProfile) {
      setForm({ ...form, defaultSshProfileId: null });
    }
  }
  const serverDefaultFolderId = agent?.defaultWorkspaceFolderId ?? null;
  const [syncedDefaultFolderId, setSyncedDefaultFolderId] = useState(serverDefaultFolderId);
  if (!hasUnsavedDefaultWorkspaceFolder && serverDefaultFolderId !== syncedDefaultFolderId) {
    setSyncedDefaultFolderId(serverDefaultFolderId);
    if (!serverDefaultFolderId && form.defaultWorkspaceFolderId) {
      setForm((current) => ({ ...current, defaultWorkspaceFolderId: null }));
    }
  }
  const defaultFolderId = form.defaultWorkspaceFolderId;
  const defaultFolder = useQuery('/files/folders/:id', {
    enabled: form.mode === 'standard' && Boolean(defaultFolderId),
    params: { id: defaultFolderId ?? '' },
    queryKey: ['/files/folders', { folderId: defaultFolderId }],
  });
  const workspaceFolders = useQuery('/files/folders', {
    enabled: form.mode === 'standard' && isWorkspacePickerOpen,
  });
  const { refetch: refetchWorkspaceFolders } = workspaceFolders;
  const liveDefaultFolder =
    defaultFolder.data?.deletedAt === null && !defaultFolder.error ? defaultFolder.data : null;
  const isDefaultFolderUnavailable = Boolean(
    defaultFolderId &&
    !liveDefaultFolder &&
    ((defaultFolder.data && defaultFolder.data.deletedAt !== null) ||
      (!defaultFolder.isLoading && !defaultFolder.error && !defaultFolder.data) ||
      (workspaceFolders.data &&
        !workspaceFolders.isRefreshing &&
        !workspaceFolders.data.some((folder) => folder.id === defaultFolderId))),
  );
  const selectedWorkspaceName =
    liveDefaultFolder?.name ??
    t(
      defaultFolderId
        ? defaultFolder.isLoading
          ? 'library.loading'
          : 'workspace.unavailable'
        : 'workspace.none',
    );
  const sshProfiles = useSshProfiles(form.mode === 'standard');
  const selectedSshProfile = sshProfiles.data?.find(
    (profile) =>
      profile.id === form.defaultSshProfileId && profile.isEnabled && Boolean(profile.fingerprint),
  );
  const creating = useRef(false);
  const [toolBindings, setToolBindings] = useState<WriteAgentToolBinding[]>(() =>
    createAgentToolBindingDraft(originalToolBindings),
  );
  const skillBindings = createAgentSkillBindingDraft(skills, skillBindingUpdates);
  const [hasPickedModel, setHasPickedModel] = useState(() => Boolean(initialDraft?.model));
  const [seededModelId, setSeededModelId] = useState<UniqueModelId | null>(null);

  const selectedModel = modelPickerData.getModelItem(form.model);
  // Resolving through the picker catalog keeps a stale preference (a model the
  // user has since removed) from being seeded, which the create endpoint would
  // reject as an unregistered model.
  const defaultModelId = modelPickerData.getModelItem(defaultModelPreference)?.modelId ?? null;
  const isSaving = isCreating || isSettingAvatar;
  const isNameInvalid = isEditing && !form.name.trim();

  // New agents start on the global default model. Both the preference and the
  // model catalog load asynchronously, so keep following them until the user
  // picks a model themselves — after that a late-arriving default must not
  // overwrite the deliberate choice. Editing an existing agent never seeds:
  // its empty `model` is a real stored state, though such an agent cannot
  // start a session until a model is assigned.
  if (!isEditing && !hasPickedModel && defaultModelId !== seededModelId) {
    setSeededModelId(defaultModelId);
    setForm((current) => ({ ...current, model: defaultModelId }));
  }

  const updateForm = useCallback(
    <TKey extends keyof AgentFormState>(key: TKey, value: AgentFormState[TKey]) => {
      setForm((current) => ({ ...current, [key]: value }));
      saveField(key, value);
    },
    [saveField],
  );
  const openModelSelect = useCallback(() => {
    Keyboard.dismiss();
    setIsModelPickerOpen(true);
  }, []);
  const closeModelPicker = useCallback(() => setIsModelPickerOpen(false), []);
  const openModePicker = useCallback(() => {
    Keyboard.dismiss();
    setIsModePickerOpen(true);
  }, []);
  const closeModePicker = useCallback(() => setIsModePickerOpen(false), []);
  const closeWorkspacePicker = useCallback(() => setIsWorkspacePickerOpen(false), []);
  const handleWorkspaceFolderSelect = useCallback(
    (folderId: string | null) => {
      if (folderId !== defaultFolderId) {
        updateForm('defaultWorkspaceFolderId', folderId);
      }
      setIsWorkspacePickerOpen(false);
    },
    [defaultFolderId, updateForm],
  );
  const retryWorkspaceFolders = useCallback(() => {
    void refetchWorkspaceFolders();
  }, [refetchWorkspaceFolders]);
  const handleModeSelect = useCallback(
    (mode: AgentMode) => {
      updateForm('mode', mode);
      setIsModePickerOpen(false);
    },
    [updateForm],
  );
  const handleAddProvider = useCallback(() => {
    setIsModelPickerOpen(false);
    openProviderSetup();
  }, [openProviderSetup]);
  const handleModelSelect = useCallback(
    (item: ModelPickerModelItem) => {
      setHasPickedModel(true);
      updateForm('model', item.modelId);
      setIsModelPickerOpen(false);
    },
    [updateForm],
  );
  const handleAvatarSelect = useCallback(
    (sourceUri: string) => {
      setForm((current) => ({
        ...current,
        ...CLEARED_AVATAR_FIELDS,
        avatarUri: sourceUri,
      }));
      saveField('avatarUri', sourceUri);
    },
    [saveField],
  );
  const canGenerateAiAvatar =
    Boolean(agentId) && form.mode === 'standard' && agentPolicy(agent).canEdit('avatar');
  const configuredPaintingModel =
    paintingModelPickerData.getModelItem(defaultPaintingModelId)?.model;
  const hasUsablePaintingModel =
    resolveAvatarMotionModelSupport(configuredPaintingModel).tier !== 'unavailable';
  const launchAiAvatarChat = useCallback(() => {
    if (!agentId) return;
    const trimmedName = form.name.trim();
    const draft = trimmedName
      ? t('avatarMotion.chatDraftPrompt', { name: trimmedName })
      : t('avatarMotion.chatDraftPromptDefault');
    const composerHandoff = createChatComposerHandoff({
      attachments: [],
      draft,
      skillAction: 'create-avatar',
    });
    if (presentation.presentation === 'sheet') {
      presentation.onClose();
      const { params } = createNewConversationHref({ agentId, source: { kind: 'local' } });
      router.setParams({ ...params, composerHandoff });
    } else {
      const href = chatHref({ agentId, composerHandoff, kind: 'draft' });
      if (router.canDismiss()) router.dismissTo(href);
      else router.replace(href);
    }
  }, [agentId, form.name, presentation, router, t]);
  const handleGenerateAiAvatar = useCallback(() => {
    if (!agentId) return;
    if (hasUsablePaintingModel) {
      launchAiAvatarChat();
      return;
    }
    toast.show({ label: t('avatarMotion.setup.selectDrawingModel') });
    setIsPaintingModelPickerOpen(true);
  }, [agentId, hasUsablePaintingModel, launchAiAvatarChat, t, toast]);
  const closePaintingModelPicker = useCallback(() => setIsPaintingModelPickerOpen(false), []);
  const handlePaintingModelAddProvider = useCallback(() => {
    setIsPaintingModelPickerOpen(false);
    openProviderSetup();
  }, [openProviderSetup]);
  const handlePaintingModelSelect = useCallback(
    (item: ModelPickerModelItem) => {
      setIsPaintingModelPickerOpen(false);
      void (async () => {
        try {
          await setDefaultPaintingModelId(item.modelId);
          launchAiAvatarChat();
        } catch {
          toast.show({ label: t('avatarMotion.setup.selectDrawingModel'), variant: 'danger' });
        }
      })();
    },
    [launchAiAvatarChat, setDefaultPaintingModelId, t, toast],
  );
  const handlePresetAvatarSelect = useCallback(
    (outfit: CherryIpOutfitId, color: CherryIpColorId) => {
      const nextAvatar = tagCherryIpAvatar(outfit, color);
      setForm((current) => ({
        ...current,
        ...CLEARED_AVATAR_FIELDS,
        avatar: nextAvatar,
      }));
      saveField('avatar', nextAvatar);
    },
    [saveField],
  );
  const handleEmojiAvatarSelect = useCallback(
    (emoji: string) => {
      setForm((current) => ({
        ...current,
        ...CLEARED_AVATAR_FIELDS,
        avatar: emoji,
      }));
      saveField('avatar', emoji);
    },
    [saveField],
  );
  const handleToolBindingsChange = useCallback(
    (bindings: WriteAgentToolBinding[]) => {
      setToolBindings(bindings);
      saveToolBindings(bindings);
    },
    [saveToolBindings],
  );
  const openToolApprovalModePicker = useCallback(() => {
    Keyboard.dismiss();
    setIsToolApprovalModePickerOpen(true);
  }, []);
  const closeToolApprovalModePicker = useCallback(() => setIsToolApprovalModePickerOpen(false), []);
  const handleToolApprovalModeSelect = useCallback(
    (mode: AgentFormState['toolApprovalMode']) => {
      if (mode === form.toolApprovalMode) {
        return;
      }

      if (mode === 'auto') {
        alert.confirm({
          confirmLabel: t('agent.toolApproval.autoConfirmLabel'),
          description: t('agent.toolApproval.autoConfirmDescription'),
          onConfirm: () => updateForm('toolApprovalMode', 'auto'),
          title: t('agent.toolApproval.autoConfirmTitle'),
        });
        return;
      }

      updateForm('toolApprovalMode', mode);
    },
    [alert, form.toolApprovalMode, t, updateForm],
  );
  const reportAvatarPickError = useCallback(
    (error: unknown) => {
      logger.error('Failed to pick an agent avatar', error as Error);
      toast.show({ label: t('agent.toast.avatarSaveFailed'), variant: 'danger' });
    },
    [t, toast],
  );
  const handleSave = useCallback(async () => {
    if (isEditing || creating.current) return;

    const dto = buildAgentDto(form, {
      inheritDefaultModel: !hasPickedModel,
    });

    if (!dto.ok) {
      alert.show({ title: t(dto.errorKey) });
      return;
    }

    let savedAgentId: string;

    creating.current = true;
    try {
      savedAgentId = (await createAgent(dto.value)).id;
    } catch {
      creating.current = false;
      toast.show({ label: t('agent.toast.saveFailed'), variant: 'danger' });
      return;
    }

    // The avatar is a managed file keyed by agent id, so it can only be written
    // once the record exists — and only when the draft moved off its seed.
    // A failure here is reported but does not keep the form open: the agent is
    // already saved, and a second Save from a create form would create a second
    // agent.
    if (savedAgentId && form.avatarUri && form.avatarUri !== (agent?.avatarUri ?? null)) {
      try {
        await setAgentAvatar(savedAgentId, form.avatarUri);
      } catch (error) {
        logger.error('Failed to save agent avatar', error as Error, { agentId: savedAgentId });
        toast.show({ label: t('agent.toast.avatarSaveFailed'), variant: 'danger' });
      }
    }

    // Bindings are keyed by agent id too, and fail the same non-blocking way.
    if (savedAgentId && toolBindings.length > 0) {
      try {
        await replaceAgentToolBindings(savedAgentId, toolBindings);
      } catch (error) {
        logger.error('Failed to save agent tool bindings', error as Error, {
          agentId: savedAgentId,
        });
        toast.show({ label: t('agent.toast.saveFailed'), variant: 'danger' });
      }
    }

    if (shouldStartChat) {
      router.dismissTo(chatHref({ agentId: savedAgentId, kind: 'draft' }));
    } else {
      router.back();
    }
  }, [
    agent?.avatarUri,
    alert,
    createAgent,
    form,
    hasPickedModel,
    isEditing,
    replaceAgentToolBindings,
    router,
    setAgentAvatar,
    shouldStartChat,
    t,
    toast,
    toolBindings,
  ]);
  const confirmDelete = useCallback(
    (id: string) => {
      Keyboard.dismiss();
      const runWithGuard = (proceed: () => void) => {
        const replying = hasReplyingAgentSessions([id]);
        const handle = (blocked: boolean) => {
          if (blocked) {
            toast.show({ label: t('agent.deleteBlockedWhileRunning'), variant: 'warning' });
            return;
          }
          proceed();
        };
        if (typeof replying === 'boolean') {
          handle(replying);
        } else {
          void replying.then(handle, () => {
            toast.show({ label: t('agent.toast.deleteFailed'), variant: 'danger' });
          });
        }
      };
      runWithGuard(() => {
        alert.confirm({
          confirmLabel: t('common.delete'),
          description: t('agent.delete.message', { name: form.name.trim() || agent?.name }),
          onConfirm: () => {
            runWithGuard(() => {
              if (presentation.presentation === 'sheet') presentation.onClose();
              else router.back();
              void deleteAgents([id]).catch(() => {
                toast.show({ label: t('agent.toast.deleteFailed'), variant: 'danger' });
              });
            });
          },
          role: 'destructive',
          title: t('agent.delete.title'),
        });
      });
    },
    [
      agent?.name,
      alert,
      deleteAgents,
      form.name,
      hasReplyingAgentSessions,
      presentation,
      router,
      t,
      toast,
    ],
  );
  const title = isEditing ? t('agent.edit.title') : t('agent.create.title');
  const saveActions = useMemo<HeaderToolbarAction[]>(
    () => [
      {
        accessibilityLabel: t('common.save'),
        disabled: isSaving,
        key: 'save',
        label: isSaving ? t('agent.form.saving') : t('common.save'),
        onPress: () => {
          void handleSave();
        },
        type: 'label',
      },
    ],
    [handleSave, isSaving, t],
  );

  // With one allowed model there is nothing to choose: the row joins the organization's group.
  const { isLocked: isModelLocked } = useModelChoice();
  const modelRow = (
    <PolicySelectItem
      field="model"
      label={t('agent.form.model')}
      onPress={openModelSelect}
      value={selectedModel?.model.name ?? t('agent.model.none')}
      valueLeading={
        selectedModel ? (
          <ModelPickerIcon
            model={selectedModel.model}
            provider={selectedModel.provider}
            size={avatarMetrics.control}
          />
        ) : undefined
      }
    />
  );

  const content = (
    <>
      <Profile.Editor
        headerHeight={headerHeight}
        inSheet={presentation.presentation === 'sheet'}
        footer={
          template ? (
            <Button
              disabled={isSaving}
              loading={isSaving}
              onPress={() => void handleSave()}
              size="lg"
              testID="agent-create-and-chat"
            >
              {t('marketplace.templates.createAndChat')}
            </Button>
          ) : null
        }
      >
        <ContentStack gap="section">
          {/* The hero is the one primary object: who this Agent is. Create and edit
            share it, so a new Agent is filled in exactly where it will later be read. */}
          <Profile.Header>
            <PolicyEditable
              field="avatar"
              fallback={
                <AgentAvatar
                  avatar={form.avatar}
                  motionFrame={form.avatarMotionFrameStyle}
                  motionUri={form.avatarMotionUri}
                  name={form.name}
                  size={Profile.avatarSize}
                  uri={form.avatarUri}
                  variant="detail"
                />
              }
            >
              <TactilePressable
                accessibilityLabel={t('agent.form.setAvatar')}
                accessibilityRole="button"
                onPress={() => {
                  Keyboard.dismiss();
                  setIsAvatarPickerOpen(true);
                }}
                testID="agent-editor-avatar-button"
              >
                <Profile.EditableAvatar>
                  <AgentAvatar
                    accessibilityLabel={t('agent.form.setAvatar')}
                    animated={isFocused && !isAvatarPickerOpen}
                    avatar={form.avatar}
                    motionFrame={form.avatarMotionFrameStyle}
                    motionUri={form.avatarMotionUri}
                    name={form.name}
                    size={Profile.avatarSize}
                    uri={form.avatarUri}
                    variant="detail"
                  />
                </Profile.EditableAvatar>
              </TactilePressable>
            </PolicyEditable>
            <Profile.Identity editing>
              <PolicyEditable
                field="name"
                fallback={<Profile.Title mark={<ManagedMark />}>{form.name}</Profile.Title>}
              >
                {/* The underline marks the name as a field, as on a provider. */}
                <Profile.Name
                  variant="prominent"
                  invalid={isNameInvalid}
                  accessibilityLabel={t('agent.form.name')}
                  onBlur={flush}
                  onChangeText={(value) => updateForm('name', value)}
                  placeholder={t('agent.form.namePlaceholder')}
                  value={form.name}
                />
                {isNameInvalid ? (
                  <Typography.Compact accessibilityLiveRegion="polite" tone="error">
                    {t('agent.form.nameRequired')}
                  </Typography.Compact>
                ) : null}
              </PolicyEditable>
            </Profile.Identity>
          </Profile.Header>
          {/* What the organization decides sits together in one locked group; the rest stays
            editable below it. */}
          <PolicyManaged>
            <PolicyGroup>
              <Section>
                <Section.Item
                  label={t('agent.form.instructions')}
                  locked
                  trailing={
                    <Typography.Body tone="muted">{t('enterprise.managed.hidden')}</Typography.Body>
                  }
                />
                {isModelLocked ? modelRow : null}
              </Section>
              {form.mode === 'standard' ? (
                <AgentToolsSection
                  bindings={toolBindings}
                  hasServersError={hasServersError}
                  isServersLoading={isServersLoading}
                  onChange={handleToolBindingsChange}
                  originalBindings={originalToolBindings}
                  readOnly
                  servers={servers}
                />
              ) : null}
              {isEditing && form.mode === 'standard' ? (
                <AgentSkillsSection
                  agentId={agentId}
                  bindings={skillBindings}
                  onChange={saveSkillBindings}
                  readOnly
                  skills={skills}
                />
              ) : null}
            </PolicyGroup>
          </PolicyManaged>
        </ContentStack>
        <PolicySecret>
          <AgentInstructionsSection
            onBlur={flush}
            onChangeText={(value) => updateForm('instructions', value)}
            value={form.instructions}
          />
        </PolicySecret>
        <ContentStack gap="section">
          <ContentStack gap="item">
            <Section
              footer={
                form.mode === 'standard'
                  ? t(`agent.toolApproval.mode.${form.toolApprovalMode}.description`)
                  : form.mode === 'pure'
                    ? t('agent.mode.pure.description')
                    : t('agent.mode.minimal.description')
              }
            >
              <Section.SelectItem
                label={t('agent.mode.title')}
                onPress={openModePicker}
                value={t(MODE_LABEL_KEYS[form.mode])}
              />
              {isModelLocked ? null : modelRow}
              {form.mode === 'standard' ? (
                <Section.SelectItem
                  accessibilityHint={t(
                    `agent.toolApproval.mode.${form.toolApprovalMode}.description`,
                  )}
                  label={t('agent.toolApproval.title')}
                  onPress={openToolApprovalModePicker}
                  value={t(`agent.toolApproval.mode.${form.toolApprovalMode}.label`)}
                />
              ) : null}
              {form.mode === 'standard' ? (
                <Section.SelectItem
                  label={t('agent.form.defaultSsh')}
                  onPress={() => {
                    Keyboard.dismiss();
                    setIsDefaultSshPickerOpen(true);
                    if (sshProfiles.error) void sshProfiles.refetch();
                  }}
                  value={
                    selectedSshProfile?.name ??
                    t(
                      form.defaultSshProfileId
                        ? sshProfiles.isLoading
                          ? 'ssh.loading'
                          : 'agent.form.defaultSshUnavailable'
                        : 'agent.form.defaultSshNone',
                    )
                  }
                />
              ) : null}
              {form.mode === 'standard' ? (
                <Section.SelectItem
                  label={t('agent.form.defaultWorkspaceFolder')}
                  onPress={() => {
                    Keyboard.dismiss();
                    setIsWorkspacePickerOpen(true);
                    if (defaultFolder.error) void defaultFolder.refetch();
                  }}
                  value={selectedWorkspaceName}
                />
              ) : null}
            </Section>
            {!modelPickerData.isLoading && modelPickerData.modelItems.length === 0 ? (
              <AddProviderButton onPress={handleAddProvider} size="sm" variant="secondary">
                {t('modelPicker.addProvider')}
              </AddProviderButton>
            ) : null}
          </ContentStack>
          {form.mode === 'standard' ? (
            <AgentToolsSection
              bindings={toolBindings}
              hasServersError={hasServersError}
              isServersLoading={isServersLoading}
              onChange={handleToolBindingsChange}
              originalBindings={originalToolBindings}
              servers={servers}
            />
          ) : null}
          {isEditing && form.mode === 'standard' ? (
            <AgentSkillsSection
              agentId={agentId}
              bindings={skillBindings}
              onChange={saveSkillBindings}
              skills={skills}
            />
          ) : null}
          {hasFailedSave ? (
            <Button onPress={retry} size="sm" variant="secondary">
              {t('agent.actions.retry')}
            </Button>
          ) : null}
          {agentId ? (
            <PolicyDeletable>
              <Section>
                <Section.Item
                  destructive
                  label={t('agent.actions.delete')}
                  onPress={() => confirmDelete(agentId)}
                  showChevron={false}
                  testID="agent-delete"
                />
              </Section>
            </PolicyDeletable>
          ) : null}
        </ContentStack>
      </Profile.Editor>
      <AgentAvatarPickerSheet
        agentName={form.name}
        currentAvatar={form.avatar}
        currentAvatarMotionFrame={form.avatarMotionFrameStyle}
        currentAvatarMotionUri={form.avatarMotionUri}
        currentAvatarUri={form.avatarUri}
        onClose={() => setIsAvatarPickerOpen(false)}
        onGenerateAiAvatar={canGenerateAiAvatar ? handleGenerateAiAvatar : undefined}
        onImagePickError={reportAvatarPickError}
        onSelectEmoji={handleEmojiAvatarSelect}
        onSelectImage={handleAvatarSelect}
        onSelectPreset={handlePresetAvatarSelect}
        open={isAvatarPickerOpen}
      />
      <ModelPickerDrawer
        loginReturnTo={loginReturnTo ?? createReturnTo ?? pathname}
        modelType={form.mode === 'standard' ? 'all' : 'text'}
        open={isModelPickerOpen}
        onAddProvider={handleAddProvider}
        onClose={closeModelPicker}
        onSelect={handleModelSelect}
        selectedModelId={form.model}
      />
      <ModelPickerDrawer
        isModelVisible={(item) =>
          resolveAvatarMotionModelSupport(item.model).tier !== 'unavailable'
        }
        loginReturnTo={loginReturnTo ?? createReturnTo ?? pathname}
        modelType="image"
        open={isPaintingModelPickerOpen}
        onAddProvider={handlePaintingModelAddProvider}
        onClose={closePaintingModelPicker}
        onSelect={handlePaintingModelSelect}
        selectedModelId={defaultPaintingModelId}
        title={t('settings.model.painting.title')}
      />
      <OptionPickerBottomSheet
        onClose={closeModePicker}
        onValueChange={handleModeSelect}
        open={isModePickerOpen}
        options={[
          {
            description: t('agent.mode.standard.description'),
            label: t('agent.mode.standard.label'),
            value: 'standard',
          },
          {
            description: t('agent.mode.minimal.description'),
            label: t('agent.mode.minimal.label'),
            value: 'minimal',
          },
          {
            description: t('agent.mode.pure.description'),
            label: t('agent.mode.pure.label'),
            value: 'pure',
          },
        ]}
        selectedValue={form.mode}
        size="compact"
        title={t('agent.mode.title')}
      />
      <OptionPickerBottomSheet
        helperText={t('agent.toolApproval.footer')}
        onClose={closeToolApprovalModePicker}
        onValueChange={handleToolApprovalModeSelect}
        open={isToolApprovalModePickerOpen}
        options={[
          {
            description: t('agent.toolApproval.mode.default.description'),
            label: t('agent.toolApproval.mode.default.label'),
            value: 'default',
          },
          {
            description: t('agent.toolApproval.mode.auto.description'),
            label: t('agent.toolApproval.mode.auto.label'),
            value: 'auto',
          },
        ]}
        selectedValue={form.toolApprovalMode}
        size="compact"
        title={t('agent.toolApproval.title')}
      />
      {form.mode === 'standard' ? (
        <OptionPickerBottomSheet
          helperText={
            sshProfiles.error
              ? t('ssh.loadFailed')
              : sshProfiles.isLoading
                ? t('ssh.loading')
                : undefined
          }
          onClose={() => setIsDefaultSshPickerOpen(false)}
          onValueChange={(value) => updateForm('defaultSshProfileId', value || null)}
          open={isDefaultSshPickerOpen}
          options={[
            { label: t('agent.form.defaultSshNone'), value: '' },
            ...(sshProfiles.data ?? [])
              .filter((profile) => profile.isEnabled && profile.fingerprint)
              .map((profile) => ({
                description: formatSshTarget(profile, t),
                label: profile.name,
                value: profile.id,
              })),
          ]}
          selectedValue={form.defaultSshProfileId ?? ''}
          size="large"
          title={t('agent.form.defaultSsh')}
        />
      ) : null}
      {form.mode === 'standard' ? (
        <FileWorkspaceFolderSheet
          allowFilePreview={presentation.presentation !== 'sheet'}
          error={workspaceFolders.error}
          folders={workspaceFolders.data ?? EMPTY_FOLDERS}
          isLoading={workspaceFolders.isLoading}
          isUnavailable={isDefaultFolderUnavailable}
          onClose={closeWorkspacePicker}
          onOpenPreview={closeWorkspacePicker}
          onRetry={retryWorkspaceFolders}
          onSelect={handleWorkspaceFolderSelect}
          open={isWorkspacePickerOpen}
          selectedFolderId={defaultFolderId}
          title={t('agent.form.defaultWorkspaceFolder')}
        />
      ) : null}
    </>
  );

  return (
    <AgentEditorFrame
      presentation={presentation}
      rightActions={isEditing || template ? undefined : saveActions}
      title={title}
    >
      {content}
    </AgentEditorFrame>
  );
}
