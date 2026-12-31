import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import { Button } from '@ui/components/button';
import { Typography } from '@ui/components/typography';
import { cn } from '@ui/utils/cn';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

type RetryAction = { label: string; loading?: boolean; onPress: () => void };

export type RecoveryNoticeProps = { message: string; testID?: string } & (
  | { variant: 'actions'; placement?: 'drawer' | 'page'; actions?: ReactNode; retry?: never }
  | { variant: 'card'; tone: 'warning' | 'error'; actions: ReactNode; retry?: never }
  | { variant: 'error'; retry?: never }
  | { variant: 'inline' | 'banner'; retry?: RetryAction }
);

export function RecoveryNotice(props: RecoveryNoticeProps) {
  const { variant, message, retry, testID } = props;
  if (props.variant === 'actions') {
    return (
      <View
        testID={testID}
        className={cn(
          'flex-row flex-wrap items-center justify-between gap-x-2 gap-y-1 py-2',
          props.placement === 'drawer' ? 'px-5' : 'px-4',
        )}
      >
        <Typography.Description fit="remaining" numberOfLines={2}>
          {message}
        </Typography.Description>
        {props.actions ? (
          <View className="max-w-full shrink-0 flex-row flex-wrap items-center gap-1">
            {props.actions}
          </View>
        ) : null}
      </View>
    );
  }

  if (props.variant === 'card') {
    return (
      <View
        className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-2.5 rounded-2xl border border-border border-continuous bg-card py-2.5 pl-3.5 pr-2.5 dark:bg-secondary"
        testID={testID}
      >
        <View className="min-w-40 flex-1 flex-row items-start gap-2.5">
          <CircleAlertIcon
            accessible={false}
            className={cn(
              'mt-0.5 size-4 shrink-0',
              props.tone === 'warning' ? 'text-warning' : 'text-error',
            )}
          />
          <Typography.Compact
            accessibilityLiveRegion="polite"
            accessibilityRole="alert"
            emphasis="medium"
            fit="remaining"
          >
            {message}
          </Typography.Compact>
        </View>

        {props.actions}
      </View>
    );
  }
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
          ? 'flex-row items-center gap-2 rounded-xl border-continuous border border-border bg-secondary px-3 py-1.5'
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
