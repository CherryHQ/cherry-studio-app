import Settings2Icon from '@cherrystudio/app-icons/icons/settings-2';
import { type ImageGenerationMode, type ParamValues } from '@cherrystudio/provider-registry';
import {
  Button,
  Composer,
  type ComposerInputProps,
  useComposerExpansion,
} from '@cherrystudio/ui/components';
import MaskedView from '@react-native-masked-view/masked-view';
import { LinearGradient } from 'expo-linear-gradient';
import { type ReactNode, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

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
import { useThemeColor } from '@/frontend/hooks/useThemeColor';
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
  disabled?: boolean;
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
  trailingAction?: ReactNode;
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
  trailingAction,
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
  const { isSettingsOpen, localModelId, selectLocalModel, setExplicitMode, setIsSettingsOpen } =
    usePaintingInputSession();
  const selectedModelId = modelSelection
    ? modelSelection.modelId
    : (localModelId ?? initialModelId);
  const [isModelPickerOpen, setIsModelPickerOpen] = useState(false);
  const isModelSelectionDisabled = modelSelection?.disabled;
  if (isModelSelectionDisabled && isModelPickerOpen) setIsModelPickerOpen(false);
  const openModelPicker = useCallback(() => {
    if (!isModelSelectionDisabled) setIsModelPickerOpen(true);
  }, [isModelSelectionDisabled]);
  const [reopenSettingsAfterModelPick, setReopenSettingsAfterModelPick] = useState(false);
  const [modelMeasurement, setModelMeasurement] = useState<LabelMeasurement>();
  const [settingsMeasurement, setSettingsMeasurement] = useState<LabelMeasurement>();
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
  const isUpscale = input.isUpscale;
  const paramFields = getImageParamFields(input.resolvedMode, input.paramValues);
  const paramSummary = imageParamSummary(t, paramFields, input.paramValues);
  const settingsSummary = isUpscale
    ? paramSummary
      ? `${t('painting.mode.upscale')} · ${paramSummary}`
      : t('painting.mode.upscale')
    : paramSummary;
  const selectedModelLabel = selectedModel?.name ?? historicalModelLabel(painting);
  const measuredModelLabel = selectedModelLabel ?? t('chat.model.select');
  const modelLabel = selectedModelLabel ?? t('settings.model.painting.title');
  const modelTextWidth =
    modelMeasurement?.label === measuredModelLabel ? modelMeasurement.width : 0;
  const summaryWidth =
    settingsMeasurement?.label === settingsSummary ? (settingsMeasurement?.width ?? 0) : 0;
  const settingsLabel = settingsSummary
    ? `${t('painting.settings.open')}: ${settingsSummary}`
    : t('painting.settings.open');
  const handleModelSelect = useCallback(
    (item: ModelPickerModelItem) => {
      if (modelSelection?.disabled) return;
      if (modelSelection) modelSelection.onSelect(item.modelId);
      else selectLocalModel(item.modelId);
      setIsModelPickerOpen(false);
      if (reopenSettingsAfterModelPick) {
        setReopenSettingsAfterModelPick(false);
        setIsSettingsOpen(true);
      }
    },
    [modelSelection, reopenSettingsAfterModelPick, selectLocalModel, setIsSettingsOpen],
  );
  const closeModelPicker = useCallback(() => {
    setIsModelPickerOpen(false);
    if (reopenSettingsAfterModelPick) {
      setReopenSettingsAfterModelPick(false);
      setIsSettingsOpen(true);
    }
  }, [reopenSettingsAfterModelPick, setIsSettingsOpen]);
  const getSendErrorLabel = useCallback(
    (error: unknown) =>
      error instanceof PaintingGenerationError
        ? paintingInputIssueLabel(t, error.issue)
        : undefined,
    [t],
  );
  const modelIcon = selectedModel ? (
    <ModelPickerIcon model={selectedModel} provider={selectedModelItem?.provider} size={20} />
  ) : undefined;
  const hasSettings = Boolean(
    strategy.canUpscale || (input.resolvedMode && paramFields.length > 0),
  );
  const openSettings = () => void runInputReplacement(() => setIsSettingsOpen(true));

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
          placeholder={
            isUpscale
              ? t('painting.input.upscalePlaceholder')
              : (placeholder ?? t('painting.workspace.placeholder'))
          }
          renderActions={({ active, toolbarWidth }) => {
            // Two 32pt actions and up to three 8pt gaps frame the model and settings.
            const fixedWidth = hasSettings ? 88 : 80;
            // Allow for the model pill's icon, padding, gaps and optional lock mark.
            const preferredModelWidth = Math.max(72, Math.ceil(modelTextWidth) + 68);
            const wideSettingsWidth = Math.ceil(summaryWidth) + (input.isParamDraftValid ? 42 : 54);
            const showSummary =
              active &&
              modelTextWidth > 0 &&
              summaryWidth > 0 &&
              toolbarWidth >= fixedWidth + preferredModelWidth + wideSettingsWidth;
            const availableModelWidth =
              toolbarWidth -
              fixedWidth -
              (hasSettings ? (showSummary ? wideSettingsWidth : 32) : 0);
            return {
              secondaryAction: (
                <>
                  <ComposerModelPill
                    disabled={isModelSelectionDisabled}
                    hideLabel={active && toolbarWidth > 0 && availableModelWidth < 72}
                    icon={modelIcon}
                    label={selectedModelLabel}
                    onPress={openModelPicker}
                    renderLabel={(label) => (
                      <FadingModelLabel label={label} naturalWidth={modelTextWidth} />
                    )}
                  />
                  <ToolbarLabelMeasure
                    label={measuredModelLabel}
                    onMeasure={setModelMeasurement}
                    textClassName={MODEL_LABEL_CLASS}
                  />
                </>
              ),
              trailingAction: hasSettings ? (
                <Pressable
                  accessibilityLabel={settingsLabel}
                  accessibilityRole="button"
                  className={
                    showSummary
                      ? 'h-8 shrink-0 flex-row items-center gap-1.5 rounded-full bg-secondary px-2.5 active:opacity-70'
                      : 'size-8 shrink-0 items-center justify-center rounded-full bg-secondary active:opacity-70'
                  }
                  hitSlop={6}
                  onPress={openSettings}
                  testID="painting-workspace-settings-button"
                >
                  <Settings2Icon className="size-3.5 shrink-0 text-foreground" />
                  {showSummary ? (
                    <Text className={SETTINGS_LABEL_CLASS}>{settingsSummary}</Text>
                  ) : null}
                  {settingsSummary ? (
                    <ToolbarLabelMeasure
                      label={settingsSummary}
                      onMeasure={setSettingsMeasurement}
                      textClassName={SETTINGS_LABEL_CLASS}
                    />
                  ) : null}
                  {!input.isParamDraftValid ? (
                    <View
                      className={
                        showSummary
                          ? 'size-1.5 shrink-0 rounded-full bg-destructive'
                          : 'absolute end-1.5 top-1.5 size-1.5 rounded-full bg-destructive'
                      }
                    />
                  ) : isUpscale && !showSummary ? (
                    <View className="absolute end-1.5 top-1.5 size-1.5 rounded-full bg-primary" />
                  ) : null}
                </Pressable>
              ) : undefined,
            };
          }}
        >
          <ComposerMenu media="images" />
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
                    {isUpscale ? t('painting.mode.upscale') : t('painting.input.editReference')}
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
          <ComposerField
            onLinkPress={onLinkPress}
            placeholder={
              isUpscale ? t('painting.input.upscalePlaceholder') : t('painting.input.placeholder')
            }
          />
          <Composer.Toolbar>
            {menu ?? (attachmentsEnabled ? <ComposerMenu media="images" /> : null)}
            {hasSettings ? (
              <Composer.Action
                accessibilityLabel={settingsLabel}
                onPress={openSettings}
                testID="painting-input-settings-button"
              >
                <Settings2Icon className="size-4 text-foreground" />
                {!input.isParamDraftValid ? (
                  <View
                    className="absolute end-1.5 top-1.5 size-1.5 rounded-full bg-destructive"
                    testID="painting-input-settings-invalid"
                  />
                ) : isUpscale ? (
                  <View
                    className="absolute end-1.5 top-1.5 size-1.5 rounded-full bg-primary"
                    testID="painting-input-settings-active"
                  />
                ) : null}
              </Composer.Action>
            ) : null}
            <ComposerModelPill
              disabled={isModelSelectionDisabled}
              icon={modelIcon}
              label={selectedModel?.name ?? historicalModelLabel(painting)}
              onPress={openModelPicker}
            />
            {trailingAction}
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
            visible={isReferenceVisible && input.attachments.length > 0 && !isUpscale}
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
                    if (isModelSelectionDisabled) return;
                    setReopenSettingsAfterModelPick(true);
                    setIsSettingsOpen(false);
                    openModelPicker();
                  },
                  providerName: selectedModelItem?.provider?.name,
                }
              : undefined
          }
          modeSwitch={
            strategy.canUpscale
              ? {
                  onChange: (nextMode) =>
                    setExplicitMode(nextMode === 'upscale' ? 'upscale' : undefined),
                  value: isUpscale ? 'upscale' : 'default',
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
        open={!isModelSelectionDisabled && isModelPickerOpen}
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

const MODEL_LABEL_CLASS = 'font-semibold text-foreground text-sm';
const SETTINGS_LABEL_CLASS = 'font-medium text-foreground text-xs';

type LabelMeasurement = { label: string; width: number };

function ToolbarLabelMeasure({
  label,
  onMeasure,
  textClassName,
}: {
  label: string;
  onMeasure: (measurement: LabelMeasurement) => void;
  textClassName: string;
}) {
  return (
    <View
      accessibilityElementsHidden
      className="absolute start-0 top-0 flex-row opacity-0"
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={styles.measureBox}
    >
      <Text
        className={textClassName}
        numberOfLines={1}
        onLayout={(event) => onMeasure({ label, width: event.nativeEvent.layout.width })}
      >
        {label}
      </Text>
    </View>
  );
}

function FadingModelLabel({ label, naturalWidth }: { label: string; naturalWidth: number }) {
  const foreground = useThemeColor('foreground');
  const [{ width, height }, setTextBox] = useState({ width: 0, height: 0 });
  const shouldFade = width > 0 && height > 0 && naturalWidth > width + 1;

  return (
    <View
      className="min-w-0 shrink overflow-hidden"
      onLayout={({ nativeEvent: { layout } }) => {
        setTextBox((current) =>
          current.width === layout.width && current.height === layout.height
            ? current
            : { width: layout.width, height: layout.height },
        );
      }}
      style={naturalWidth > 0 ? { width: naturalWidth } : undefined}
    >
      {shouldFade ? (
        <MaskedView
          maskElement={
            <LinearGradient
              colors={[foreground, foreground, 'transparent']}
              end={{ x: 1, y: 0.5 }}
              locations={[0, Math.max(0, 1 - 16 / width), 1]}
              start={{ x: 0, y: 0.5 }}
              style={StyleSheet.absoluteFill}
            />
          }
          style={{ height, width }}
        >
          <Text
            className={MODEL_LABEL_CLASS}
            ellipsizeMode="clip"
            numberOfLines={1}
            style={{ width: naturalWidth }}
          >
            {label}
          </Text>
        </MaskedView>
      ) : (
        <Text className={MODEL_LABEL_CLASS} ellipsizeMode="clip" numberOfLines={1}>
          {label}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  measureBox: { width: 1000 },
});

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
