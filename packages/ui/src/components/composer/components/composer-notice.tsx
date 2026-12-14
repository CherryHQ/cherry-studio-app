import { Text, View } from 'react-native';

import { Button } from '../../button';
import { Typography } from '../../typography';

function Notice({
  children,
  variant,
}: {
  children: string;
  variant: 'readonly' | 'limit' | 'failure';
}) {
  if (variant === 'readonly') {
    return (
      <Text accessibilityLiveRegion="polite" className="px-4 py-2 text-sm text-muted-foreground">
        {children}
      </Text>
    );
  }
  if (variant === 'failure') {
    return (
      <Text accessibilityRole="alert" className="px-5 py-2 text-danger">
        {children}
      </Text>
    );
  }
  return <Text className="px-4 text-sm text-danger">{children}</Text>;
}

function Retry({
  title,
  description,
  label,
  onPress,
  disabled,
}: {
  title: string;
  description: string;
  label: string;
  onPress: () => void;
  disabled: boolean;
}) {
  return (
    <View className="gap-2 px-4 py-2">
      <Typography.Compact accessibilityLiveRegion="polite">{title}</Typography.Compact>
      <Typography.Description>{description}</Typography.Description>
      <Button disabled={disabled} onPress={onPress} size="sm" variant="secondary">
        {label}
      </Button>
    </View>
  );
}

export const ComposerNotice = Object.assign(Notice, { Retry });
