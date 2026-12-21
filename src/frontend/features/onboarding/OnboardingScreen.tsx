import { FirstUse, Typography, useToast } from '@cherrystudio/ui/components';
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
import { useOnboardingProgress } from './setup/useOnboardingProgress';

type PendingAction = 'sign-in' | 'sso' | 'inspect' | 'byok' | 'skip' | 'continue';

/** Single-screen first-use setup: hero login with inline privacy consent, BYOK provider, private deployment, or skip. */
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

  const { advance, saveFailed, status } = progress;
  useFocusEffect(
    useCallback(() => {
      if (!done && !privacyPending && restored && !busy && !saveFailed) {
        void advance('completed');
      }
    }, [advance, busy, done, privacyPending, restored, saveFailed]),
  );

  if (done) return <Redirect href="/" />;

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

  const quietActions = (
    <FirstUse.QuietActions
      actions={[
        {
          disabled: busy || restored,
          label: t(isPrivate ? 'account.login.cloud' : 'account.login.private'),
          onPress: form.switchMethod,
          testID: 'onboarding-private-login',
        },
        {
          disabled: busy,
          label: t('onboarding.skipSetup'),
          onPress: () => void handleSkip(),
          testID: 'onboarding-skip',
        },
      ]}
    />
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
          {server.canUsePassword ? signInButton('secondary') : null}
        </>
      ) : (
        signInButton('primary')
      )}
      {quietActions}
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
      {quietActions}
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
      {quietActions}
    </>
  );

  return (
    <OnboardingPage
      description={
        isPrivate
          ? server
            ? undefined
            : t('account.login.privateDescription')
          : t('onboarding.intro.description')
      }
      footer={
        <>
          {privacyPending ? (
            <OnboardingPrivacyRow
              checked={privacyAccepted}
              disabled={busy}
              onToggle={() => setPrivacyAccepted((value) => !value)}
            />
          ) : null}
          {loginFooter}
          <Typography.Caption testID="onboarding-local-storage-notice">
            {t(isPrivate ? 'backup.warning.localOnly' : 'account.login.localStorageNotice')}
          </Typography.Caption>
        </>
      }
      onBack={!busy && !restored && isPrivate ? form.switchMethod : undefined}
      testID="onboarding-account"
      title={isPrivate ? t('account.login.private') : t('onboarding.welcome.title')}
      variant={isPrivate ? 'step' : 'welcome'}
    >
      {isPrivate ? (
        <ContentStack gap="group">
          <PrivateServerChip form={form} />
          <AccountSignInFields form={form} onSubmit={() => void signIn()} />
        </ContentStack>
      ) : null}
    </OnboardingPage>
  );
}
