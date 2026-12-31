import { Button } from '@ui/components/button';
import type { PropsWithChildren } from 'react';
import { ScrollView, Text, View } from 'react-native';

type ActionProps = {
  accessibilityHint?: string;
  disabled: boolean;
  label: string;
  loading?: boolean;
  onPress: () => void;
  testID?: string;
} & (
  | { tone: 'destructive' | 'primary' | 'secondary'; compact?: boolean }
  | { tone: 'quiet'; compact: true }
);

const variants = {
  destructive: 'destructive',
  primary: 'default',
  secondary: 'secondary',
  quiet: 'ghost',
} as const;

export function CardAction({ label, loading = false, tone, compact, ...props }: ActionProps) {
  const quiet = tone === 'quiet';
  const variant = variants[tone];
  return (
    <Button
      {...props}
      key={compact ? variant : undefined}
      accessibilityLabel={label}
      loading={loading}
      shape="pill"
      size={quiet ? 'xs' : compact ? 'sm' : undefined}
      variant={variant}
    >
      {quiet ? (
        <Text className="py-0.5 font-medium text-muted-foreground text-sm" numberOfLines={1}>
          {label}
        </Text>
      ) : (
        <Button.Label numberOfLines={compact ? 1 : 2}>{label}</Button.Label>
      )}
    </Button>
  );
}

export function ActionScroll({
  children,
  layout,
}: PropsWithChildren<{ layout: 'approval' | 'form' }>) {
  return (
    <ScrollView
      className={layout === 'form' ? 'max-h-52 shrink' : 'max-h-48 shrink'}
      contentContainerClassName="gap-2.5"
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  );
}

export function ActionNote({ children }: PropsWithChildren) {
  return <View className="px-2">{children}</View>;
}
