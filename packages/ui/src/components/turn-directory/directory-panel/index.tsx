import XIcon from '@cherrystudio/app-icons/icons/x';
import { BackgroundPressExclusion } from '@ui/components/background-press';
import { Button } from '@ui/components/button';
import { Spinner } from '@ui/components/loading/spinner';
import { Surface } from '@ui/components/surface';
import { Typography } from '@ui/components/typography';
import { Glyph } from '@ui/components/typography/glyph';
import { Inline } from '@ui/layout/content-stack';
import { cn } from '@ui/utils/cn';
import { pressSurface } from '@ui/utils/press-surface';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

const SURFACE_SHRINK_STYLE = { flexShrink: 1 } as const;

export type DirectoryPanelProps = {
  title: string;
  count?: string;
  children: ReactNode;
  onClose: () => void;
  closeLabel: string;
  testID?: string;
  status?:
    | { kind: 'loading' | 'empty'; label: string }
    | { kind: 'error'; label: string; retryLabel: string; onRetry: () => void };
};
export function DirectoryPanel({
  title,
  count,
  children,
  onClose,
  closeLabel,
  status,
  testID,
}: DirectoryPanelProps) {
  return (
    <View
      className={cn(
        'max-h-full w-75 max-w-full shrink shadow-md',
        pressSurface.panel.outerRadiusClassName,
      )}
      testID={testID}
    >
      <Surface
        className="shrink border border-border-subtle bg-popover"
        shape="card"
        style={SURFACE_SHRINK_STYLE}
        tone="popover-tinted"
      >
        <BackgroundPressExclusion
          className={cn('shrink overflow-hidden', pressSurface.panel.outerRadiusClassName)}
        >
          <View className="flex-row items-center justify-between gap-2 border-border-subtle border-b py-2 pr-2.5 pl-4">
            <Inline gap="snug" size="remaining">
              <Typography.Caption emphasis="strong" fit="compress" tone="popover" numberOfLines={1}>
                {title}
              </Typography.Caption>
              {count ? (
                <Typography.Caption fit="fixed" format="numeric" numberOfLines={1}>
                  {count}
                </Typography.Caption>
              ) : null}
            </Inline>
            <Pressable
              accessibilityLabel={closeLabel}
              accessibilityRole="button"
              className="h-7 w-7 shrink-0 items-center justify-center rounded-full active:bg-secondary"
              hitSlop={6}
              onPress={onClose}
              testID={testID ? `${testID}-close` : undefined}
            >
              <Glyph icon={XIcon} size="caption" tone="muted" />
            </Pressable>
          </View>
          {status?.kind === 'loading' ? (
            <View className="items-center py-6">
              <Spinner
                accessibilityLabel={status.label}
                accessibilityRole="progressbar"
                size="sm"
              />
            </View>
          ) : status?.kind === 'error' ? (
            <View className="items-start gap-2 px-4 py-3">
              <Typography.Compact tone="popover">{status.label}</Typography.Compact>
              <Button onPress={status.onRetry} size="sm" variant="secondary">
                {status.retryLabel}
              </Button>
            </View>
          ) : status?.kind === 'empty' ? (
            <Text className="px-4 py-3 text-muted-foreground text-sm">{status.label}</Text>
          ) : (
            children
          )}
        </BackgroundPressExclusion>
      </Surface>
    </View>
  );
}
