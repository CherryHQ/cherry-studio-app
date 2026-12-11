import { Section, useAlert, useToast } from '@cherrystudio/ui/components';
import { loggerService } from '@logger';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState } from 'react-native';

import { useCloud } from '@/frontend/hooks/useCloud';
import { openSystemBrowserUrl } from '@/frontend/utils/openExternalUrl';
import type { AccountModule, AccountState } from '@/shared/contracts/account';
import type { CloudAccountClosureTarget, CloudModule } from '@/shared/contracts/cloud';

const logger = loggerService.withContext('CloudAccountClosureRow');

function isCnCloudAccount(state: AccountState): boolean {
  return state.isSignedIn && state.region === 'CN' && !state.isEnterprise && !state.privateAddress;
}

/** The visit can outlive the settings route. End it on the first return or identity change. */
async function visitAccountCenter(cloud: CloudModule, target: CloudAccountClosureTarget) {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  let hasBackgrounded = false;
  const foreground = AppState.addEventListener('change', (state) => {
    if (state === 'background') hasBackgrounded = true;
    if (state === 'active' && hasBackgrounded) resolve(true);
  });
  const unsubscribe = cloud.subscribe(() => {
    if (cloud.getState().accountClosure?.target !== target) resolve(false);
  });
  try {
    await openSystemBrowserUrl(`${target.apiOrigin}/account/security`);
    return await promise;
  } finally {
    foreground.remove();
    unsubscribe();
  }
}

export function CloudAccountClosureRow({
  account,
  state: accountState,
}: {
  account: AccountModule;
  state: AccountState;
}) {
  const { t } = useTranslation();
  const { alert } = useAlert();
  const { toast } = useToast();
  const { cloud, state } = useCloud({ enabled: isCnCloudAccount(accountState) });
  const target = state.accountClosure?.target;
  const working = useRef(false);

  useFocusEffect(
    useCallback(() => {
      if (target) void cloud.refreshAccountClosure(target);
    }, [cloud, target]),
  );

  function isCurrent(target: CloudAccountClosureTarget) {
    const current = account.getState();
    return (
      isCnCloudAccount(current) &&
      !current.isBusy &&
      cloud.getState().accountClosure?.target === target
    );
  }

  async function openAccountCenter(target: CloudAccountClosureTarget) {
    if (working.current || !isCurrent(target)) return;
    working.current = true;
    try {
      const before = await cloud.readAccountClosureStatus(target);
      if (!isCurrent(target) || !(await cloud.refreshAccountClosure(target)) || !isCurrent(target))
        return;
      const returned = await visitAccountCenter(cloud, target).catch((error: unknown) => {
        logger.error('Could not open Cloud Account Center', error as Error);
        if (isCurrent(target)) {
          toast.show({ label: t('account.deleteAccountOpenError'), variant: 'danger' });
        }
        return false;
      });
      if (!returned || !isCurrent(target)) return;

      const after = await cloud.readAccountClosureStatus(target);
      if (
        isCurrent(target) &&
        (after === 'ACCOUNT_CLOSED' || (after === 'ACCOUNT_DISABLED' && before === 'active'))
      ) {
        await account.signOut();
        toast.show({ label: t('account.accountClosedToast'), variant: 'success' });
      }
    } catch (error) {
      logger.error('Could not finish Cloud account closure check', error as Error);
    } finally {
      working.current = false;
    }
  }

  async function requestAccountClosure(target: CloudAccountClosureTarget) {
    if (working.current || !isCurrent(target)) return;
    working.current = true;
    try {
      if (!(await cloud.refreshAccountClosure(target)) || !isCurrent(target)) return;
      alert.confirm({
        title: t('account.deleteAccount'),
        description: t('account.deleteAccountConfirm.description'),
        confirmLabel: t('account.deleteAccountConfirm.continue'),
        role: 'destructive',
        onConfirm: () => openAccountCenter(target),
      });
    } finally {
      working.current = false;
    }
  }

  if (!target || !state.accountClosure?.enabled) return null;
  return (
    <Section.Item
      destructive
      disabled={accountState.isBusy}
      label={t('account.deleteAccount')}
      onPress={() => void requestAccountClosure(target)}
      showChevron={false}
      testID="profile-delete-account"
    />
  );
}
