import { Section, useToast } from '@cherrystudio/ui/components';
import { loggerService } from '@logger';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { useCloud } from '@/frontend/hooks/useCloud';
import { openSystemBrowserUrl } from '@/frontend/utils/openExternalUrl';
import type { AccountState } from '@/shared/contracts/account';
import type { CloudAccountClosureTarget } from '@/shared/contracts/cloud';

const logger = loggerService.withContext('CloudAccountClosureRow');

function isCnCloudAccount(state: AccountState): boolean {
  return state.isSignedIn && state.region === 'CN' && !state.isEnterprise && !state.privateAddress;
}

export function CloudAccountClosureRow({ state: accountState }: { state: AccountState }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { cloud, state } = useCloud({ enabled: isCnCloudAccount(accountState) });
  const target = state.accountClosure?.target;
  const working = useRef(false);

  useFocusEffect(
    useCallback(() => {
      if (target) void cloud.refreshAccountClosure(target);
    }, [cloud, target]),
  );

  async function openAccountCenter(target: CloudAccountClosureTarget) {
    if (working.current || accountState.isBusy || !isCnCloudAccount(accountState)) return;
    working.current = true;
    try {
      await openSystemBrowserUrl(`${target.apiOrigin}/account/security`);
    } catch (error) {
      logger.error('Could not open Cloud Account Center', error as Error);
      toast.show({ label: t('account.deleteAccountOpenError'), variant: 'danger' });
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
      onPress={() => void openAccountCenter(target)}
      testID="profile-delete-account"
    />
  );
}
