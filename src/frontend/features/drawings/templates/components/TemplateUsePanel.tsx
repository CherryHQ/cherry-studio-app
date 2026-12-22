import ImageIcon from '@cherrystudio/app-icons/icons/image';
import { Button, Gallery, ParameterTrigger, useToast } from '@cherrystudio/ui/components';
import { PageContainer, ContentStack, Inline, avatarMetrics } from '@cherrystudio/ui/layout';
import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { KeyboardController } from 'react-native-keyboard-controller';

import { useOpenProviderSetup } from '@/frontend/appShell/navigation';
import { useComposerActions, useComposerAttachments } from '@/frontend/components/Composer';
import {
  createPhotoAttachmentDraft,
  hasImportingComposerAttachments,
  isComposerAttachmentReady,
} from '@/frontend/components/Composer/utils/composerAttachments';
import { ModelPickerDrawer, ModelPickerIcon } from '@/frontend/components/ModelPicker';
import {
  imageParamSummary,
  paintingInputIssueLabel,
  PaintingSettingsBottomSheet,
} from '@/frontend/components/PaintingInput';
import { getImageParamFields } from '@/shared/utils/imageGenerationParams';
import { PaintingGenerationError } from '@/shared/utils/paintingGenerationStrategy';

import {
  materializePaintingTemplatePrompt,
  type PaintingTemplate,
} from '../../utils/paintingTemplates';
import { useTemplateGeneration } from '../hooks/useTemplateGeneration';

/**
 * The template's own variables as editable fields, a photo for its subject,
 * and the model that will draw it. Blank fields fall back to the template.
 */
export function TemplateUsePanel({ template }: { template: PaintingTemplate }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const attachments = useComposerAttachments();
  const { addAttachments, clearAttachments } = useComposerActions();
  const { input, modelItem, selectedModelId, selectModel } = useTemplateGeneration(template);
  const openProviderSetup = useOpenProviderSetup('/drawings');
  const [values, setValues] = useState(() => template.slots.map((slot) => slot.defaultValue));
  const [customPrompt, setCustomPrompt] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [isModelPickerOpen, setIsModelPickerOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [reopenSettingsAfterModelPick, setReopenSettingsAfterModelPick] = useState(false);
  const photo = attachments[0];
  const photoSlotIndex = template.photo?.slotIndex;
  const materializedPrompt = materializePaintingTemplatePrompt(template, values, {
    hasPhoto: Boolean(photo),
  });
  const effectivePrompt = customPrompt ?? materializedPrompt;
  const paramFields = getImageParamFields(input.resolvedMode, input.paramValues);
  const settingsSummary = imageParamSummary(t, paramFields, input.paramValues);
  const canGenerate =
    !isSending &&
    !hasImportingComposerAttachments(attachments) &&
    (!template.photo?.isRequired || Boolean(photo));

  const pickPhoto = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      preferredAssetRepresentationMode:
        ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
      quality: 1,
    });
    const asset = result.canceled ? undefined : result.assets[0];
    if (!asset) return;
    const draft = createPhotoAttachmentDraft({
      fileName: asset.fileName ?? undefined,
      id: asset.assetId ?? asset.uri,
      uri: asset.uri,
    });
    // One photo stands in for the subject; choosing again replaces it.
    clearAttachments();
    addAttachments([
      {
        ...draft,
        mediaType: asset.mimeType ?? draft.mediaType,
        size: asset.fileSize ?? draft.size,
      },
    ]);
    setCustomPrompt(null);
  };
  const generate = async () => {
    void KeyboardController.dismiss();
    const images = attachments.filter(isComposerAttachmentReady);
    setIsSending(true);
    try {
      await input.send({
        attachments: images,
        text: effectivePrompt,
      });
    } catch (error) {
      setIsSending(false);
      toast.show({
        label:
          error instanceof PaintingGenerationError
            ? paintingInputIssueLabel(t, error.issue)
            : t('painting.input.generateFailed'),
        variant: 'danger',
      });
    }
  };
  const photoValue = photo ? (
    <Gallery.Form.Photo
      label={t('painting.templates.myPhoto')}
      removeLabel={t('painting.templates.removePhoto')}
      uri={photo.uri}
      onRemove={() => {
        clearAttachments();
        setCustomPrompt(null);
      }}
    />
  ) : null;
  const photoButton = (
    <Button
      accessibilityLabel={t('painting.templates.usePhoto')}
      icon={<ImageIcon />}
      onPress={() => void pickPhoto()}
      size="xs"
      testID="painting-template-use-photo"
      variant="secondary"
    >
      <Button.Label>{t('painting.templates.usePhoto')}</Button.Label>
    </Button>
  );

  return (
    <PageContainer flex gutter="none" maxWidth="reading">
      <Gallery.Form
        actions={
          <>
            <Inline gap="compact">
              <Gallery.Form.Choice
                label={t('settings.model.painting.title')}
                value={modelItem?.model.name}
                icon={
                  modelItem ? (
                    <ModelPickerIcon
                      model={modelItem.model}
                      provider={modelItem.provider}
                      size={avatarMetrics.control}
                    />
                  ) : undefined
                }
                onPress={() => setIsModelPickerOpen(true)}
                testID="painting-template-model"
              />
              {input.resolvedMode && paramFields.length > 0 ? (
                <ParameterTrigger
                  variant="panel"
                  accessibilityLabel={
                    settingsSummary
                      ? `${t('painting.settings.open')}: ${settingsSummary}`
                      : t('painting.settings.open')
                  }
                  summary={settingsSummary}
                  invalid={!input.isParamDraftValid}
                  onPress={() => setIsSettingsOpen(true)}
                  testID="painting-template-settings"
                  invalidTestID="painting-template-settings-invalid"
                />
              ) : null}
            </Inline>
            <Button
              disabled={!canGenerate}
              loading={isSending}
              onPress={() => void generate()}
              shape="pill"
              size="lg"
              testID="painting-template-generate"
            >
              <Button.Label>{t('painting.templates.generate')}</Button.Label>
            </Button>
          </>
        }
      >
        {template.photo?.isRequired ? (
          <Gallery.Form.Row isFirst label={t('painting.templates.photo')}>
            {photo ? (
              photoValue
            ) : (
              <ContentStack align="start" size="fill">
                {photoButton}
              </ContentStack>
            )}
          </Gallery.Form.Row>
        ) : null}
        {template.slots.map((slot) => (
          <Gallery.Form.Row
            isFirst={slot.position === 0 && !template.photo?.isRequired}
            key={slot.position}
            label={slot.label}
          >
            {slot.position === photoSlotIndex && photo ? (
              photoValue
            ) : (
              <>
                <Gallery.Form.Field
                  accessibilityLabel={
                    slot.label ?? t('painting.templates.slot', { number: slot.position + 1 })
                  }
                  onChangeText={(text) => {
                    setValues((current) =>
                      current.map((value, position) => (position === slot.position ? text : value)),
                    );
                    setCustomPrompt(null);
                  }}
                  placeholder={slot.defaultValue}
                  testID={`painting-template-slot-${slot.position}`}
                  value={values[slot.position]}
                />
                {slot.position === photoSlotIndex ? photoButton : null}
              </>
            )}
          </Gallery.Form.Row>
        ))}
        <Gallery.Form.Preview
          label={t('painting.templates.promptPreview')}
          value={effectivePrompt}
          onChangeText={setCustomPrompt}
          onReset={customPrompt !== null ? () => setCustomPrompt(null) : undefined}
          resetLabel={t('painting.settings.reset')}
          inputTestID="painting-template-prompt-input"
          toggleTestID="painting-template-prompt-toggle"
          resetTestID="painting-template-prompt-reset"
        />
      </Gallery.Form>
      {isSettingsOpen ? (
        <PaintingSettingsBottomSheet
          model={{
            icon: modelItem ? (
              <ModelPickerIcon
                model={modelItem.model}
                provider={modelItem.provider}
                size={avatarMetrics.option}
              />
            ) : undefined,
            label: modelItem?.model.name ?? t('settings.model.painting.title'),
            onPress: () => {
              setReopenSettingsAfterModelPick(true);
              setIsSettingsOpen(false);
              setIsModelPickerOpen(true);
            },
            providerName: modelItem?.provider?.name,
          }}
          onDismiss={() => setIsSettingsOpen(false)}
          onReset={input.resetParams}
          onValueChange={input.setParamValue}
          resolvedMode={input.resolvedMode}
          values={input.paramValues}
        />
      ) : null}
      <ModelPickerDrawer
        modelType="image"
        onAddProvider={() => {
          setReopenSettingsAfterModelPick(false);
          setIsModelPickerOpen(false);
          openProviderSetup();
        }}
        onClose={() => {
          setIsModelPickerOpen(false);
          if (reopenSettingsAfterModelPick) {
            setReopenSettingsAfterModelPick(false);
            setIsSettingsOpen(true);
          }
        }}
        onSelect={(item) => {
          selectModel(item.modelId);
          setIsModelPickerOpen(false);
          if (reopenSettingsAfterModelPick) {
            setReopenSettingsAfterModelPick(false);
            setIsSettingsOpen(true);
          }
        }}
        open={isModelPickerOpen}
        selectedModelId={selectedModelId}
        title={t('settings.model.painting.title')}
      />
    </PageContainer>
  );
}
