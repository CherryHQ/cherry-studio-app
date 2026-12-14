import DownloadIcon from '@cherrystudio/app-icons/icons/download';
import { BottomSheet, Button } from '@cherrystudio/ui/components';
import { Inline, ContentStack } from '@cherrystudio/ui/layout';
import { BlurTargetView, EdgeGuard } from '@cherrystudio/ui/materials';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View, type ViewInstance } from 'react-native';

const MIN_PREVIEW_BOTTOM_INSET = 96;

export function ShareSheet({
  children,
  height = 748,
  formatControls,
  isPending,
  canShare = true,
  onClose,
  onSave,
  saveLabel,
  onShare,
}: {
  children(bottomInset: number): ReactNode;
  height?: number;
  formatControls?: ReactNode;
  isPending: boolean;
  canShare?: boolean;
  onClose(): void;
  onSave?: () => void;
  saveLabel?: string;
  onShare(): void;
}) {
  const { t } = useTranslation();
  const blurTarget = useRef<ViewInstance>(null);
  const [controlsHeight, setControlsHeight] = useState(0);
  const bottomInset = formatControls ? Math.max(MIN_PREVIEW_BOTTOM_INSET, controlsHeight + 24) : 0;
  return (
    <BottomSheet
      open
      onClose={onClose}
      height={height}
      footer={
        <Inline gap="item">
          {onSave ? (
            <Button
              accessibilityLabel={saveLabel ?? t('common.save')}
              disabled={isPending || !canShare}
              icon={<DownloadIcon />}
              onPress={onSave}
              size="footer"
              variant="tonal"
            >
              {saveLabel ?? t('common.save')}
            </Button>
          ) : null}
          <ContentStack size="fill">
            <Button
              disabled={isPending || !canShare}
              loading={isPending}
              onPress={onShare}
              size="footer"
            >
              {t('common.share')}
            </Button>
          </ContentStack>
        </Inline>
      }
    >
      <ContentStack size="viewport">
        <BlurTargetView ref={blurTarget} style={{ flex: 1 }}>
          <View className="min-h-0 flex-1 bg-background dark:bg-popover">
            <View className="absolute inset-0 dark:bg-secondary" pointerEvents="none" />
            {children(bottomInset)}
          </View>
        </BlurTargetView>
        {formatControls ? (
          <>
            <EdgeGuard.Controls height={bottomInset} blurTarget={blurTarget} />
            <View
              className="absolute right-0 bottom-0 left-0 pt-3 pb-3.5"
              pointerEvents="box-none"
              onLayout={({ nativeEvent }) => setControlsHeight(nativeEvent.layout.height)}
            >
              {formatControls}
            </View>
          </>
        ) : null}
      </ContentStack>
    </BottomSheet>
  );
}
