import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import { Text, View } from 'react-native';

import { Button } from '../button';
import { Typography } from '../typography';

type RetryAction = { label: string; loading?: boolean; onPress: () => void };

export type RecoveryNoticeProps = { message: string; testID?: string } & (
  | { variant: 'error'; retry?: never }
  | { variant: 'inline' | 'banner'; retry?: RetryAction }
);

export function RecoveryNotice({ variant, message, retry, testID }: RecoveryNoticeProps) {
  if (variant === 'error') {
    return (
      <View
        accessibilityRole="alert"
        className="flex-row items-center gap-2 rounded-xl border border-error-border bg-error-subtle px-3 py-2"
        testID={testID}
      >
        <CircleAlertIcon className="size-4 shrink-0 text-error-subtle-foreground" />
        <Text className="min-w-0 flex-1 text-sm text-error-subtle-foreground">{message}</Text>
      </View>
    );
  }

  const banner = variant === 'banner';
  return (
    <View
      accessibilityRole={banner ? 'alert' : undefined}
      className={
        banner
          ? 'flex-row items-center gap-2 rounded-xl border border-border bg-secondary px-3 py-1.5'
          : 'flex-row items-center gap-2 px-3 py-2'
      }
      testID={testID}
    >
      {banner ? (
        <Typography.Description fit="remaining" numberOfLines={2}>
          {message}
        </Typography.Description>
      ) : (
        <Text accessibilityLiveRegion="polite" className="flex-1 text-sm text-muted-foreground">
          {message}
        </Text>
      )}
      {retry ? (
        <Button
          loading={retry.loading}
          size={banner ? 'xs' : 'sm'}
          variant="ghost"
          onPress={retry.onPress}
        >
          {retry.label}
        </Button>
      ) : null}
    </View>
  );
}
