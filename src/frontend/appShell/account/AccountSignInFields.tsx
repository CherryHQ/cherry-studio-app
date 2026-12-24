import { Input, TextField } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { type TextInputInstance } from 'react-native';

import type { useAccountSignInForm } from './useAccountSignInForm';

/**
 * The deployment address until it is reached, then the username and password it accepts; nothing
 * for a deployment that requires single sign-on.
 */
export function AccountSignInFields({
  form,
  onSubmit,
}: {
  form: ReturnType<typeof useAccountSignInForm>;
  /** Submits the password; address entry continues to the deployment instead. */
  onSubmit: () => void;
}) {
  const { t } = useTranslation();
  const passwordInput = useRef<TextInputInstance>(null);
  if (!form.server) {
    return (
      <TextField disabled={form.isBusy}>
        <TextField.Label>{t('account.address')}</TextField.Label>
        <Input
          accessibilityLabel={t('account.address')}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          onChangeText={form.setAddress}
          value={form.address}
          onSubmitEditing={() => void form.inspect()}
          returnKeyType="go"
          testID="account-private-address"
        />
      </TextField>
    );
  }
  if (!form.server.canUsePassword) return null;
  return (
    <ContentStack gap="group">
      <TextField disabled={form.isBusy || form.isUsernameLocked}>
        <TextField.Label>{t('account.username')}</TextField.Label>
        <Input
          accessibilityLabel={t('account.username')}
          autoCapitalize="none"
          autoComplete="username"
          autoCorrect={false}
          onChangeText={form.setUsername}
          value={form.username}
          onSubmitEditing={() => passwordInput.current?.focus()}
          returnKeyType="next"
          submitBehavior="submit"
        />
      </TextField>
      <TextField disabled={form.isBusy}>
        <TextField.Label>{t('account.password')}</TextField.Label>
        <Input
          accessibilityLabel={t('account.password')}
          autoComplete="current-password"
          onChangeText={form.setPassword}
          value={form.password}
          ref={passwordInput}
          returnKeyType="go"
          onSubmitEditing={onSubmit}
          type="password"
          textContentType="password"
          visibilityAccessibilityLabels={{
            hide: t('account.hidePassword'),
            show: t('account.showPassword'),
          }}
        />
      </TextField>
    </ContentStack>
  );
}
