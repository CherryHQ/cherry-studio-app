import { BrandAvatar, type MenuItem, Typography, Profile } from '@cherrystudio/ui/components';
import { loggerService } from '@logger';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

import { AvatarImagePicker, ProviderBrandAvatar } from '@/frontend/components/Avatar';
import { withPolicy } from '@/frontend/components/Policy';
import type { ProviderConfigurationValue } from '@/frontend/types/providerConfiguration';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';

import { ProviderBuiltInIconSheet } from './ProviderBuiltInIconSheet';

const logger = loggerService.withContext('ProviderIdentitySection');

function IdentityAvatar({ value }: { value: ProviderConfigurationValue }) {
  return value.avatarUri ? (
    <BrandAvatar label={value.name} size={Profile.compactAvatarSize}>
      <BrandAvatar.Photo uri={value.avatarUri} />
    </BrandAvatar>
  ) : (
    <ProviderBrandAvatar
      logoKey={value.logoKey}
      presetProviderId={value.presetProviderId}
      providerId={value.providerId}
      // The generated initial comes from the real name, never the placeholder.
      providerName={value.name}
      size={Profile.compactAvatarSize}
    />
  );
}

function ProviderName({ value }: { value: ProviderConfigurationValue }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string>();
  const { rename, setNameDraft } = value.actions;
  const name = draft ?? value.name;

  async function finishEditing() {
    if (setNameDraft) {
      if (name !== name.trim()) await rename(name);
      return;
    }

    const next = draft?.trim();
    if (next && next !== value.name) await rename(next);
    setDraft(undefined);
  }

  return (
    <Profile.Name
      accessibilityLabel={t('settings.provider.add.name')}
      editable={!value.isBusy}
      onBlur={finishEditing}
      onChangeText={setNameDraft ?? setDraft}
      placeholder={t('settings.provider.config.unnamed')}
      testID="provider-rename"
      value={name}
      variant="row"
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
  const isBuiltIn = Boolean(value.presetProviderId || value.providerId === CLOUD_PROVIDER_ID);
  const canEditIdentity = editable && !isBuiltIn;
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

  if (!canEditIdentity) {
    return (
      <Profile.Header layout="inline">
        <IdentityAvatar value={value} />
        <Typography.SubsectionTitle fit="compress" numberOfLines={1}>
          {displayName}
        </Typography.SubsectionTitle>
      </Profile.Header>
    );
  }

  return (
    <>
      {/* Bottom-aligned so the name's underline meets the avatar's lower edge. */}
      <Profile.Header layout="editableRow">
        <AvatarImagePicker
          accessibilityLabel={t('settings.provider.add.setAvatar')}
          extraMenuItems={avatarMenuItems}
          onBeforeOpen={Keyboard.dismiss}
          onError={(error) => logger.error('Failed to pick a provider avatar', error as Error)}
          onSelect={async (uri) => {
            await value.actions.setAvatar(uri);
          }}
          size={Profile.compactAvatarSize}
        >
          <Profile.EditableAvatar compact>
            <IdentityAvatar value={value} />
          </Profile.EditableAvatar>
        </AvatarImagePicker>
        <ProviderName key={value.providerId} value={value} />
      </Profile.Header>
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
