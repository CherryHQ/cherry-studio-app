import { Button } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

export function TeamCatalogErrorNotice({ onRetry }: { onRetry(): void }) {
  const { t } = useTranslation();
  return (
    <View className="flex-row items-center gap-2 px-3 py-2">
      <Text accessibilityLiveRegion="polite" className="flex-1 text-sm text-muted-foreground">
        {t('teamAgent.unavailable')}
      </Text>
      <Button size="sm" variant="ghost" onPress={onRetry}>
        {t('common.retry')}
      </Button>
    </View>
  );
}
