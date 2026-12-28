import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import { Glyph, Section, Typography } from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';

import { withPolicy } from '@/frontend/components/Policy';
import { useI18n } from '@/frontend/i18n';
import type { ProviderConfigurationValue } from '@/frontend/types/providerConfiguration';

import { useProviderHeaderSheet } from '../../hooks/useProviderHeaderSheet';
import { ProviderHeaderSheet } from '../ProviderHeaderSheet';

/**
 * Custom HTTP headers sent with requests for this provider. Each entry opens a sheet
 * for editing, renaming, or removal when editable; organization providers hide values
 * when secrets are withheld.
 */
function HeadersSection({
  editable = true,
  revealsSecrets = true,
  value,
}: {
  editable?: boolean;
  revealsSecrets?: boolean;
  value: ProviderConfigurationValue;
}) {
  const { t } = useI18n();
  const sheet = useProviderHeaderSheet(value.extraHeaders, value.actions);
  const entries = Object.entries(value.extraHeaders);

  if (!editable && entries.length === 0) {
    return null;
  }

  return (
    <>
      <Section
        footer={editable ? t('settings.provider.config.customHeadersHint') : undefined}
        title={t('settings.provider.config.customHeaders')}
      >
        {entries.map(([name, headerValue]) => (
          <Section.Item
            description={
              <Typography.Description format={revealsSecrets ? 'code' : undefined}>
                {revealsSecrets ? headerValue : t('enterprise.managed.hidden')}
              </Typography.Description>
            }
            disabled={value.isBusy}
            key={name}
            label={name}
            onPress={editable ? () => sheet.startEdit(name, headerValue) : undefined}
            showChevron={editable}
            testID={`provider-header-row-${name}`}
          />
        ))}
        {editable ? (
          <Section.Item
            accessibilityLabel={t('settings.provider.config.customHeadersAdd')}
            disabled={value.isBusy}
            label={
              <Inline gap="compact">
                <Glyph icon={PlusIcon} size="control" />
                <Typography.Body>{t('settings.provider.config.customHeadersAdd')}</Typography.Body>
              </Inline>
            }
            onPress={sheet.startAdd}
            showChevron={false}
            testID="provider-header-add"
          />
        ) : null}
      </Section>
      {editable ? (
        <ProviderHeaderSheet
          disabled={value.isBusy || sheet.isSaving}
          hasError={sheet.hasError}
          isSaving={sheet.isSaving}
          nameError={sheet.nameError}
          onChange={sheet.change}
          onClose={sheet.close}
          onRemove={sheet.remove}
          onSubmit={sheet.submit}
          state={sheet.state}
          valueError={sheet.valueError}
        />
      ) : null}
    </>
  );
}

/** An organization's headers stay read-only and withheld when policy hides secrets. */
export const ProviderHeadersSection = withPolicy(HeadersSection, (policy) => ({
  editable: policy.canEdit('provider'),
  revealsSecrets: policy.revealsSecrets,
}));
