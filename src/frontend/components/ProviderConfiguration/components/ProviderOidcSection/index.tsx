import { Section } from '@cherrystudio/ui/components';
import { useState } from 'react';

import { useI18n } from '@/frontend/i18n';
import type { ProviderOidc } from '@/frontend/types/providerConfiguration';
import {
  DEFAULT_OIDC_SCOPE,
  OidcSettingsSchema,
  type OidcField,
} from '@/shared/utils/oidcSettings';

import { useProviderSheetSave } from '../../hooks/useProviderSheetSave';
import { ProviderValueSheet } from '../ProviderValueSheet';

const LABELS = {
  issuer: 'settings.provider.oidc.issuer',
  clientId: 'settings.provider.oidc.clientId',
  scope: 'settings.provider.oidc.scope',
} as const;
const FIELDS = ['issuer', 'clientId', 'scope'] as const;

type Edit = { field: OidcField; open: boolean; text: string; touched: boolean };

/** The identity provider an account sign-in uses. Locked while signed in: the grant belongs to it. */
export function ProviderOidcSection({
  disabled,
  oidc,
  redirectUrl,
  signedIn = false,
}: {
  disabled: boolean;
  oidc: ProviderOidc;
  redirectUrl?: string;
  signedIn?: boolean;
}) {
  const { t } = useI18n();
  const [edit, setEdit] = useState<Edit | null>(null);
  const closeEdit = () => setEdit((current) => current && { ...current, open: false });
  const save = useProviderSheetSave(closeEdit);
  const parsed = edit ? OidcSettingsSchema.shape[edit.field].safeParse(edit.text) : undefined;
  const errors = {
    issuer: t('settings.provider.oidc.invalidIssuer'),
    clientId: t('settings.provider.oidc.invalidClientId'),
    scope: undefined,
  };

  function submit() {
    if (!edit?.open || disabled || !parsed?.success) return;
    const { field } = edit;
    const value = parsed.data;
    save.submit(() => oidc.save({ ...oidc.config, [field]: value }));
  }

  return (
    <>
      <Section
        title={t('settings.provider.oidc.title')}
        footer={
          signedIn
            ? t('settings.provider.oidc.locked')
            : redirectUrl
              ? t('settings.provider.oidc.help', { redirectUrl })
              : undefined
        }
      >
        {FIELDS.map((field) => (
          <Section.Item
            key={field}
            description={
              oidc.config[field] ||
              (field === 'scope' ? DEFAULT_OIDC_SCOPE : t('settings.provider.config.notSet'))
            }
            disabled={disabled || signedIn}
            label={t(LABELS[field])}
            onPress={() =>
              setEdit({ field, open: true, text: oidc.config[field] ?? '', touched: false })
            }
            showChevron
            testID={`provider-oidc-${field}`}
          />
        ))}
      </Section>
      {edit ? (
        <ProviderValueSheet
          description={
            edit.field === 'scope'
              ? t('settings.provider.oidc.scopeHelp', { scope: DEFAULT_OIDC_SCOPE })
              : undefined
          }
          error={edit.touched && !parsed?.success ? errors[edit.field] : undefined}
          isSaving={disabled || save.isSaving}
          keyboardType={edit.field === 'issuer' ? 'url' : undefined}
          label={t(LABELS[edit.field])}
          onChangeText={(text) =>
            setEdit((current) => current && { ...current, text, touched: true })
          }
          onClose={closeEdit}
          onSubmit={submit}
          open={edit.open}
          placeholder={edit.field === 'issuer' ? 'https://' : undefined}
          submitDisabled={!parsed?.success}
          testID="provider-oidc-sheet"
          title={t(LABELS[edit.field])}
          value={edit.text}
        />
      ) : null}
    </>
  );
}
