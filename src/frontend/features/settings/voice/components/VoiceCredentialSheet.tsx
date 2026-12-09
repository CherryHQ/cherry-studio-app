import {
  BottomSheet,
  Button,
  Chip,
  Input,
  Section,
  TextField,
  useToast,
} from '@cherrystudio/ui/components';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View } from 'react-native';

import { ProviderCredentialsLink } from '@/frontend/components/ProviderCredentialsLink';
import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { VoiceStandaloneCredentialInput, VoiceVendorId } from '@/shared/contracts/voice';

import { useVoiceAccounts } from '../hooks/useVoiceAccounts';
import {
  resolveVoiceAccount,
  VOICE_REGION_KEYS,
  VOICE_VENDOR_SETTINGS,
  type VoiceCredentialField,
} from './voiceSettingsCatalog';

const FIELD_LABELS = {
  apiKey: 'settings.provider.apiService.apiKey',
  baseUrl: 'settings.provider.apiService.baseUrl',
  appId: 'settings.voice.services.appId',
  accessToken: 'settings.voice.services.accessToken',
  resourceId: 'settings.voice.services.resourceId',
} satisfies Record<VoiceCredentialField, string>;

const REGIONS = ['cn', 'global'] as const;

export function VoiceCredentialSheet({
  vendorId,
  open,
  onClose,
  onClosed,
}: {
  vendorId: VoiceVendorId;
  open: boolean;
  onClose: () => void;
  onClosed: () => void;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const voice = useBackendModule('voice');
  const queryClient = useQueryClient();
  const { data: accounts = [] } = useVoiceAccounts();
  const vendor = VOICE_VENDOR_SETTINGS[vendorId];
  const account = resolveVoiceAccount(accounts, vendorId);
  const chatAccount = accounts.find(
    (entry) => entry.vendorId === vendorId && entry.source === 'chat-provider',
  );
  const [draft, setDraft] = useState<VoiceStandaloneCredentialInput>({});
  const { isRunning, run } = useAsyncAction();
  const region = draft.region ?? account?.region ?? 'cn';
  const canSave = vendor.fields.every(({ name, required }) => !required || draft[name]?.trim());

  async function submit(clear: boolean) {
    const result = await run(async () => {
      if (clear) {
        await voice.deleteStandaloneCredential(vendorId);
      } else {
        const input: VoiceStandaloneCredentialInput = vendor.regional ? { region } : {};
        for (const { name } of vendor.fields) {
          const value = draft[name]?.trim();
          if (value) input[name] = value;
        }
        await voice.saveStandaloneCredential(vendorId, input);
      }
      void queryClient.invalidateQueries({ queryKey: ['voice'] });
    });

    if (result.status === 'completed') {
      toast.show({
        label: t(clear ? 'settings.voice.services.cleared' : 'settings.voice.services.saved'),
        variant: 'success',
      });
      onClose();
    } else if (result.status === 'failed') {
      toast.show({
        label: t(
          clear ? 'settings.voice.services.clearFailed' : 'settings.voice.services.saveFailed',
        ),
        variant: 'danger',
      });
    }
  }

  return (
    <BottomSheet
      avoidKeyboard
      closeAction={{ accessibilityLabel: t('common.cancel') }}
      dismissible={!isRunning}
      footer={
        <View className="gap-2">
          <Button disabled={isRunning || !canSave} onPress={() => void submit(false)}>
            {t('common.save')}
          </Button>
          {account?.source === 'standalone' ? (
            <Button disabled={isRunning} onPress={() => void submit(true)} variant="destructive">
              {t('settings.voice.services.clearCredential')}
            </Button>
          ) : null}
        </View>
      }
      onClose={onClose}
      onClosed={onClosed}
      open={open}
      size="large"
      title={t(vendor.labelKey)}
    >
      <ScrollView contentContainerClassName="gap-4 px-4 pb-4" keyboardShouldPersistTaps="handled">
        {vendor.chatProvider ? (
          <Section variant="plain">
            <ProviderCredentialsLink
              disabled={isRunning}
              onNavigate={onClose}
              providerId={chatAccount?.providerId ?? vendor.chatProvider.providerId}
              providerName={chatAccount?.providerName ?? vendor.chatProvider.providerName}
            />
          </Section>
        ) : null}
        {vendor.chatProvider || account?.source === 'standalone' ? (
          <Text className="text-sm text-muted-foreground">
            {t(
              account?.source === 'standalone'
                ? 'settings.voice.services.replaceCredential'
                : 'settings.voice.services.overrideCredential',
            )}
          </Text>
        ) : null}
        {vendor.fields.map(({ name, required }) => {
          const label = t(FIELD_LABELS[name]);
          const secret = name === 'apiKey' || name === 'accessToken';
          return (
            <TextField disabled={isRunning} key={name} required={required}>
              <TextField.Label>{label}</TextField.Label>
              <Input
                {...(secret
                  ? {
                      type: 'password' as const,
                      visibilityAccessibilityLabels: {
                        hide: t('settings.voice.services.hideCredential'),
                        show: t('settings.voice.services.showCredential'),
                      },
                    }
                  : { autoCapitalize: 'none' as const, autoCorrect: false })}
                accessibilityLabel={label}
                disabled={isRunning}
                keyboardType={name === 'baseUrl' ? 'url' : undefined}
                onChangeText={(value) => setDraft((current) => ({ ...current, [name]: value }))}
                value={draft[name] ?? ''}
              />
            </TextField>
          );
        })}
        {vendor.regional ? (
          <View className="gap-2">
            <Text className="text-sm font-medium text-foreground">
              {t('settings.provider.apiService.region')}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {REGIONS.map((value) => (
                <Chip.Selectable
                  disabled={isRunning}
                  key={value}
                  onSelectedChange={() => setDraft((current) => ({ ...current, region: value }))}
                  selected={region === value}
                >
                  {t(VOICE_REGION_KEYS[value])}
                </Chip.Selectable>
              ))}
            </View>
          </View>
        ) : null}
      </ScrollView>
    </BottomSheet>
  );
}
