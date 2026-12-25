import { FirstUse, Typography, useToast } from '@cherrystudio/ui/components';

import { Trans, useI18n } from '@/frontend/i18n';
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
  const { locale, t } = useI18n();
  const { toast } = useToast();

  const openPolicy = () => {
    void openExternalUrl(
      getLegalLinkUrl('privacyPolicy', {
        language: locale,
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
      />
    </FirstUse.Consent>
  );
}
