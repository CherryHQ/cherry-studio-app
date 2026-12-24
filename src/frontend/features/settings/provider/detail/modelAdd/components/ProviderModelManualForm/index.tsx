import {
  Button,
  Input,
  TextField,
  Typography,
  PageAction,
  FormPage,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { Keyboard } from 'react-native';

import { RouteHeader } from '@/frontend/appShell/header';
import { useI18n } from '@/frontend/i18n';

import {
  ProviderModelSettings,
  useNewModelSettings,
} from '../../../../models/components/ProviderModelSettings';
import { useProviderModelAdd } from '../../../../models/hooks/useProviderModelAdd';
import { useProviderModelTask } from '../../hooks/useProviderModelTask';
import type { ProviderModelTaskProps } from '../../types';
import { ProviderModelSetupCompletion } from '../ProviderModelSetupCompletion';

/**
 * Adding one model by ID. Below the ID it shows the same settings rows as a saved model's
 * details; they edit the draft, which is created once with Add.
 */
export function ProviderModelManualForm({
  provider,
  returnTo,
  shouldEnableProvider,
}: ProviderModelTaskProps) {
  const { t } = useI18n();
  const add = useProviderModelAdd({ provider });
  const settings = useNewModelSettings(add, provider);
  const flow = useProviderModelTask({
    hasUnsavedChanges: add.isDirty,
    isSaving: add.isSubmitting,
    provider,
    returnTo,
    shouldEnableProvider,
  });
  const isCompleting = flow.hasSavedModels && shouldEnableProvider;
  const isBusy = add.isSubmitting || flow.isEnabling;

  async function handleSubmit() {
    Keyboard.dismiss();
    if (await add.submitAddModel()) await flow.completeAfterSave();
  }

  return (
    <>
      <RouteHeader onBack={flow.requestClose} title={t('settings.provider.models.addTitle')} />
      {isCompleting ? (
        <ProviderModelSetupCompletion
          isEnabling={flow.isEnabling}
          onAddModel={flow.openManualAdd}
          onComplete={flow.completeFlow}
          onConfigure={flow.openConfiguration}
        />
      ) : (
        <FormPage
          footer={
            <PageAction
              disabled={!add.canSubmit || isBusy}
              label={isBusy ? t('common.saving') : t('settings.provider.models.add')}
              loading={isBusy}
              onPress={() => void handleSubmit()}
              testID="model-add-submit"
            />
          }
        >
          <ContentStack gap="compact">
            <TextField
              disabled={add.isSubmitting}
              invalid={Boolean(add.fieldErrors.modelId)}
              required
            >
              <FormPage.FieldLabel>
                <TextField.Label>{t('settings.provider.models.addModelIdLabel')}</TextField.Label>
              </FormPage.FieldLabel>
              <Input
                accessibilityLabel={t('settings.provider.models.addModelIdLabel')}
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={add.updateModelId}
                placeholder={t('settings.provider.models.addModelIdPlaceholder')}
                returnKeyType="done"
                testID="model-add-id"
                value={add.formState.modelId}
              />
              <TextField.Error>{add.fieldErrors.modelId}</TextField.Error>
            </TextField>
            {add.hasLookupError ? (
              <ContentStack align="start" gap="compact">
                <Typography.Caption tone="error">
                  {t('settings.provider.models.addLookupFailed')}
                </Typography.Caption>
                <Button onPress={() => void add.retryLookup()} size="inline" variant="ghost">
                  <Button.Label>{t('common.retry')}</Button.Label>
                </Button>
              </ContentStack>
            ) : add.isResolving ? (
              <Typography.Caption>{t('settings.provider.models.addResolving')}</Typography.Caption>
            ) : null}
          </ContentStack>
          <ProviderModelSettings value={settings} />
        </FormPage>
      )}
    </>
  );
}
