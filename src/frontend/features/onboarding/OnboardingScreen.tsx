import { Button, FirstUse, Typography, useToast } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { Redirect, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  AccountSignInFields,
  PrivateServerChip,
  useAccount,
  useAccountSignInForm,
} from '@/frontend/appShell/account';
import { usePrivacyConsent } from '@/frontend/appShell/privacy';
import { usePreference } from '@/frontend/data';

import { OnboardingPage } from './components/OnboardingPage';
import { OnboardingPrivacyRow } from './setup/OnboardingPrivacyRow';
import { type OnboardingStatus, useOnboardingProgress } from './setup/useOnboardingProgress';

type OnboardingStep = 'welcome' | 'login';
type PendingAction = 'sign-in' | 'sso' | 'inspect' | 'byok' | 'skip' | 'continue';

const LOGIN_RESUMABLE_STATUSES = new Set<OnboardingStatus>([
  'privacy',
  'login',
  'permissions',
  'notifications',
  'pending',
]);

/** Two-step first-use setup: welcome + inline privacy, then account sign-in or BYOK provider. */
export function OnboardingScreen() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const router = useRouter();
  const progress = useOnboardingProgress();
  const privacy = usePrivacyConsent();
  const privacyPending = privacy.isPending;
  const [analyticsEnabled] = usePreference('app.privacy.data_collection.enabled');
  const [privacyAccepted, setPrivacyAccepted] = useState(analyticsEnabled);
  const { account, state } = useAccount();
  const form = useAccountSignInForm({
    isBusy: progress.isSaving || privacy.isSaving,
    returnTo: '/onboarding',
  });
  const { isPrivate, isBusy: formBusy, server } = form;
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const activeAction = useRef(false);
  const restored = state.isSignedIn || state.isEnterprise;
  const done = progress.status === 'completed' || progress.status === 'skipped';
  const busy = progress.isSaving || privacy.isSaving || formBusy || pendingAction !== null;

  const [step, setStep] = useState<OnboardingStep>(() =>
    !privacyPending && LOGIN_RESUMABLE_STATUSES.has(progress.status) ? 'login' : 'welcome',
  );
  const [seenPrivacyPending, setSeenPrivacyPending] = useState(privacyPending);
  if (seenPrivacyPending !== privacyPending) {
    setSeenPrivacyPending(privacyPending);
    if (!seenPrivacyPending && privacyPending && step !== 'welcome') setStep('welcome');
  }

  const { advance, saveFailed, status } = progress;
  useFocusEffect(
    useCallback(() => {
      if (!done && step === 'login' && !privacyPending && restored && !busy && !saveFailed) {
        void advance('completed');
      }
    }, [advance, busy, done, privacyPending, restored, saveFailed, step]),
  );

  if (done) return <Redirect href="/" />;

  const isWelcome = step === 'welcome';

  const commitPrivacyChoice = async () => {
    if (!privacyPending) return true;
    const saved = await (privacyAccepted ? privacy.accept() : privacy.decline());
    if (!saved) toast.show({ label: t('privacyConsent.saveFailed'), variant: 'danger' });
    return saved;
  };

  const prepareAuthAction = async () => {
    if (!(await commitPrivacyChoice())) return false;
    if (status !== 'login' && !(await progress.advance('login'))) return false;
    return true;
  };

  const runAction = async (action: PendingAction, work: () => Promise<void>) => {
    if (busy || activeAction.current) return;
    activeAction.current = true;
    setPendingAction(action);
    try {
      await work();
    } finally {
      activeAction.current = false;
      setPendingAction(null);
    }
  };

  const signIn = () =>
    runAction('sign-in', async () => {
      if (!(await prepareAuthAction())) return;
      if (await form.signIn()) await progress.advance('completed');
    });

  const signInSso = () =>
    runAction('sso', async () => {
      if (!(await prepareAuthAction())) return;
      if (await form.signInSso()) await progress.advance('completed');
    });

  const inspectPrivateServer = () =>
    runAction('inspect', async () => {
      if (!(await prepareAuthAction())) return;
      await form.inspect();
    });

  const openOwnProviderSetup = () =>
    runAction('byok', async () => {
      if (!(await commitPrivacyChoice())) return;
      account.dismissPrompt();
      if (await progress.advance('pending')) router.replace('/onboarding/provider');
    });

  const handleSkip = () =>
    runAction('skip', async () => {
      if (!(await commitPrivacyChoice())) return;
      account.dismissPrompt();
      await progress.skip();
    });

  const continueRestored = () =>
    runAction('continue', async () => {
      if (!(await commitPrivacyChoice())) return;
      await progress.advance('completed');
    });

  const signInButton = (variant: 'primary' | 'secondary') => (
    <FirstUse.Button
      disabled={busy || restored || !form.canSignIn}
      loading={form.submitting === 'password' || pendingAction === 'sign-in'}
      onPress={() => void signIn()}
      testID="onboarding-sign-in"
      variant={variant}
    >
      {t('account.login.signIn')}
    </FirstUse.Button>
  );

  const switchMethodButton = (
    <FirstUse.QuietAction
      disabled={busy || restored}
      onPress={form.switchMethod}
      testID="onboarding-private-login"
    >
      {t(isPrivate ? 'account.login.cloud' : 'account.login.private')}
    </FirstUse.QuietAction>
  );

  const loginFooter = restored ? (
    <FirstUse.Button
      loading={pendingAction === 'continue' || progress.isSaving}
      onPress={() => void continueRestored()}
      testID="onboarding-continue"
    >
      {t('onboarding.continue')}
    </FirstUse.Button>
  ) : isPrivate && server ? (
    <>
      {server.sso ? (
        <>
          <FirstUse.Button
            disabled={busy}
            loading={form.submitting === 'sso' || pendingAction === 'sso'}
            onPress={() => void signInSso()}
            testID="onboarding-sso"
          >
            {t('account.login.sso')}
          </FirstUse.Button>
          {signInButton('secondary')}
        </>
      ) : (
        signInButton('primary')
      )}
      {switchMethodButton}
    </>
  ) : isPrivate ? (
    <>
      <FirstUse.Button
        disabled={busy || !form.canContinue}
        loading={form.isInspecting || pendingAction === 'inspect'}
        onPress={() => void inspectPrivateServer()}
        testID="onboarding-private-continue"
      >
        {t('account.login.continue')}
      </FirstUse.Button>
      {switchMethodButton}
    </>
  ) : (
    <>
      {signInButton('primary')}
      <FirstUse.Button
        disabled={busy}
        loading={pendingAction === 'byok'}
        onPress={() => void openOwnProviderSetup()}
        testID="onboarding-use-own-provider"
        variant="secondary"
      >
        {t('onboarding.account.useOwnProvider')}
      </FirstUse.Button>
      {switchMethodButton}
    </>
  );

  const handleBack =
    isWelcome || busy || restored
      ? undefined
      : isPrivate
        ? form.switchMethod
        : privacyPending
          ? () => setStep('welcome')
          : undefined;

  return (
    <OnboardingPage
      description={
        isWelcome
          ? t('onboarding.intro.description')
          : !isPrivate
            ? t('account.login.description')
            : server
              ? undefined
              : t('account.login.privateDescription')
      }
      footer={
        isWelcome ? (
          <>
            <OnboardingPrivacyRow
              checked={privacyAccepted}
              disabled={busy}
              onToggle={() => setPrivacyAccepted((value) => !value)}
            />
            <FirstUse.Button
              loading={busy}
              onPress={() => setStep('login')}
              testID="onboarding-start"
            >
              {t('onboarding.intro.start')}
            </FirstUse.Button>
          </>
        ) : (
          loginFooter
        )
      }
      headerAction={
        !isWelcome && !restored ? (
          <Button
            disabled={busy}
            loading={pendingAction === 'skip'}
            onPress={() => void handleSkip()}
            size="sm"
            testID="onboarding-skip"
            variant="ghost"
          >
            {t('onboarding.skipSetup')}
          </Button>
        ) : undefined
      }
      onBack={handleBack}
      testID={isWelcome ? 'onboarding-welcome' : 'onboarding-account'}
      title={
        isWelcome
          ? t('onboarding.welcome.title')
          : t(isPrivate ? 'account.login.private' : 'onboarding.account.title')
      }
      variant={isWelcome ? 'welcome' : 'step'}
    >
      {isWelcome ? null : isPrivate ? (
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
