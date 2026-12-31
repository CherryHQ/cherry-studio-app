import Settings2Icon from '@cherrystudio/app-icons/icons/settings-2';
import {
  Button,
  Composer,
  type ComposerInputProps,
  Typography,
  useParameterToolbar,
  Glyph,
  AttachmentTray,
} from '@cherrystudio/ui/components';
import { Inline, avatarMetrics } from '@cherrystudio/ui/layout';
import { type ReactNode, useCallback, useState } from 'react';

import { useOpenProviderSetup } from '@/frontend/appShell/navigation';
import { destinations } from '@/frontend/appShell/navigation/destinations';
import {
  ComposerAttachmentStrip,
  ComposerField,
  ComposerMenu,
  ComposerModelPill,
  ComposerSurface,
  useComposerPresentationActions,
} from '@/frontend/components/Composer';
import {
  ModelPickerDrawer,
  ModelPickerIcon,
  useModelPickerData,
  type ModelPickerModelItem,
} from '@/frontend/components/ModelPicker';
import { usePreference } from '@/frontend/data/hooks';
import { useI18n } from '@/frontend/i18n';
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
import type { PaintingInputSubmission, PaintingPromptPreparation } from './types';
import { usePaintingInput } from './usePaintingInput';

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
  modelSelection?: PaintingModelSelection;
  providerSetupReturnTo?: string;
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
  providerSetupReturnTo,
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
  const { t } = useI18n();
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
  const modelPickerData = useModelPickerData({ purpose: modelSelection ? 'chat' : 'painting' });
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
      providerSetupReturnTo ??
      destinations.paintingReturn(painting?.id),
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
    <ModelPickerIcon
      model={selectedModel}
      provider={selectedModelItem?.provider}
      size={avatarMetrics.control}
    />
  ) : undefined;
  const hasSettings = Boolean(
    strategy.canUpscale || (input.resolvedMode && paramFields.length > 0),
  );
  const openSettings = () => void runInputReplacement(() => setIsSettingsOpen(true));
  const renderActions = useParameterToolbar({
    label: measuredModelLabel,
    settings: hasSettings
      ? {
          accessibilityLabel: settingsLabel,
          summary: settingsSummary,
          active: isUpscale,
          invalid: !input.isParamDraftValid,
          onPress: openSettings,
          testID: 'painting-workspace-settings-button',
        }
      : undefined,
    renderChoice: ({ hideLabel, renderLabel }) => (
      <ComposerModelPill
        disabled={isModelSelectionDisabled}
        hideLabel={hideLabel}
        icon={modelIcon}
        label={selectedModelLabel}
        onPress={openModelPicker}
        renderLabel={renderLabel}
      />
    ),
  });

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
          renderActions={renderActions}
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
            <AttachmentTray.Group>
              {isReferenceVisible && input.referenceAttachment ? (
                <Inline gap="compact" justify="between" wrap>
                  <Typography.Description>
                    {isUpscale ? t('painting.mode.upscale') : t('painting.input.editReference')}
                  </Typography.Description>
                  {reference.images.length > 1 ? (
                    <Button onPress={reference.choose} size="sm" variant="ghost">
                      <Button.Label>{t('painting.input.changeReference')}</Button.Label>
                    </Button>
                  ) : null}
                </Inline>
              ) : null}
              <ComposerAttachmentStrip
                attachments={visibleAttachments}
                onAttachmentRemove={input.removeAttachment}
                onAttachmentReplace={input.replaceAttachment}
              />
            </AttachmentTray.Group>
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
                <Glyph icon={Settings2Icon} />
                {!input.isParamDraftValid ? (
                  <Composer.ActionDot tone="error" testID="painting-input-settings-invalid" />
                ) : isUpscale ? (
                  <Composer.ActionDot tone="active" testID="painting-input-settings-active" />
                ) : null}
              </Composer.Action>
            ) : null}
            <ComposerModelPill
              disabled={isModelSelectionDisabled}
              icon={modelIcon}
              label={selectedModel?.name ?? historicalModelLabel(painting)}
              onPress={openModelPicker}
            />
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
          {headerBanner ? (
            <Composer.HeaderAccessory>{headerBanner}</Composer.HeaderAccessory>
          ) : null}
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
                      size={avatarMetrics.option}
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
        purpose={modelSelection ? 'chat' : 'painting'}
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

function historicalModelLabel(painting: Painting | undefined): string | undefined {
  if (!painting?.modelId) return undefined;
  const separator = painting.modelId.indexOf('::');
  return separator >= 0 ? painting.modelId.slice(separator + 2) : painting.modelId;
}

export { PaintingInputProvider, usePaintingInputSession } from './PaintingInputProvider';
export { PaintingSettingsBottomSheet } from './PaintingSettingsBottomSheet';
export {
  formatImageParamDisplay,
  imageParamLabel,
  imageParamOptionLabel,
  imageParamSummary,
} from './imageGenerationLabels';
export { paintingInputIssueLabel } from './paintingInputFeedback';
export { createPaintingOutputAttachmentDraft } from './paintingOutputAttachment';
export { usePaintingInput } from './usePaintingInput';
export { type PaintingInputResult } from './usePaintingReference';
export { usePaintingFocusReference } from './usePaintingFocusReference';
export type { PaintingInputSubmission, PaintingPromptPreparation } from './types';
