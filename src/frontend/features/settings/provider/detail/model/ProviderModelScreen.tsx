import { Section, Typography } from '@cherrystudio/ui/components';
import { Inline, ContentStack } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { ModelAvatar } from '@/frontend/components/Avatar';
import { PolicyDeletable, PolicyGroup, withResourcePolicy } from '@/frontend/components/Policy';
import { capabilityPolicy } from '@/shared/data/managedPolicy';
import type { Model } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';
import { isImageGenerationModel, isTextGenerationModel } from '@/shared/utils/modelPurpose';

import { SettingsScrollPage } from '../../../components/SettingsScrollPage';
import {
  ProviderModelSettings,
  useSavedModelSettings,
} from '../../models/components/ProviderModelSettings';
import { useProviderModelManagement } from '../../models/hooks/useProviderModelManagement';
import { ProviderModelPage } from './components/ProviderModelPage';

export default function ProviderModelScreen() {
  const { t } = useTranslation();
  return (
    <ProviderModelPage title={t('settings.provider.models.detail.title')}>
      {(model, provider) => <ModelDetails key={model.id} model={model} provider={provider} />}
    </ProviderModelPage>
  );
}

/**
 * The model's avatar, name, provider and purpose, then its settings, changed in place and saved immediately, with
 * the same rows the add-model screen uses. The model ID leads those rows.
 */
function ModelDetailsView({ model, provider }: { model: Model; provider: Provider }) {
  const { t } = useTranslation();
  const router = useRouter();
  const settings = useSavedModelSettings(model, provider);
  const management = useProviderModelManagement(provider.id, [model], [model], () => router.back());
  const purpose = t(
    isTextGenerationModel(model)
      ? 'settings.provider.models.section.chat'
      : isImageGenerationModel(model)
        ? 'settings.provider.models.section.painting'
        : 'settings.provider.models.detail.otherPurpose',
  );
  return (
    <SettingsScrollPage
      contentClassName="gap-6 pb-10"
      headerProps={{ title: t('settings.provider.models.detail.title') }}
      keyboardShouldPersistTaps="handled"
    >
      <View className="gap-4 px-1">
        <Inline gap="group">
          <ModelAvatar model={model} provider={provider} size={56} />
          <ContentStack gap="tight" size="remaining">
            <Typography.SectionTitle accessibilityRole="header">
              {model.name}
            </Typography.SectionTitle>
            <Typography.Description>
              {provider.name} · {purpose}
            </Typography.Description>
          </ContentStack>
        </Inline>
        {model.description?.trim() ? (
          <Typography.Description>{model.description}</Typography.Description>
        ) : null}
      </View>

      <PolicyGroup>
        <ProviderModelSettings value={settings} />
      </PolicyGroup>

      <PolicyDeletable>
        <Section>
          <Section.Item
            destructive
            disabled={management.isDeleting}
            label={t('settings.provider.models.detail.delete')}
            onPress={() => management.requestDelete([model])}
            showChevron={false}
            testID="model-delete"
          />
        </Section>
      </PolicyDeletable>
    </SettingsScrollPage>
  );
}

/** An organization's models open locked. */
const ModelDetails = withResourcePolicy(ModelDetailsView, () =>
  capabilityPolicy('providerSettings'),
);
