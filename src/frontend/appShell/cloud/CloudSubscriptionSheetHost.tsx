import { useToast } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { accountSignInHref, useAccount } from '@/frontend/appShell/account';
import { useCloud } from '@/frontend/hooks/useCloud';

import { selectCloudSubscriptionSummary } from './cloudSubscriptionSummary';
import { SubscriptionSheet, type SubscriptionSheetActionProps } from './SubscriptionSheet';
import { closeSubscriptionSheet, useSubscriptionSheetState } from './subscriptionSheetStore';

export function CloudSubscriptionSheetHost({
  actionProps,
}: {
  actionProps?: SubscriptionSheetActionProps;
}) {
  const sheet = useSubscriptionSheetState();
  const { cloud, state: cloudState } = useCloud();
  const { state: account } = useAccount();
  const router = useRouter();
  const { toast } = useToast();
  const { t } = useTranslation();
  const { isEnterprise, isSignedIn } = account;

  useEffect(() => {
    if (!sheet.open) return;
    if (isEnterprise) {
      closeSubscriptionSheet();
    } else if (isSignedIn) {
      void cloud.refresh('if-stale').catch(() => {});
    }
  }, [cloud, isEnterprise, isSignedIn, sheet.open]);

  if (isEnterprise) return null;

  const summary = selectCloudSubscriptionSummary(cloudState, {
    isEnterprise,
    requestedModelId: sheet.request?.modelId,
  });

  return (
    <SubscriptionSheet
      account={account}
      actionProps={{
        ...actionProps,
        onPrimaryAction:
          actionProps?.onPrimaryAction ??
          (() => toast.show({ label: t('cloud.sheet.checkoutComingSoon') })),
      }}
      onClose={closeSubscriptionSheet}
      onSignIn={() => {
        closeSubscriptionSheet();
        router.push(accountSignInHref('/settings'));
      }}
      open={sheet.open}
      request={sheet.request}
      summary={summary}
    />
  );
}
