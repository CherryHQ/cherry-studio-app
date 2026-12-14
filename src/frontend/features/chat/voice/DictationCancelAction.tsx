import XIcon from '@cherrystudio/app-icons/icons/x';
import { Composer, Glyph } from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { useLiveReducedMotion } from '@cherrystudio/ui/motion-preferences';
import { useTranslation } from 'react-i18next';
import Animated from 'react-native-reanimated';

import { getSlotMotion } from './slotMotion';

/** Takes the leading slot while dictating: discards the dictation and restores the draft. */
export function DictationCancelAction({ onCancel }: { onCancel: () => void }) {
  const { t } = useTranslation();
  const reducedMotion = useLiveReducedMotion();
  return (
    <Animated.View {...getSlotMotion(reducedMotion)}>
      <Composer.Action
        accessibilityLabel={t('voice.dictation.cancel')}
        onPress={() => {
          haptics.light();
          onCancel();
        }}
        testID="chat-composer-dictation-cancel"
      >
        <Glyph icon={XIcon} size="control" />
      </Composer.Action>
    </Animated.View>
  );
}
