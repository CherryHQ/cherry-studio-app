import ChevronLeftIcon from '@cherrystudio/app-icons/icons/chevron-left';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { Button, Image, Typography } from '@cherrystudio/ui/components';
import { CONTENT_WIDTH_CLASSES, ContentStack } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getAppLogo } from '@/frontend/appShell/branding';
import { isAcross, useFoldRegion, useWindowClass } from '@/frontend/appShell/layout';

import { AccountSignInFields } from './AccountSignInFields';
import { organizationLabel } from './organizationLabel';
import { PasswordSignInDivider, PrivateServerChip, PrivateSsoButton } from './PrivateServerSignIn';
import { useAccount } from './useAccount';
import { useAccountSignInForm } from './useAccountSignInForm';

/**
 * `sign-in` and `switch` open from settings and close back to it;
 * `expired` replaces an organization whose session was refused and offers sign-out instead.
 */
export type LoginPurpose = 'sign-in' | 'switch' | 'expired';

type LoginScreenProps = {
  purpose: LoginPurpose;
  returnTo: string;
  /** Closes from settings or signs out when expired. */
  onLeave: () => void;
  /** Called when sign-in keeps the app in place; another organization reloads it instead. */
  onSignedIn?: () => void;
};

/**
 * Cloud sign-in opens Accounts Portal. A private deployment is reached by its address first, then
 * offers single sign-on when it has one, and its own username and password.
 */
export function LoginScreen({ onLeave, onSignedIn, purpose, returnTo }: LoginScreenProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const windowClass = useWindowClass();
  const fold = useFoldRegion();
  const isFoldSplit = Boolean(fold && !isAcross(fold));
  const isWide = windowClass === 'wide';
  const { state } = useAccount();
  const isExpired = purpose === 'expired';
  const form = useAccountSignInForm({ expired: isExpired, returnTo });
  const { isPrivate, canSignIn, server } = form;
  const offersSso = Boolean(server?.sso);
  const canChangeServer = isPrivate && server !== null && !form.isAddressLocked;
  const organization = organizationLabel(state);
  const signIn = () => {
    void form.signIn().then((signedIn) => {
      if (signedIn) onSignedIn?.();
    });
  };

  const title = isExpired
    ? t('account.login.expiredTitle')
    : isPrivate
      ? t(server ? 'account.login.serverTitle' : 'account.login.private')
      : purpose === 'switch'
        ? t('account.switch')
        : t('account.login.title');
  const description = isExpired
    ? offersSso
      ? t('account.login.expiredSsoDescription')
      : form.isUsernameLocked
        ? t('account.login.expiredPrivateDescription')
        : organization?.kind === 'organization'
          ? t('account.login.expiredOrganizationDescription', { organization: organization.label })
          : t('account.login.expiredDescription')
    : isPrivate
      ? server
        ? undefined
        : t('account.login.privateDescription')
      : purpose === 'switch'
        ? t('account.login.switchDescription')
        : t('account.login.description');

  return (
    <View
      className="flex-1 bg-background"
      style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
    >
      {purpose === 'sign-in' || purpose === 'switch' ? (
        <View className="flex-row px-4 py-2">
          {canChangeServer ? (
            <Button
              accessibilityLabel={t('common.back')}
              disabled={form.isBusy}
              icon={<ChevronLeftIcon />}
              onPress={form.changeServer}
              shape="pill"
              variant="tonal"
            />
          ) : (
            <Button
              accessibilityLabel={t('common.close')}
              disabled={state.isBusy}
              icon={<XIcon />}
              onPress={onLeave}
              shape="pill"
              variant="tonal"
            />
          )}
        </View>
      ) : null}
      <ScrollView
        automaticallyAdjustKeyboardInsets
        contentContainerClassName={
          isFoldSplit
            ? 'flex-grow flex-row items-center justify-center gap-8 px-8 pb-4'
            : 'flex-grow justify-between gap-8 pb-4'
        }
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View
          className={
            isFoldSplit
              ? 'flex-1 items-center justify-center gap-5 px-8 py-12'
              : `mx-auto ${CONTENT_WIDTH_CLASSES.compact} flex-grow items-center justify-center gap-5 px-8 py-12`
          }
        >
          <Image
            accessibilityIgnoresInvertColors
            className="size-20 rounded-2xl"
            source={getAppLogo()}
          />
          <ContentStack align="center" gap="item">
            <Typography.Title accessibilityRole="header" align="center">
              {title}
            </Typography.Title>
            {description ? (
              <Typography.Body align="center" tone="muted">
                {description}
              </Typography.Body>
            ) : null}
            {isPrivate ? <PrivateServerChip className="self-center" form={form} /> : null}
          </ContentStack>
        </View>
        <View
          className={
            isFoldSplit
              ? `mx-auto ${CONTENT_WIDTH_CLASSES.compact} flex-1 justify-center gap-4 px-6`
              : isWide
                ? `mx-auto ${CONTENT_WIDTH_CLASSES.compact} gap-4 px-6`
                : 'gap-4 px-6'
          }
        >
          {offersSso ? (
            <>
              <PrivateSsoButton form={form} onSignedIn={onSignedIn} />
              <PasswordSignInDivider />
            </>
          ) : null}
          {isPrivate ? <AccountSignInFields form={form} onSubmit={signIn} /> : null}
          <ContentStack gap="compact">
            {isPrivate && !server ? (
              <Button
                disabled={!form.canContinue}
                loading={form.isInspecting}
                onPress={() => void form.inspect()}
                size="lg"
                testID="account-private-continue"
              >
                {t('account.login.continue')}
              </Button>
            ) : (
              <Button
                disabled={!canSignIn}
                loading={form.submitting === 'password'}
                onPress={signIn}
                size="lg"
                variant={offersSso ? 'tonal' : 'default'}
              >
                {t(isExpired ? 'account.login.reSignIn' : 'account.login.signIn')}
              </Button>
            )}
            {!isExpired && !server ? (
              <Button disabled={form.isBusy} onPress={form.switchMethod} variant="ghost">
                {t(isPrivate ? 'account.login.cloud' : 'account.login.private')}
              </Button>
            ) : null}
            {isExpired ? (
              <Button disabled={state.isBusy} onPress={onLeave} variant="ghost">
                {t('account.signOut')}
              </Button>
            ) : null}
          </ContentStack>
        </View>
      </ScrollView>
    </View>
  );
}
