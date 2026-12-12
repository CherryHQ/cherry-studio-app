import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import ImageIcon from '@cherrystudio/app-icons/icons/image';
import Settings2Icon from '@cherrystudio/app-icons/icons/settings-2';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { Button, Image, Input, useToast } from '@cherrystudio/ui/components';
import { PageContainer } from '@cherrystudio/ui/layout';
import * as ImagePicker from 'expo-image-picker';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { KeyboardAwareScrollView, KeyboardController } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useOpenProviderSetup } from '@/frontend/appShell/navigation';
import { useComposerActions, useComposerAttachments } from '@/frontend/components/Composer';
import {
  type ComposerAttachmentDraft,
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
import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import { keyboardBottomOffset } from '@/frontend/utils/constants';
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
  const { bottom } = useSafeAreaInsets();
  const placeholderColor = useThemeColor('foreground-tertiary');
  const attachments = useComposerAttachments();
  const { addAttachments, clearAttachments } = useComposerActions();
  const { input, modelItem, selectedModelId, selectModel } = useTemplateGeneration(template);
  const openProviderSetup = useOpenProviderSetup('/drawings');
  const [values, setValues] = useState(() => template.slots.map((slot) => slot.defaultValue));
  const [customPrompt, setCustomPrompt] = useState<string | null>(null);
  const [isPromptExpanded, setIsPromptExpanded] = useState(false);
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
  const photoButton = (
    <Button
      accessibilityLabel={t('painting.templates.usePhoto')}
      icon={<ImageIcon />}
      onPress={() => void pickPhoto()}
      size="xs"
      testID="painting-template-use-photo"
      variant="tonal"
    >
      <Button.Label>{t('painting.templates.usePhoto')}</Button.Label>
    </Button>
  );

  return (
    <PageContainer flex gutter="none" maxWidth="reading">
      {/* The fields scroll inside the card, so a long template never cuts its edge. */}
      <View className="mx-4 shrink overflow-hidden rounded-3xl border border-border-subtle bg-card/85">
        <KeyboardAwareScrollView
          bottomOffset={keyboardBottomOffset}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {template.photo?.isRequired ? (
            <Row isFirst label={t('painting.templates.photo')}>
              {photo ? (
                <PhotoValue
                  onRemove={() => {
                    clearAttachments();
                    setCustomPrompt(null);
                  }}
                  photo={photo}
                />
              ) : (
                <View className="flex-1 items-start">{photoButton}</View>
              )}
            </Row>
          ) : null}
          {template.slots.map((slot) => (
            <Row
              isFirst={slot.position === 0 && !template.photo?.isRequired}
              key={slot.position}
              label={slot.label}
            >
              {slot.position === photoSlotIndex && photo ? (
                <PhotoValue
                  onRemove={() => {
                    clearAttachments();
                    setCustomPrompt(null);
                  }}
                  photo={photo}
                />
              ) : (
                <>
                  <Input
                    accessibilityLabel={
                      slot.label ?? t('painting.templates.slot', { number: slot.position + 1 })
                    }
                    className="flex-1 py-0 text-foreground text-sm"
                    multiline
                    multilineMode="autoGrow"
                    onChangeText={(text) => {
                      setValues((current) =>
                        current.map((value, position) =>
                          position === slot.position ? text : value,
                        ),
                      );
                      setCustomPrompt(null);
                    }}
                    placeholder={slot.defaultValue}
                    placeholderTextColor={placeholderColor}
                    testID={`painting-template-slot-${slot.position}`}
                    value={values[slot.position]}
                    variant="bare"
                  />
                  {slot.position === photoSlotIndex ? photoButton : null}
                </>
              )}
            </Row>
          ))}
          <View className="pl-4">
            <View className="border-border-subtle border-t py-3 pr-4">
              <View className="flex-row items-center justify-between gap-3">
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: isPromptExpanded }}
                  className="flex-1 flex-row items-center gap-1.5 py-0.5 active:opacity-70"
                  onPress={() => setIsPromptExpanded((expanded) => !expanded)}
                  testID="painting-template-prompt-toggle"
                >
                  <Text className="text-muted-foreground text-xs">
                    {t('painting.templates.promptPreview')}
                  </Text>
                  {isPromptExpanded ? (
                    <ChevronDownIcon className="size-3.5 text-muted-foreground" />
                  ) : (
                    <ChevronRightIcon className="size-3.5 text-muted-foreground" />
                  )}
                </Pressable>
                {customPrompt !== null ? (
                  <Pressable
                    accessibilityRole="button"
                    hitSlop={6}
                    onPress={() => setCustomPrompt(null)}
                    testID="painting-template-prompt-reset"
                  >
                    <Text className="text-muted-foreground text-xs">
                      {t('painting.settings.reset')}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              {isPromptExpanded ? (
                <Input
                  accessibilityLabel={t('painting.templates.promptPreview')}
                  className="mt-2 py-0 text-foreground text-sm"
                  multiline
                  multilineMode="autoGrow"
                  onChangeText={setCustomPrompt}
                  testID="painting-template-prompt-input"
                  value={effectivePrompt}
                  variant="bare"
                />
              ) : null}
            </View>
          </View>
        </KeyboardAwareScrollView>
      </View>
      <View className="mt-auto gap-3 px-4 pt-3" style={{ paddingBottom: Math.max(bottom, 16) }}>
        <View className="flex-row items-center gap-2">
          <Pressable
            accessibilityLabel={t('settings.model.painting.title')}
            accessibilityRole="button"
            className="min-h-10 min-w-0 flex-1 flex-row items-center gap-2 px-4 active:opacity-70"
            onPress={() => setIsModelPickerOpen(true)}
            testID="painting-template-model"
          >
            {modelItem ? (
              <ModelPickerIcon model={modelItem.model} provider={modelItem.provider} size={20} />
            ) : null}
            <Text
              className={
                modelItem
                  ? 'min-w-0 flex-1 text-foreground text-sm'
                  : 'min-w-0 flex-1 text-muted-foreground text-sm'
              }
              numberOfLines={1}
            >
              {modelItem?.model.name ?? t('settings.model.painting.title')}
            </Text>
            <ChevronRightIcon className="size-4 text-muted-foreground" />
          </Pressable>
          {input.resolvedMode && paramFields.length > 0 ? (
            <Pressable
              accessibilityLabel={
                settingsSummary
                  ? `${t('painting.settings.open')}: ${settingsSummary}`
                  : t('painting.settings.open')
              }
              accessibilityRole="button"
              className="h-9 shrink-0 flex-row items-center gap-1.5 rounded-full bg-secondary px-3 active:opacity-70"
              onPress={() => setIsSettingsOpen(true)}
              testID="painting-template-settings"
            >
              <Settings2Icon className="size-3.5 shrink-0 text-foreground" />
              {settingsSummary ? (
                <Text className="max-w-28 font-medium text-foreground text-xs" numberOfLines={1}>
                  {settingsSummary}
                </Text>
              ) : null}
              {!input.isParamDraftValid ? (
                <View
                  className="size-1.5 shrink-0 rounded-full bg-destructive"
                  testID="painting-template-settings-invalid"
                />
              ) : null}
            </Pressable>
          ) : null}
        </View>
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
      </View>
      {isSettingsOpen ? (
        <PaintingSettingsBottomSheet
          model={{
            icon: modelItem ? (
              <ModelPickerIcon model={modelItem.model} provider={modelItem.provider} size={24} />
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

function Row({
  children,
  isFirst,
  label,
}: {
  children: ReactNode;
  isFirst: boolean;
  label?: string;
}) {
  // Dividers start where the text does, like grouped settings rows.
  return (
    <View className="pl-4">
      <View
        className={
          isFirst
            ? 'min-h-12 flex-row items-center gap-3 py-3 pr-4'
            : 'min-h-12 flex-row items-center gap-3 border-border-subtle border-t py-3 pr-4'
        }
      >
        {label ? (
          <Text className="w-18 text-muted-foreground text-xs" numberOfLines={2}>
            {label}
          </Text>
        ) : null}
        {children}
      </View>
    </View>
  );
}

function PhotoValue({ onRemove, photo }: { onRemove: () => void; photo: ComposerAttachmentDraft }) {
  const { t } = useTranslation();
  return (
    <View className="flex-1 flex-row items-center gap-3">
      <Image
        accessibilityLabel={t('painting.templates.myPhoto')}
        className="size-9 rounded-md bg-secondary"
        contentFit="cover"
        source={photo.uri}
      />
      <Text className="flex-1 text-foreground text-sm" numberOfLines={1}>
        {t('painting.templates.myPhoto')}
      </Text>
      <Button
        accessibilityLabel={t('painting.templates.removePhoto')}
        icon={<XIcon />}
        onPress={onRemove}
        size="xs"
        variant="ghost"
      />
    </View>
  );
}
