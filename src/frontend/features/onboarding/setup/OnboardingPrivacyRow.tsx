import { FirstUse, Typography, useToast } from '@cherrystudio/ui/components';
import { Trans, useTranslation } from 'react-i18next';

import { getLegalLinkUrl } from '@/frontend/utils/legalLinks';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';

export function OnboardingPrivacyRow({
  checked,
  disabled,
  onToggle,
}: {
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const { i18n, t } = useTranslation();
  const { toast } = useToast();

  const openPolicy = () => {
    void openExternalUrl(
      getLegalLinkUrl('privacyPolicy', {
        language: i18n.resolvedLanguage ?? i18n.language,
      }),
    ).catch(() => toast.show({ label: t('onboarding.linkFailed'), variant: 'danger' }));
  };

  return (
    <FirstUse.Consent
      accessibilityLabel={t('onboarding.privacy.acceptPolicy')}
      checked={checked}
      controlTestID="onboarding-analytics"
      disabled={disabled}
      onPress={onToggle}
    >
      <Trans
        components={{
          policy: (
            <Typography.Span
              accessibilityRole="link"
              onPress={openPolicy}
              testID="onboarding-privacy-link"
              tone="link"
              underline
            />
          ),
        }}
        i18nKey="onboarding.privacy.agreementWithLink"
        t={t}
      />
    </FirstUse.Consent>
  );
}
