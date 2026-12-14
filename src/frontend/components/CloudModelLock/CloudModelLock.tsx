import LockIcon from '@cherrystudio/app-icons/icons/lock';
import { Badge } from '@cherrystudio/ui/components';

import type { CloudModelOffer } from '@/frontend/appShell/cloud';
import type { CloudAmdStatus } from '@/shared/contracts/cloud';

function getAmdLockLabelKey(status: CloudAmdStatus | undefined) {
  switch (status?.action) {
    case 'register':
      return 'cloud.amd.action.register';
    case 'login':
      return status.status === 'credential_invalid'
        ? 'cloud.amd.action.reverify'
        : 'cloud.amd.action.link';
    case 'continue':
      return 'cloud.amd.continue';
    case 'wait':
      return 'cloud.amd.action.wait';
    case 'contact_support':
      return 'cloud.amd.action.contactSupport';
    default:
      return 'cloud.amd.tag';
  }
}

export function getCloudModelLockLabelKey(offer: CloudModelOffer) {
  switch (offer.reason) {
    case 'signed_out':
      return offer.isAmd && offer.model.activation_required
        ? getAmdLockLabelKey(offer.amdStatus)
        : 'account.login.signIn';
    case 'reauth_required':
      return 'account.login.signIn';
    case 'subscription_required':
      return 'cloud.subscription';
    case 'activation_required':
      return offer.isAmd ? getAmdLockLabelKey(offer.amdStatus) : undefined;
    default:
      return undefined;
  }
}

export function CloudModelLock({ label }: { label?: string }) {
  if (!label) {
    return <Badge.Icon icon={LockIcon} testID="cloud-model-lock-icon" variant="muted" />;
  }

  return <CloudModelTag label={label} locked />;
}

export function CloudModelTag({ label, locked = false }: { label: string; locked?: boolean }) {
  return (
    <Badge
      icon={locked ? LockIcon : undefined}
      label={label}
      tone="warning"
      testID={locked ? 'cloud-model-lock-tag' : 'cloud-model-plan-tag'}
    />
  );
}
