import { Button, Input, Typography, Section } from '@cherrystudio/ui/components';
import { useState } from 'react';

import { useI18n } from '@/frontend/i18n';
import type { ProviderSignInPrompt } from '@/shared/contracts/providerAccounts';

/** The field draft stays in this leaf and is discarded when its login step ends. */
export function ProviderSignInPromptRow({
  prompt,
  onAnswer,
}: {
  prompt: ProviderSignInPrompt;
  onAnswer(value: string): void;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState('');
  const enterprise = prompt.type === 'enterprise-domain';
  return (
    <Section.Fields layout="prompt">
      <Typography.Body>
        {t(
          enterprise
            ? 'settings.provider.account.enterpriseDomain'
            : 'settings.provider.account.authorizationCode',
        )}
      </Typography.Body>
      {!enterprise ? (
        <Typography.Description>
          {t('settings.provider.account.authorizationCodeHint')}
        </Typography.Description>
      ) : null}
      <Input
        accessibilityLabel={t(
          enterprise
            ? 'settings.provider.account.enterpriseDomain'
            : 'settings.provider.account.authorizationCode',
        )}
        {...(enterprise
          ? { autoCapitalize: 'none' as const, autoCorrect: false }
          : {
              type: 'password' as const,
              visibilityAccessibilityLabels: {
                hide: t('plugins.hideCredential'),
                show: t('plugins.showCredential'),
              },
            })}
        onChangeText={setValue}
        placeholder={enterprise ? t('settings.provider.account.enterpriseDomainHint') : undefined}
        value={value}
      />
      <Button disabled={!value.trim()} onPress={() => onAnswer(value.trim())}>
        <Button.Label>{t('common.ok')}</Button.Label>
      </Button>
    </Section.Fields>
  );
}
