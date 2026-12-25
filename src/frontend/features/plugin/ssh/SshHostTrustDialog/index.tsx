import { Button, Dialog, Typography } from '@cherrystudio/ui/components';
import { Inline, ContentStack } from '@cherrystudio/ui/layout';

import { useI18n } from '@/frontend/i18n';
import type { SshHostProbe } from '@/shared/contracts/ssh';
import type { SshProfile } from '@/shared/data/types/ssh';

export function SshHostTrustDialog({
  profile,
  probe,
  onClose,
  onConfirm,
}: {
  profile: SshProfile;
  probe: SshHostProbe;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  const changed = Boolean(profile.fingerprint && profile.fingerprint !== probe.fingerprint);
  return (
    <Dialog
      open
      title={t(changed ? 'ssh.hostKeyChanged' : 'ssh.trustTitle')}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Body gap="group">
        <Typography.Compact
          selectable
          format="code"
        >{`${profile.username}@${profile.host}:${profile.port}`}</Typography.Compact>
        <Typography.Compact tone={changed ? 'destructive' : 'default'}>
          {changed
            ? t('ssh.hostKey.warning')
            : t('ssh.trustDescription', {
                target: `${profile.host}:${profile.port}`,
                fingerprint: probe.fingerprint,
              })}
        </Typography.Compact>
        {changed ? (
          <Inline align="stretch" gap="group">
            <ContentStack gap="compact" size="remaining">
              <Typography.Compact>{t('ssh.hostKey.previous')}</Typography.Compact>
              <Typography.Description selectable format="code">
                {profile.fingerprint}
              </Typography.Description>
            </ContentStack>
            <ContentStack gap="compact" size="remaining">
              <Typography.Compact>{t('ssh.hostKey.new')}</Typography.Compact>
              <Typography.Compact selectable format="code" tone="destructive">
                {probe.fingerprint}
              </Typography.Compact>
            </ContentStack>
          </Inline>
        ) : null}
      </Dialog.Body>
      <Dialog.Actions>
        <Button variant={changed ? 'destructive' : 'default'} onPress={onConfirm}>
          {t(changed ? 'ssh.hostKey.reviewed' : 'ssh.trust')}
        </Button>
        <Button variant="secondary" onPress={onClose}>
          {t('common.cancel')}
        </Button>
      </Dialog.Actions>
    </Dialog>
  );
}
