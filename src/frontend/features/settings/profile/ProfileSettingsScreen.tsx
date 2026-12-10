import { Button, Image, Section, useAlert, useToast } from '@cherrystudio/ui/components';
import { loggerService } from '@logger';
import { useRouter } from 'expo-router';
import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, TextInput, View, type TextInputInstance } from 'react-native';

import {
  accountSignInHref,
  organizationLabel,
  rememberAccountReturnTo,
  useAccount,
  useAccountErrorReporter,
} from '@/frontend/appShell/account';
import { getAppLogo } from '@/frontend/appShell/branding';
import { selectCloudSubscriptionSummary } from '@/frontend/appShell/cloud';
import { AvatarImagePicker, ProfileEditableAvatar } from '@/frontend/components/Avatar';
import { useBackendModule } from '@/frontend/data';
import { usePreference } from '@/frontend/data/hooks';
import { useCloud } from '@/frontend/hooks/useCloud';
import { useTextCommitDraft } from '@/frontend/hooks/useTextCommitDraft';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';

import { SettingsScrollPage } from '../components/SettingsScrollPage';

const profileAvatarSize = 96;
const logger = loggerService.withContext('ProfileSettingsScreen');

/** Branding follows the active space; the card text names its account kind. */
function AccountTile() {
  return (
    <View className="size-10 items-center justify-center overflow-hidden rounded-xl border border-border bg-secondary">
      <Image accessibilityIgnoresInvertColors className="size-10" source={getAppLogo()} />
    </View>
  );
}

/** The person's avatar, nickname and account: sign in, switch accounts or sign out. */
export default function ProfileSettingsScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { toast } = useToast();
  const { alert } = useAlert();
  const inputRef = useRef<TextInputInstance>(null);
  const [userName, setUserName] = usePreference('app.user.name');
  const profile = useBackendModule('profile');
  const { account, state } = useAccount();
  const { state: cloudState } = useCloud();
  const summary = selectCloudSubscriptionSummary(cloudState, { isEnterprise: state.isEnterprise });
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

  const reportAccountError = useAccountErrorReporter('ProfileSettingsScreen');
  const openSignIn = () => router.push(accountSignInHref('/settings/profile'));
  const isSignedIn = state.isSignedIn || state.isEnterprise;
  // A cloud account switches organization through the portal, reusing its browser sign-in.
  const canSwitchOrganization = isSignedIn && !state.privateAddress;
  const switchOrganization = () => {
    rememberAccountReturnTo('/settings/profile');
    void account.switchSpace().catch(reportAccountError);
  };
  /** Resolves whether the sign-out completed; a failure is reported here. */
  const signOut = () =>
    account.signOut().then(
      () => true,
      (error: unknown) => {
        reportAccountError(error);
        return false;
      },
    );
  const requestSignOut = () => {
    if (!state.isEnterprise) {
      // A community sign-out changes no visible content, so it needs no confirmation.
      void signOut().then((signedOut) => {
        if (signedOut) toast.show({ label: t('account.signedOutToast'), variant: 'success' });
      });
      return;
    }
    alert.confirm({
      confirmLabel: t('account.signOut'),
      description: t('account.signOutConfirm.description'),
      onConfirm: () => void signOut(),
      role: 'destructive',
      title:
        organization?.kind === 'organization'
          ? t('account.signOutConfirm.organizationTitle', { organization: organization.label })
          : t('account.signOutConfirm.title'),
    });
  };
  const accountName = state.name || state.maskedIdentifier;
  // One card for every account: what is signed in, and the way to sign in or switch.
  const card = !isSignedIn
    ? {
        title: t('account.notSignedIn'),
        detail: t('account.signInDescription'),
      }
    : state.isEnterprise
      ? {
          title: organization?.label ?? t('account.organization'),
          detail: [
            accountName,
            t(state.privateAddress ? 'account.kind.private' : 'account.kind.organization'),
          ]
            .filter(Boolean)
            .join(' · '),
        }
      : {
          title: t('account.cloudAccount'),
          detail: summary.isSubscribed
            ? [accountName, summary.activePlan?.display_name?.trim() || t('cloud.subscribed')]
                .filter(Boolean)
                .join(' · ')
            : accountName,
        };

  return (
    <SettingsScrollPage
      contentClassName="gap-6"
      headerProps={{ title: t('settings.profile.title') }}
      keyboardShouldPersistTaps="handled"
    >
      <View className="items-center gap-3">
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
          description={card.detail || undefined}
          label={card.title}
          leading={<AccountTile />}
          trailing={
            <Button
              disabled={state.isBusy}
              onPress={canSwitchOrganization ? switchOrganization : openSignIn}
              size="sm"
              variant={isSignedIn ? 'tonal' : 'default'}
            >
              {t(
                canSwitchOrganization
                  ? 'account.switchOrganization'
                  : isSignedIn
                    ? 'account.switch'
                    : 'account.login.signIn',
              )}
            </Button>
          }
        />
      </Section>
      {isSignedIn ? (
        <Section
          // Only an organization's data leaves with its sign-out; a community account keeps it.
          footer={state.isEnterprise ? t('account.signOutConfirm.description') : undefined}
        >
          {canSwitchOrganization ? (
            <Section.Item
              disabled={state.isBusy}
              label={t('account.switch')}
              onPress={openSignIn}
            />
          ) : null}
          <Section.Item
            destructive
            disabled={state.isBusy}
            label={t('account.signOut')}
            onPress={requestSignOut}
            showChevron={false}
          />
        </Section>
      ) : null}
    </SettingsScrollPage>
  );
}
