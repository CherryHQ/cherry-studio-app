import Settings2Icon from '@cherrystudio/app-icons/icons/settings-2';
import { type ImageGenerationMode, type ParamValues } from '@cherrystudio/provider-registry';
import {
  Button,
  Composer,
  type ComposerInputProps,
  useComposerExpansion,
} from '@cherrystudio/ui/components';
import { type ReactNode, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';

import { useOpenProviderSetup } from '@/frontend/appShell/navigation';
import {
  ComposerAttachmentStrip,
  ComposerField,
  ComposerMenu,
  ComposerModelPill,
  ComposerSurface,
  useComposerPresentationActions,
} from '@/frontend/components/Composer';
import type { ComposerAttachmentReady } from '@/frontend/components/Composer/utils/composerAttachments';
import {
  ModelPickerDrawer,
  ModelPickerIcon,
  useModelPickerData,
  type ModelPickerModelItem,
} from '@/frontend/components/ModelPicker';
import { usePreference } from '@/frontend/data/hooks';
import { isUniqueModelId, type UniqueModelId } from '@/shared/data/types/model';
import type { Painting } from '@/shared/data/types/painting';
import { getImageParamFields, type ImageParamDraft } from '@/shared/utils/imageGenerationParams';
import { PaintingGenerationError } from '@/shared/utils/paintingGenerationStrategy';

import { imageParamSummary } from './imageGenerationLabels';
import { paintingInputIssueLabel } from './paintingInputFeedback';
import { usePaintingInputSession } from './PaintingInputProvider';
import { PaintingRatioShortcuts } from './PaintingRatioShortcuts';
import { PaintingReferencePicker } from './PaintingReferencePicker';
import { PaintingSettingsBottomSheet } from './PaintingSettingsBottomSheet';
import { PaintingWorkspaceEditor } from './PaintingWorkspaceEditor';
import { usePaintingInput } from './usePaintingInput';

export type PaintingInputSubmission = {
  attachments: readonly ComposerAttachmentReady[];
  mode: ImageGenerationMode;
  modelId: UniqueModelId;
  modelName: string;
  paramValues: ParamValues;
  prompt: string;
  /** Human editing brief for the current transcript; the model receives `prompt`. */
  displayPrompt?: string;
};

export type PaintingPromptPreparation = (
  text: string,
  images: readonly ComposerAttachmentReady[],
) => string | { prompt: string; displayPrompt: string };

type PaintingModelSelection = {
  modelId: UniqueModelId | null;
  onSelect: (modelId: UniqueModelId) => void;
  providerSetupReturnTo: string;
};

type PaintingInputProps = {
  /** Chat presentation only: context the prompt carries, shown above everything else. */
  accessory?: ReactNode;
  /** Question editing keeps the original attachments, so none may be added. */
  attachmentsEnabled?: boolean;
  canSend?: boolean;
  dismissKeyboardOnSend?: boolean;
  /** Workspace presentation only: banner shown above the composer (e.g., retry edit mode). */
  headerBanner?: ReactNode;
  initialParamValues?: ImageParamDraft;
  /** Chat presentation only: caller-owned media and conversation actions. */
  menu?: ReactNode;
  modelSelection?: PaintingModelSelection;
  onCancel: () => void;
  onLinkPress?: ComposerInputProps['onLinkPress'];
  onGenerate: (input: PaintingInputSubmission) => Promise<unknown>;
  preparePrompt?: PaintingPromptPreparation;
  onSubmissionSettled?: () => void;
  placeholder?: string;
  painting?: Painting;
  status: 'idle' | 'generating';
};

export function PaintingInput(props: PaintingInputProps) {
  return <PaintingInputControls {...props} presentation="chat" />;
}

export function PaintingWorkspaceInput(
  props: PaintingInputProps & { onRatioChange: (ratio: string) => void },
) {
  return <PaintingInputControls {...props} presentation="workspace" />;
}

function PaintingInputControls({
  accessory,
  attachmentsEnabled = true,
  canSend,
  dismissKeyboardOnSend,
  headerBanner,
  initialParamValues,
  menu,
  modelSelection,
  onCancel,
  onGenerate,
  onLinkPress,
  onRatioChange,
  preparePrompt,
  onSubmissionSettled,
  placeholder,
  painting,
  status,
  presentation,
}: PaintingInputProps & {
  presentation: 'chat' | 'workspace';
  onRatioChange?: (ratio: string) => void;
}) {
  const { t } = useTranslation();
  const [defaultPaintingModelId] = usePreference('feature.paintings.default_model_id');
  const initialModelId =
    painting?.modelId && isUniqueModelId(painting.modelId)
      ? painting.modelId
      : isUniqueModelId(defaultPaintingModelId)
        ? defaultPaintingModelId
        : null;
  const { localModelId, selectLocalModel } = usePaintingInputSession();
  const selectedModelId = modelSelection
    ? modelSelection.modelId
    : (localModelId ?? initialModelId);
  const [isModelPickerOpen, setIsModelPickerOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [reopenSettingsAfterModelPick, setReopenSettingsAfterModelPick] = useState(false);
  const modelPickerData = useModelPickerData({ modelType: modelSelection ? 'all' : 'image' });
  const selectedModelItem = modelPickerData.getModelItem(selectedModelId);
  const selectedModel = selectedModelItem?.model;
  const input = usePaintingInput({
    model: selectedModel,
    initialParamValues: selectedModelId === initialModelId ? initialParamValues : undefined,
    onGenerate,
    preparePrompt,
    onSubmissionSettled,
    attachmentsEnabled,
  });
  const { reference, strategy } = input;
  const openProviderSetup = useOpenProviderSetup(
    modelSelection?.providerSetupReturnTo ??
      (painting ? `/paintings?paintingId=${encodeURIComponent(painting.id)}` : '/paintings'),
  );
  const { runInputReplacement } = useComposerPresentationActions();
  const isReferenceVisible = !input.isSubmitting && status === 'idle' && canSend !== false;
  const visibleAttachments = isReferenceVisible
    ? input.attachments
    : input.attachments.filter((item) => item.id !== input.referenceAttachment?.id);
  const paramFields = getImageParamFields(input.resolvedMode, input.paramValues);
  const settingsSummary = imageParamSummary(t, paramFields, input.paramValues);
  const modelLabel =
    selectedModel?.name ?? historicalModelLabel(painting) ?? t('settings.model.painting.title');
  const handleModelSelect = useCallback(
    (item: ModelPickerModelItem) => {
      if (modelSelection) modelSelection.onSelect(item.modelId);
      else selectLocalModel(item.modelId);
      setIsModelPickerOpen(false);
      if (reopenSettingsAfterModelPick) {
        setReopenSettingsAfterModelPick(false);
        setIsSettingsOpen(true);
      }
    },
    [modelSelection, reopenSettingsAfterModelPick, selectLocalModel],
  );
  const closeModelPicker = useCallback(() => {
    setIsModelPickerOpen(false);
    if (reopenSettingsAfterModelPick) {
      setReopenSettingsAfterModelPick(false);
      setIsSettingsOpen(true);
    }
  }, [reopenSettingsAfterModelPick]);
  const getSendErrorLabel = useCallback(
    (error: unknown) =>
      error instanceof PaintingGenerationError
        ? paintingInputIssueLabel(t, error.issue)
        : undefined,
    [t],
  );
  const modelPill = (
    <ComposerModelPill
      icon={
        selectedModel ? (
          <ModelPickerIcon model={selectedModel} provider={selectedModelItem?.provider} size={20} />
        ) : undefined
      }
      label={selectedModel?.name ?? historicalModelLabel(painting)}
      onPress={() => setIsModelPickerOpen(true)}
    />
  );
  const workspaceSettingsTrigger =
    input.resolvedMode && paramFields.length > 0 ? (
      <Pressable
        accessibilityLabel={
          settingsSummary
            ? `${t('painting.settings.open')}: ${settingsSummary}`
            : t('painting.settings.open')
        }
        accessibilityRole="button"
        className="h-8 flex-row items-center gap-1.5 rounded-full bg-secondary px-2.5 active:opacity-70"
        onPress={() => void runInputReplacement(() => setIsSettingsOpen(true))}
        testID="painting-workspace-settings-button"
      >
        <Settings2Icon className="size-3.5 shrink-0 text-foreground" />
        {settingsSummary ? (
          <Text className="max-w-28 font-medium text-foreground text-xs" numberOfLines={1}>
            {settingsSummary}
          </Text>
        ) : null}
        {!input.isParamDraftValid ? (
          <View className="size-1.5 rounded-full bg-destructive" />
        ) : null}
      </Pressable>
    ) : undefined;

  const composer = (
    <ComposerSurface
      canSend={canSend !== false && input.canSend && status === 'idle'}
      dismissKeyboardOnSend={dismissKeyboardOnSend}
      getSendErrorLabel={getSendErrorLabel}
      labels={{
        send: t('painting.input.generate'),
        sendFailed: t('painting.input.generateFailed'),
        stop: t('painting.input.stop'),
      }}
      onSend={input.send}
      onStop={onCancel}
      streaming={status === 'generating'}
    >
      {presentation === 'workspace' ? (
        <PaintingWorkspaceEditor
          attachments={visibleAttachments}
          onAttachmentRemove={input.removeAttachment}
          onAttachmentReplace={input.replaceAttachment}
          placeholder={placeholder ?? t('painting.workspace.placeholder')}
          secondaryAction={modelPill}
          trailingAction={workspaceSettingsTrigger}
        >
          <ComposerMenu media="images">
            <Composer.Menu.Item
              icon={<Settings2Icon className="size-5 text-foreground" />}
              label={t('painting.settings.title')}
              onPress={() => void runInputReplacement(() => setIsSettingsOpen(true))}
            />
          </ComposerMenu>
        </PaintingWorkspaceEditor>
      ) : (
        <>
          {accessory}
          {attachmentsEnabled &&
          isReferenceVisible &&
          reference.isPickerOpen &&
          strategy.acceptsImages ? (
            <PaintingReferencePicker reference={reference} />
          ) : null}
          {attachmentsEnabled && visibleAttachments.length > 0 ? (
            <View className="gap-2 pb-2">
              {isReferenceVisible && input.referenceAttachment ? (
                <View className="flex-row flex-wrap items-center justify-between gap-2">
                  <Text className="text-sm text-muted-foreground">
                    {t('painting.input.editReference')}
                  </Text>
                  {reference.images.length > 1 ? (
                    <Button onPress={reference.choose} size="sm" variant="ghost">
                      <Button.Label>{t('painting.input.changeReference')}</Button.Label>
                    </Button>
                  ) : null}
                </View>
              ) : null}
              <ComposerAttachmentStrip
                attachments={visibleAttachments}
                onAttachmentRemove={input.removeAttachment}
                onAttachmentReplace={input.replaceAttachment}
              />
            </View>
          ) : null}
          <ComposerField onLinkPress={onLinkPress} placeholder={t('painting.input.placeholder')} />
          <Composer.Toolbar>
            {menu ?? (attachmentsEnabled ? <ComposerMenu media="images" /> : null)}
            {input.resolvedMode && paramFields.length > 0 ? (
              <Composer.Action
                accessibilityLabel={
                  settingsSummary
                    ? `${t('painting.settings.open')}: ${settingsSummary}`
                    : t('painting.settings.open')
                }
                onPress={() => void runInputReplacement(() => setIsSettingsOpen(true))}
                testID="painting-input-settings-button"
              >
                <Settings2Icon className="size-4 text-foreground" />
              </Composer.Action>
            ) : null}
            {modelPill}
            <Composer.Send />
          </Composer.Toolbar>
        </>
      )}
    </ComposerSurface>
  );
  return (
    <>
      {presentation === 'workspace' ? (
        <>
          <PaintingRatioShortcuts
            mode={input.resolvedMode}
            onSelect={(choice) => {
              for (const [key, value] of Object.entries(choice.paramValues)) {
                input.setParamValue(key, value);
              }
              onRatioChange?.(choice.ratio);
            }}
            values={input.paramValues}
            visible={isReferenceVisible && input.attachments.length > 0}
          />
          {headerBanner ? <WorkspaceHeaderBanner banner={headerBanner} /> : null}
        </>
      ) : null}
      {composer}
      {isSettingsOpen ? (
        <PaintingSettingsBottomSheet
          model={
            presentation === 'workspace'
              ? {
                  icon: selectedModel ? (
                    <ModelPickerIcon
                      model={selectedModel}
                      provider={selectedModelItem?.provider}
                      size={24}
                    />
                  ) : undefined,
                  label: modelLabel,
                  onPress: () => {
                    setReopenSettingsAfterModelPick(true);
                    setIsSettingsOpen(false);
                    setIsModelPickerOpen(true);
                  },
                  providerName: selectedModelItem?.provider?.name,
                }
              : undefined
          }
          onDismiss={() => setIsSettingsOpen(false)}
          onReset={input.resetParams}
          onValueChange={input.setParamValue}
          resolvedMode={input.resolvedMode}
          values={input.paramValues}
        />
      ) : null}
      <ModelPickerDrawer
        modelType={modelSelection ? 'all' : 'image'}
        open={isModelPickerOpen}
        onAddProvider={() => {
          setReopenSettingsAfterModelPick(false);
          setIsModelPickerOpen(false);
          openProviderSetup();
        }}
        onClose={closeModelPicker}
        onSelect={handleModelSelect}
        selectedModelId={selectedModelId}
        title={modelSelection ? undefined : t('settings.model.painting.title')}
      />
    </>
  );
}

function WorkspaceHeaderBanner({ banner }: { banner: ReactNode }) {
  const isEditorPresented = useComposerExpansion()?.state.isPresented ?? false;
  return (
    <Composer.ExpansionMeasure>
      {!isEditorPresented ? <View className="pb-2">{banner}</View> : null}
    </Composer.ExpansionMeasure>
  );
}

function historicalModelLabel(painting: Painting | undefined): string | undefined {
  if (!painting?.modelId) return undefined;
  const separator = painting.modelId.indexOf('::');
  return separator >= 0 ? painting.modelId.slice(separator + 2) : painting.modelId;
}
