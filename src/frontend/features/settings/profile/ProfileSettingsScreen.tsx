import Building2Icon from '@cherrystudio/app-icons/icons/building-2';
import ServerIcon from '@cherrystudio/app-icons/icons/server';
import { Image, Section, useToast } from '@cherrystudio/ui/components';
import { loggerService } from '@logger';
import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, Text, TextInput, View, type TextInputInstance } from 'react-native';

import { organizationLabel, useAccount } from '@/frontend/appShell/account';
import { getAppLogo } from '@/frontend/appShell/branding';
import { AvatarImagePicker, ProfileEditableAvatar } from '@/frontend/components/Avatar';
import { useBackendModule } from '@/frontend/data';
import { usePreference } from '@/frontend/data/hooks';
import { useTextCommitDraft } from '@/frontend/hooks/useTextCommitDraft';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';

import { SettingsScrollPage } from '../components/SettingsScrollPage';

const profileAvatarSize = 96;
const logger = loggerService.withContext('ProfileSettingsScreen');

/** Branding follows the active space; the card text names its account kind. */
function AccountTile() {
  return (
    <View className="size-12 items-center justify-center overflow-hidden rounded-2xl border border-border bg-secondary">
      <Image accessibilityIgnoresInvertColors className="size-12" source={getAppLogo()} />
    </View>
  );
}

function AccountStatusBadge({ isSignedIn }: { isSignedIn: boolean }) {
  const { t } = useTranslation();
  return isSignedIn ? (
    <View className="flex-row items-center gap-1.5 rounded-full bg-success-subtle px-2.5 py-1">
      <View className="size-1.5 rounded-full bg-success" />
      <Text className="font-medium text-xs text-success-subtle-foreground">
        {t('account.signedIn')}
      </Text>
    </View>
  ) : (
    <View className="flex-row items-center gap-1.5 rounded-full bg-secondary px-2.5 py-1">
      <View className="size-1.5 rounded-full bg-muted-foreground" />
      <Text className="font-medium text-xs text-muted-foreground">{t('account.notSignedIn')}</Text>
    </View>
  );
}

/** Profile identity editor with a read-only overview of the active space or organization. */
export default function ProfileSettingsScreen() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const inputRef = useRef<TextInputInstance>(null);
  const [userName, setUserName] = usePreference('app.user.name');
  const profile = useBackendModule('profile');
  const { state } = useAccount();
  const organization = organizationLabel(state);
  const mutedForegroundColor = useThemeColor('muted-foreground');
  const persistSelectedAvatar = useCallback(
    (sourceUri: string) => profile.persistAvatar(sourceUri),
    [profile],
  );
  const reportAvatarSaveError = useCallback(
    (error: unknown) => {
      logger.error('Failed to save user avatar', error as Error);
      toast.show({ label: t('settings.profile.avatarSaveError'), variant: 'danger' });
    },
    [t, toast],
  );

  // The nickname saves as soon as editing ends, including when the page closes mid-edit.
  const saveName = (name: string) => {
    void setUserName(name, { optimistic: true }).catch((error: unknown) => {
      logger.error('Failed to save user name', error as Error);
      toast.show({ label: t('settings.profile.userNameSaveError'), variant: 'danger' });
    });
  };
  const {
    value: nameDraft,
    change: setNameDraft,
    commit: commitName,
  } = useTextCommitDraft(userName, saveName, 'local');
  const blurInput = useCallback(() => {
    inputRef.current?.blur();
    Keyboard.dismiss();
  }, []);

  const isSignedIn = state.isSignedIn || state.isEnterprise;
  const accountName = state.name || state.maskedIdentifier;
  const cardTitle = state.privateAddress
    ? (organization?.label ?? t('account.kind.private'))
    : state.isEnterprise
      ? (organization?.label ?? t('account.enterprise'))
      : t('account.cloudAccount');

  const cardDescription = state.privateAddress ? (
    <View className="flex-row items-center gap-1.5">
      <ServerIcon className="size-3.5 shrink-0 text-muted-foreground" />
      <Text className="shrink text-sm text-muted-foreground" numberOfLines={1}>
        {t('account.kind.private')}
      </Text>
    </View>
  ) : state.isEnterprise ? (
    <View className="flex-row items-center gap-1.5">
      <Building2Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <Text className="shrink text-sm text-muted-foreground" numberOfLines={1}>
        {t('account.kind.organization')}
      </Text>
    </View>
  ) : isSignedIn ? (
    accountName || t('account.signedIn')
  ) : (
    t('account.signInDescription')
  );

  const detailRows: { key: string; label: string; value: string }[] = [];
  if (state.privateAddress) {
    if (state.privateUsername) {
      detailRows.push({
        key: 'username',
        label: t('account.username'),
        value: state.privateUsername,
      });
    } else if (state.name) {
      detailRows.push({
        key: 'name',
        label: t('settings.profile.userName'),
        value: state.name,
      });
    }
    detailRows.push({ key: 'address', label: t('account.address'), value: state.privateAddress });
  } else if (state.isEnterprise) {
    if (state.name) {
      detailRows.push({ key: 'name', label: t('settings.profile.userName'), value: state.name });
    }
    if (state.maskedIdentifier && state.maskedIdentifier !== state.name) {
      detailRows.push({
        key: 'identifier',
        label: t('account.title'),
        value: state.maskedIdentifier,
      });
    }
  } else if (
    isSignedIn &&
    state.name &&
    state.maskedIdentifier &&
    state.maskedIdentifier !== state.name
  ) {
    detailRows.push({
      key: 'identifier',
      label: t('account.title'),
      value: state.maskedIdentifier,
    });
  }

  return (
    <SettingsScrollPage
      contentClassName="gap-6"
      headerProps={{ title: t('settings.profile.title') }}
      keyboardShouldPersistTaps="handled"
    >
      <View className="items-center gap-3 pt-4">
        <AvatarImagePicker
          accessibilityLabel={t('settings.profile.changeAvatar')}
          onBeforeOpen={blurInput}
          onError={reportAvatarSaveError}
          onSelect={persistSelectedAvatar}
          size={profileAvatarSize}
        >
          <ProfileEditableAvatar
            accessibilityLabel={t('settings.profile.changeAvatar')}
            icon="camera"
            size={profileAvatarSize}
          />
        </AvatarImagePicker>
        <TextInput
          accessibilityLabel={t('settings.profile.userName')}
          autoCorrect={false}
          className="min-w-40 max-w-full border-b border-border-strong px-2 pb-1.5 text-center font-semibold text-xl text-foreground"
          cursorColor={mutedForegroundColor}
          onBlur={() => commitName()}
          onChangeText={setNameDraft}
          onSubmitEditing={blurInput}
          placeholder={t('settings.profile.namePlaceholder')}
          placeholderTextColor={mutedForegroundColor}
          ref={inputRef}
          returnKeyLabel="done"
          returnKeyType="done"
          selectionColor={mutedForegroundColor}
          value={nameDraft}
        />
      </View>
      <Section title={t('account.title')}>
        <Section.Item
          density="comfortable"
          description={cardDescription}
          label={
            <Text className="font-semibold text-base text-foreground" numberOfLines={1}>
              {cardTitle}
            </Text>
          }
          leading={<AccountTile />}
          testID="profile-account-card"
          trailing={<AccountStatusBadge isSignedIn={isSignedIn} />}
        />
        {detailRows.map((row) => (
          <Section.Item
            density="compact"
            key={row.key}
            label={row.label}
            testID={`profile-account-detail-${row.key}`}
            trailing={
              <Text className="text-sm text-muted-foreground" numberOfLines={1}>
                {row.value}
              </Text>
            }
          />
        ))}
      </Section>
    </SettingsScrollPage>
  );
}
