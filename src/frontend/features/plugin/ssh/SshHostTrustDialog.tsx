import { Button, Dialog, Typography } from '@cherrystudio/ui/components';
import { Inline, ContentStack } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View } from 'react-native';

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
  const { t } = useTranslation();
  const changed = Boolean(profile.fingerprint && profile.fingerprint !== probe.fingerprint);
  return (
    <Dialog
      open
      title={t(changed ? 'ssh.hostKeyChanged' : 'ssh.trustTitle')}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <ScrollView className="max-h-96" contentContainerClassName="gap-4">
        <Typography.Compact
          selectable
          format="code"
        >{`${profile.username}@${profile.host}:${profile.port}`}</Typography.Compact>
        <Text className={changed ? 'text-sm text-destructive' : 'text-sm text-foreground'}>
          {t(changed ? 'ssh.hostKey.warning' : 'ssh.trustDescription', {
            target: `${profile.host}:${profile.port}`,
            fingerprint: probe.fingerprint,
          })}
        </Text>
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
      </ScrollView>
      <View className="gap-2 pt-4">
        <Button variant={changed ? 'destructive' : 'default'} onPress={onConfirm}>
          {t(changed ? 'ssh.hostKey.reviewed' : 'ssh.trust')}
        </Button>
        <Button variant="secondary" onPress={onClose}>
          {t('common.cancel')}
        </Button>
      </View>
    </Dialog>
  );
}
