import { Button, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import {
  AccountSignInFields,
  PrivateServerChip,
  useAccount,
  useAccountSignInForm,
} from '@/frontend/appShell/account';

import { OnboardingButton, OnboardingPage } from '../components/OnboardingPage';
import type { OnboardingProgress } from './useOnboardingProgress';

export function AccountOnboardingStep({ progress }: { progress: OnboardingProgress }) {
  const { t } = useTranslation();
  const { account, state } = useAccount();
  const form = useAccountSignInForm({ isBusy: progress.isSaving, returnTo: '/onboarding' });
  const { isPrivate, isBusy: busy, server } = form;
  const restored = state.isSignedIn || state.isEnterprise;
  const { advance, saveFailed } = progress;
  useFocusEffect(
    useCallback(() => {
      if (restored && !busy && !saveFailed) void advance('completed');
    }, [advance, busy, restored, saveFailed]),
  );

  const signIn = async () => {
    if (await form.signIn()) await progress.advance('completed');
  };
  const signInSso = async () => {
    if (await form.signInSso()) await progress.advance('completed');
  };
  const signInButton = (variant: 'primary' | 'secondary') => (
    <OnboardingButton
      disabled={restored || !form.canSignIn}
      loading={form.submitting === 'password' || progress.isSaving}
      onPress={() => void signIn()}
      testID="onboarding-sign-in"
      variant={variant}
    >
      {t('account.login.signIn')}
    </OnboardingButton>
  );
  const footer = restored ? (
    <OnboardingButton
      loading={progress.isSaving}
      onPress={() => void progress.advance('completed')}
    >
      {t('onboarding.continue')}
    </OnboardingButton>
  ) : isPrivate && server ? (
    server.sso ? (
      <>
        <OnboardingButton
          disabled={busy}
          loading={form.submitting === 'sso'}
          onPress={() => void signInSso()}
          testID="onboarding-sso"
        >
          {t('account.login.sso')}
        </OnboardingButton>
        {signInButton('secondary')}
      </>
    ) : (
      signInButton('primary')
    )
  ) : (
    <>
      {isPrivate ? (
        <OnboardingButton
          disabled={!form.canContinue}
          loading={form.isInspecting}
          onPress={() => void form.inspect()}
          testID="onboarding-private-continue"
        >
          {t('account.login.continue')}
        </OnboardingButton>
      ) : (
        signInButton('primary')
      )}
      <OnboardingButton
        disabled={busy || restored}
        onPress={form.switchMethod}
        testID="onboarding-private-login"
        variant="secondary"
      >
        {t(isPrivate ? 'account.login.cloud' : 'account.login.private')}
      </OnboardingButton>
    </>
  );
  return (
    <OnboardingPage
      description={
        !isPrivate
          ? t('account.login.description')
          : server
            ? undefined
            : t('account.login.privateDescription')
      }
      footer={footer}
      headerAction={
        !restored ? (
          <Button
            disabled={busy}
            onPress={() => {
              account.dismissPrompt();
              void progress.advance('pending');
            }}
            size="sm"
            variant="ghost"
            testID="onboarding-skip-login"
          >
            {t('account.login.skip')}
          </Button>
        ) : undefined
      }
      onBack={busy || restored ? undefined : () => void progress.advance('notifications')}
      step={{ current: 4, total: 4, label: t('onboarding.preparation.step', { current: 4 }) }}
      testID="onboarding-account"
      title={t(isPrivate ? 'account.login.private' : 'onboarding.account.title')}
    >
      {isPrivate ? (
        <ContentStack gap="group">
          <PrivateServerChip form={form} />
          <AccountSignInFields form={form} onSubmit={() => void signIn()} />
        </ContentStack>
      ) : (
        <Typography.Description>{t('onboarding.account.sdkHint')}</Typography.Description>
      )}
    </OnboardingPage>
  );
}
