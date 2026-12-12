import CameraIcon from '@cherrystudio/app-icons/icons/camera';
import { type MenuItem } from '@cherrystudio/ui/components';
import { loggerService } from '@logger';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, Pressable, Text, View } from 'react-native';

import {
  AvatarImagePicker,
  BrandAvatar,
  BrandAvatarPhoto,
  ProviderBrandAvatar,
} from '@/frontend/components/Avatar';
import { withPolicy } from '@/frontend/components/Policy';
import type { ProviderConfigurationValue } from '@/frontend/types/providerConfiguration';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';

import { ProviderValueSheet } from '../../ProviderValueSheet';
import { ProviderBuiltInIconSheet } from './ProviderBuiltInIconSheet';

const IDENTITY_AVATAR_SIZE = 56;
const logger = loggerService.withContext('ProviderIdentitySection');

function IdentityAvatar({ value }: { value: ProviderConfigurationValue }) {
  return value.avatarUri ? (
    <BrandAvatar label={value.name} size={IDENTITY_AVATAR_SIZE}>
      <BrandAvatarPhoto uri={value.avatarUri} />
    </BrandAvatar>
  ) : (
    <ProviderBrandAvatar
      logoKey={value.logoKey}
      presetProviderId={value.presetProviderId}
      providerId={value.providerId}
      // The generated initial comes from the real name, never the placeholder.
      providerName={value.name}
      size={IDENTITY_AVATAR_SIZE}
    />
  );
}

/**
 * The provider at a glance: its mark and name. Built-in presets and CherryAI Cloud stay
 * read-only to preserve canonical brand identity; custom providers can be renamed and given a
 * custom avatar unless the organization locks provider settings.
 */
function IdentitySection({
  editable = true,
  value,
}: {
  editable?: boolean;
  value: ProviderConfigurationValue;
}) {
  const { t } = useTranslation();
  const [builtInIconSheet, setBuiltInIconSheet] = useState<{ open: boolean } | null>(null);
  const [renameDraft, setRenameDraft] = useState<{ open: boolean; text: string } | null>(null);
  const isBuiltIn = Boolean(value.presetProviderId || value.providerId === CLOUD_PROVIDER_ID);
  const canEditIdentity = editable && !isBuiltIn;
  const trimmedDraft = renameDraft?.text.trim() ?? '';
  const displayName = value.name || t('settings.provider.config.unnamed');
  const hasCustomAvatar = Boolean(value.avatarUri || value.logoKey);

  const avatarMenuItems: MenuItem[] = [
    {
      id: 'choose-built-in',
      label: t('settings.provider.avatar.chooseBuiltIn'),
      onPress: () => {
        Keyboard.dismiss();
        setBuiltInIconSheet({ open: true });
      },
    },
    ...(hasCustomAvatar
      ? [
          {
            id: 'reset-default',
            label: t('settings.provider.avatar.resetDefault'),
            onPress: () => void value.actions.setLogoKey(null),
          },
        ]
      : []),
  ];

  const openRename = () => {
    Keyboard.dismiss();
    setRenameDraft({ open: true, text: value.name });
  };
  const closeRename = () => setRenameDraft((current) => current && { ...current, open: false });
  const submitRename = () => {
    if (!trimmedDraft) return;
    void value.actions.rename(trimmedDraft);
    closeRename();
  };

  if (!canEditIdentity) {
    return (
      <View className="flex-row items-center gap-4 px-1">
        <IdentityAvatar value={value} />
        <Text className="min-w-0 shrink text-xl font-semibold text-foreground" numberOfLines={1}>
          {displayName}
        </Text>
      </View>
    );
  }

  return (
    <>
      {/* Bottom-aligned so the name's underline meets the avatar's lower edge. */}
      <View className="flex-row items-end gap-4 px-1">
        <AvatarImagePicker
          accessibilityLabel={t('settings.provider.add.setAvatar')}
          extraMenuItems={avatarMenuItems}
          onBeforeOpen={Keyboard.dismiss}
          onError={(error) => logger.error('Failed to pick a provider avatar', error as Error)}
          onSelect={async (uri) => {
            await value.actions.setAvatar(uri);
          }}
          size={IDENTITY_AVATAR_SIZE}
        >
          <View>
            <IdentityAvatar value={value} />
            <View className="absolute -right-1 -bottom-1 size-6 items-center justify-center rounded-full border border-border bg-card">
              <CameraIcon className="size-3.5 text-muted-foreground" />
            </View>
          </View>
        </AvatarImagePicker>
        {/* The name itself is the rename control; the underline reads as a field to edit. */}
        <Pressable
          accessibilityHint={t('common.rename')}
          accessibilityRole="button"
          // Sized to the name with a little room after it, so the underline reads as a field
          // without stretching across the row.
          className="min-w-0 shrink border-border-strong border-b pr-6 pb-1.5 active:opacity-70"
          disabled={value.isBusy}
          onPress={openRename}
          testID="provider-rename"
        >
          <Text
            className={
              value.name ? 'text-xl font-semibold text-foreground' : 'text-xl text-muted-foreground'
            }
            numberOfLines={1}
          >
            {displayName}
          </Text>
        </Pressable>
      </View>
      {renameDraft ? (
        <ProviderValueSheet
          label={t('settings.provider.add.name')}
          onChangeText={(text) => setRenameDraft((current) => current && { ...current, text })}
          onClose={closeRename}
          onSubmit={submitRename}
          open={renameDraft.open}
          placeholder={t('settings.provider.add.name')}
          submitDisabled={!trimmedDraft}
          testID="provider-rename-sheet"
          title={t('common.rename')}
          value={renameDraft.text}
        />
      ) : null}
      {builtInIconSheet ? (
        <ProviderBuiltInIconSheet
          hasUploadedAvatar={Boolean(value.avatarUri)}
          logoKey={value.logoKey}
          onClose={() => setBuiltInIconSheet((current) => current && { open: false })}
          onResetDefault={() => value.actions.setLogoKey(null)}
          onSelectLogoKey={(logoKey) => value.actions.setLogoKey(logoKey)}
          open={builtInIconSheet.open}
        />
      ) : null}
    </>
  );
}

export const ProviderIdentitySection = withPolicy(IdentitySection, (policy) => ({
  editable: policy.canEdit('provider'),
}));
