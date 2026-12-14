import { Typography } from '@cherrystudio/ui/components';
import { Button, Dialog, Input, TextField, useToast } from '@cherrystudio/ui/shell';
import { randomUUID } from 'expo-crypto';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';

import { useBackendModule } from '@/frontend/data';
import { useSshAuthentication } from '@/frontend/hooks/ssh';
import type { DefaultSshFailure } from '@/shared/contracts/ssh';
import type { SshAuthenticationRequest } from '@/shared/data/types/ssh';

const defaultTargetNoticeKeys = {
  missing: 'ssh.defaultTargetCleared.missing',
  disabled: 'ssh.defaultTargetCleared.disabled',
  'host-key': 'ssh.defaultTargetCleared.hostKey',
} as const satisfies Record<DefaultSshFailure, string>;

/** Backend-owned authentication queue, presented outside model and transcript state. */
export function SshAuthenticationDialog() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const ssh = useBackendModule('ssh');
  const notices = useSyncExternalStore(
    ssh.subscribeDefaultTargetNotices,
    ssh.getDefaultTargetNotices,
  );
  useEffect(() => {
    for (const { id } of notices) {
      const notice = ssh.takeDefaultTargetNotice(id);
      if (notice)
        toast.show({ label: t(defaultTargetNoticeKeys[notice.reason]), variant: 'warning' });
    }
  }, [notices, ssh, t, toast]);
  const requests = useSshAuthentication();
  const pending = requests[0];
  return pending ? <AuthenticationForm key={pending.id} request={pending} /> : null;
}

function AuthenticationForm({ request }: { request: SshAuthenticationRequest }) {
  const { t } = useTranslation();
  const ssh = useBackendModule('ssh');
  const [responses, setResponses] = useState(() => request.prompts.map(() => ''));
  const [fields] = useState(() =>
    request.prompts.map((prompt) => ({ ...prompt, id: randomUUID() })),
  );
  const [invalid, setInvalid] = useState(false);
  function respond(value: string[] | null) {
    if (
      value &&
      value.some((item) => new TextEncoder().encode(item).length > 4096 || item.includes('\0'))
    ) {
      setInvalid(true);
      return;
    }
    ssh.respondAuthentication(request.id, value);
    setResponses(request.prompts.map(() => ''));
  }
  return (
    <Dialog
      open
      title={t('ssh.auth.title')}
      onOpenChange={(open) => {
        if (!open) respond(null);
      }}
    >
      <ScrollView
        className="max-h-96"
        contentContainerClassName="gap-4"
        keyboardShouldPersistTaps="handled"
      >
        <Typography.Compact selectable format="code">
          {request.destination}
        </Typography.Compact>
        <Typography.Description>{t('ssh.auth.notice')}</Typography.Description>
        {request.name ? <Typography.Body>{request.name}</Typography.Body> : null}
        {request.instruction ? (
          <Typography.Compact>{request.instruction}</Typography.Compact>
        ) : null}
        {fields.map((prompt, index) => (
          <TextField key={prompt.id} invalid={invalid}>
            <TextField.Label>{prompt.text || t('ssh.auth.response')}</TextField.Label>
            <Input
              accessibilityLabel={prompt.text || t('ssh.auth.response')}
              {...(prompt.echo
                ? { type: 'text' as const, autoCapitalize: 'none' as const, autoCorrect: false }
                : {
                    type: 'password' as const,
                    visibilityAccessibilityLabels: {
                      hide: t('ssh.hidePassword'),
                      show: t('ssh.showPassword'),
                    },
                  })}
              autoComplete="off"
              textContentType="none"
              maxLength={4096}
              value={responses[index]}
              onChangeText={(value) => {
                setResponses((current) =>
                  current.map((item, position) => (position === index ? value : item)),
                );
                setInvalid(false);
              }}
            />
          </TextField>
        ))}
        {invalid ? (
          <Typography.Compact tone="destructive">{t('ssh.error.invalidInput')}</Typography.Compact>
        ) : null}
      </ScrollView>
      <View className="gap-2 pt-4">
        <Button onPress={() => respond(responses)}>{t('common.ok')}</Button>
        <Button variant="secondary" onPress={() => respond(null)}>
          {t('common.cancel')}
        </Button>
      </View>
    </Dialog>
  );
}
