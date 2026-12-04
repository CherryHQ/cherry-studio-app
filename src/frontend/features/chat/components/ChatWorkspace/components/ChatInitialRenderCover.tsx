import { Spinner } from '@cherrystudio/ui/components';
import { duration, easing } from '@cherrystudio/ui/motion';
import { useTranslation } from 'react-i18next';
import Animated, { FadeOut, ReduceMotion } from 'react-native-reanimated';

import { useThemeColor } from '@/frontend/hooks/useThemeColor';

type ChatInitialRenderCoverProps = {
  isVisible: boolean;
};

const coverExit = FadeOut.duration(duration.fast)
  .easing(easing.settle)
  .reduceMotion(ReduceMotion.System);

export function ChatInitialRenderCover({ isVisible }: ChatInitialRenderCoverProps) {
  const { t } = useTranslation();
  const indicatorColor = useThemeColor('muted-foreground');

  if (!isVisible) {
    return null;
  }

  // 盖满 workspace，避免消息尾行从遮罩与输入框之间漏出；浮动输入框的 z-10 仍在遮罩之上。
  // 新列表在遮罩后完成布局，进度指示器提供即时反馈，二者准备好后再一起淡出。
  return (
    <Animated.View
      className="absolute inset-0 items-center justify-center bg-chat-background"
      exiting={coverExit}
      pointerEvents="none"
      style={{ zIndex: 5 }}
    >
      <Spinner
        accessibilityLabel={t('chat.history.loading')}
        accessibilityRole="progressbar"
        color={indicatorColor}
        size="sm"
      />
    </Animated.View>
  );
}
