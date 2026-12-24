import { Button, Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';

import { useClipboard } from '@/frontend/hooks/useClipboard';
import { useI18n } from '@/frontend/i18n';

export function ProviderRequestUrl({
  url,
  label,
  disabled = false,
}: {
  url: string;
  label?: string;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const copyToClipboard = useClipboard();
  const title = label ?? t('settings.provider.apiService.requestUrl');

  async function copyUrl() {
    await copyToClipboard(url, {
      success: t('settings.provider.apiService.urlCopied'),
      failure: t('settings.provider.apiService.urlCopyFailed'),
    });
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
