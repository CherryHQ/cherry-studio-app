import type { LucideIconComponent } from '@cherrystudio/app-icons';
import DownloadIcon from '@cherrystudio/app-icons/icons/download';
import { BottomSheet } from '@ui/components/bottom-sheet';
import { Button } from '@ui/components/button';
import { ProgressiveBlur } from '@ui/components/progressive-blur';
import { Tabs } from '@ui/components/tabs';
import { Glyph } from '@ui/components/typography/glyph';
import { ContentStack, Inline } from '@ui/layout/content-stack';
import { EdgeGuard } from '@ui/materials/edge-guard';
import { type ReactNode, useState } from 'react';
import { ScrollView, Text, View, type LayoutChangeEvent } from 'react-native';

const MIN_PREVIEW_BOTTOM_INSET = 96;

export function Sheet({
  children,
  kind = 'document',
  capture,
  onCaptureLayout,
  notice,
  shareLabel,
  formatControls,
  isPending,
  canShare = true,
  onClose,
  onSave,
  saveLabel,
  onShare,
}: {
  children(bottomInset: number): ReactNode;
  kind?: 'document' | 'files';
  capture?: ReactNode;
  onCaptureLayout?: (event: LayoutChangeEvent) => void;
  notice?: string;
  shareLabel: string;
  formatControls?: ReactNode;
  isPending: boolean;
  canShare?: boolean;
  onClose(): void;
  onSave?: () => void;
  saveLabel: string;
  onShare(): void;
}) {
  const [controlsHeight, setControlsHeight] = useState(0);
  const bottomInset = formatControls ? Math.max(MIN_PREVIEW_BOTTOM_INSET, controlsHeight + 24) : 0;
  return (
    <BottomSheet
      open
      onClose={onClose}
      height={kind === 'files' ? 552 : 748}
      footer={
        <Inline gap="item">
          {onSave ? (
            <Button
              accessibilityLabel={saveLabel}
              disabled={isPending || !canShare}
              icon={<DownloadIcon />}
              onPress={onSave}
              size="lg"
              variant="secondary"
            >
              {saveLabel}
            </Button>
          ) : null}
          <ContentStack size="fill">
            <Button
              disabled={isPending || !canShare}
              loading={isPending}
              onPress={onShare}
              size="lg"
            >
              {shareLabel}
            </Button>
          </ContentStack>
        </Inline>
      }
    >
      <ContentStack size="viewport">
        <ProgressiveBlur.Scope>
          <ProgressiveBlur.Target className="min-h-0 flex-1 bg-background dark:bg-popover">
            <View className="absolute inset-0 dark:bg-secondary" pointerEvents="none" />
            <ContentStack size="viewport" onLayout={onCaptureLayout}>
              <ScrollView
                accessibilityElementsHidden
                className="absolute inset-0"
                importantForAccessibility="no-hide-descendants"
                pointerEvents="none"
                removeClippedSubviews={false}
              >
                {capture}
              </ScrollView>
              <View
                className={
                  kind === 'files' ? 'min-h-0 flex-1 pt-3.5 pb-2' : 'min-h-0 flex-1 px-4 pt-2.5'
                }
              >
                {notice ? (
                  <Text
                    accessibilityLiveRegion="polite"
                    className="px-2 pt-2 text-muted-foreground text-xs"
                  >
                    {notice}
                  </Text>
                ) : null}
                {children(bottomInset)}
              </View>
            </ContentStack>
          </ProgressiveBlur.Target>
          {formatControls ? (
            <>
              <EdgeGuard.Controls height={bottomInset} />
              <View
                className="absolute right-0 bottom-0 left-0"
                pointerEvents="box-none"
                onLayout={({ nativeEvent }) => setControlsHeight(nativeEvent.layout.height)}
              >
                <ProgressiveBlur.EdgeContainer
                  className="pt-3 pb-3.5"
                  edge="bottom"
                  effectStyle="soft"
                >
                  {formatControls}
                </ProgressiveBlur.EdgeContainer>
              </View>
            </>
          ) : null}
        </ProgressiveBlur.Scope>
      </ContentStack>
    </BottomSheet>
  );
}

export function Formats<T extends string>({
  items,
  value,
  onValueChange,
  label,
  disabled,
}: {
  items: readonly { value: T; label: string; icon: LucideIconComponent }[];
  value: T;
  onValueChange(value: T): void;
  label: string;
  disabled: boolean;
}) {
  return (
    <ScrollView
      horizontal
      className="grow-0"
      showsHorizontalScrollIndicator={false}
      contentContainerClassName="grow justify-center px-4"
    >
      <Tabs
        accessibilityLabel={label}
        layout="hug"
        variant="segmented"
        value={value}
        onValueChange={onValueChange}
        items={items.map((item) => ({
          value: item.value,
          label: item.label,
          disabled,
          children: (
            <Inline gap="snug">
              <Glyph icon={item.icon} tone={item.value === value ? 'default' : 'muted'} />
              <Text
                className={
                  item.value === value
                    ? 'font-medium text-foreground text-sm'
                    : 'font-medium text-muted-foreground text-sm'
                }
              >
                {item.label}
              </Text>
            </Inline>
          ),
        }))}
      />
    </ScrollView>
  );
}
