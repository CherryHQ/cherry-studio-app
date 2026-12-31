import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import { Spinner } from '@ui/components/loading/spinner';
import { ActionMenu, type MenuItem } from '@ui/components/menu';
import { Typography } from '@ui/components/typography';
import { cn } from '@ui/utils/cn';
import { useThemeColor } from '@ui/utils/use-theme-color';
import type { ComponentType, ReactNode } from 'react';
import { Text, View } from 'react-native';

export function DrawerMode({
  label,
  items,
  disabled,
  accessibilityLabel,
  testID,
}: {
  label: string;
  items: readonly MenuItem[];
  disabled: boolean;
  accessibilityLabel: string;
  testID?: string;
}) {
  const modeTrigger = (
    <View
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled }}
      className="min-h-10 flex-row items-center gap-1.5"
      testID={testID}
    >
      <Typography.Description>{label}</Typography.Description>
      <ChevronDownIcon className="size-4 text-muted-foreground" />
    </View>
  );
  return disabled ? modeTrigger : <ActionMenu items={items}>{modeTrigger}</ActionMenu>;
}

export function DrawerHeading({
  children,
  withStatus,
  status,
}: {
  children: ReactNode;
  withStatus?: boolean;
  status?: ReactNode;
}) {
  return withStatus ? (
    <View className="flex-row items-center gap-2 px-5 pt-4 pb-1">
      {children}
      <View className="size-1.5 shrink-0">{status}</View>
    </View>
  ) : (
    <View className="flex-row items-center justify-between gap-2 px-5 pt-2 pb-1">{children}</View>
  );
}

export function DrawerLabel({ children, selected }: { children: ReactNode; selected?: boolean }) {
  return (
    <Text
      className={cn('min-w-0 shrink text-base text-sidebar-foreground', selected && 'font-medium')}
      numberOfLines={1}
    >
      {children}
    </Text>
  );
}

export function DrawerStatus({
  state,
  accessibilityLabel,
  testID,
}: {
  state: 'pending' | 'error' | 'success';
  accessibilityLabel?: string;
  testID?: string;
}) {
  const color = useThemeColor('muted-foreground');
  if (state === 'pending') return <Spinner accessible={false} color={color} size="sm" />;
  if (state === 'error')
    return <CircleAlertIcon accessible={false} className="size-4 text-error" />;
  return accessibilityLabel ? (
    <View
      accessible
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="image"
      className="size-1.5 shrink-0 rounded-full bg-success"
      testID={testID}
    />
  ) : (
    <View className="size-1.5 rounded-full bg-success" />
  );
}

const placement = {
  list: 'px-2',
  state: 'px-5 py-4',
  loading: 'py-4',
  trailing: 'w-5 shrink-0 items-center',
  content: 'min-w-0',
};
export function DrawerInset({
  children,
  role = 'list',
  onLayout,
}: {
  children: ReactNode;
  role?: keyof typeof placement;
  onLayout?: () => void;
}) {
  return (
    <View className={placement[role]} onLayout={onLayout}>
      {children}
    </View>
  );
}
const captions = {
  selection: 'text-right text-sidebar-foreground text-sm',
  cancel: 'font-medium text-[15px] text-sidebar-foreground',
  dock: 'min-w-0 shrink text-center text-sm font-medium text-sidebar-foreground tabular-nums',
  notice: 'px-5 text-muted-foreground text-sm',
  hint: 'px-3 pb-2 text-muted-foreground text-sm',
};
export function DrawerCaption({
  children,
  role,
}: {
  children: ReactNode;
  role: keyof typeof captions;
}) {
  if (role === 'dock') {
    return (
      <Text adjustsFontSizeToFit className={captions.dock} minimumFontScale={0.9} numberOfLines={1}>
        {children}
      </Text>
    );
  }
  return <Text className={captions[role]}>{children}</Text>;
}

const glyphTone = {
  default: 'size-5 text-sidebar-foreground',
  danger: 'size-5 text-error',
  muted: 'size-5 text-muted-foreground',
};

export function DrawerGlyph({
  icon: Icon,
  tone = 'default',
}: {
  icon: ComponentType<{ className?: string }>;
  tone?: keyof typeof glyphTone;
}) {
  return <Icon className={glyphTone[tone]} />;
}
