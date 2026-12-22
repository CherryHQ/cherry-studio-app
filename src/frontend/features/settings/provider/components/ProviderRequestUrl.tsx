import { Button, useToast, Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import * as Clipboard from 'expo-clipboard';
import { useTranslation } from 'react-i18next';

export function ProviderRequestUrl({
  url,
  label,
  disabled = false,
}: {
  url: string;
  label?: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const title = label ?? t('settings.provider.apiService.requestUrl');

  async function copyUrl() {
    try {
      await Clipboard.setStringAsync(url);
      toast.show({ label: t('settings.provider.apiService.urlCopied'), variant: 'success' });
    } catch {
      toast.show({ label: t('settings.provider.apiService.urlCopyFailed'), variant: 'danger' });
    }
  }

  return (
    <ContentStack gap="tight">
      <Inline gap="item" justify="between">
        <Typography.Caption fit="remaining">{title}</Typography.Caption>
        <Button
          accessibilityLabel={t('settings.provider.apiService.copyUrl', { label: title })}
          disabled={disabled}
          onPress={() => void copyUrl()}
          size="inline"
          variant="link"
        >
          {t('common.copy')}
        </Button>
      </Inline>
      <Typography.Caption format="code">{url}</Typography.Caption>
    </ContentStack>
  );
}
