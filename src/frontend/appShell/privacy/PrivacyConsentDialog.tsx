import { Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { Button, Dialog } from '@cherrystudio/ui/shell';
import { useTranslation } from 'react-i18next';

import { getLegalLinkUrl } from '@/frontend/utils/legalLinks';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';

/** Consent must be saved before closing, including when Android Back is pressed. */
const ignoreClose = () => undefined;

type PrivacyConsentDialogProps = {
  isSaving: boolean;
  onAccept: () => void;
  onDecline: () => void;
  open: boolean;
};

export function PrivacyConsentDialog({
  isSaving,
  onAccept,
  onDecline,
  open,
}: PrivacyConsentDialogProps) {
  const { i18n, t } = useTranslation();
  const policyUrl = getLegalLinkUrl('privacyPolicy', {
    language: i18n.resolvedLanguage ?? i18n.language,
  });

  return (
    <Dialog
      onOpenChange={ignoreClose}
      open={open}
      testID="privacy-consent-dialog"
      title={t('privacyConsent.title')}
    >
      <ContentStack gap="compact">
        <Typography.Body tone="muted">{t('privacyConsent.intro')}</Typography.Body>
        <ContentStack align="start">
          <Button
            accessibilityRole="link"
            onPress={() => void openExternalUrl(policyUrl)}
            size="inline"
            underline
            variant="link"
          >
            {t('privacyConsent.readPolicy')}
          </Button>
        </ContentStack>
      </ContentStack>
      <ContentStack gap="item">
        <Button disabled={isSaving} loading={isSaving} onPress={onAccept}>
          {t('privacyConsent.accept')}
        </Button>
        <Button
          disabled={isSaving}
          onPress={onDecline}
          testID="privacy-consent-decline"
          variant="ghost"
        >
          {t('privacyConsent.decline')}
        </Button>
      </ContentStack>
    </Dialog>
  );
}
