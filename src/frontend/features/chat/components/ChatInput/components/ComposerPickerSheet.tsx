import {
  BottomSheet,
  type OverlayPickerSheetProps,
  useOverlayPickerSheet,
} from '@cherrystudio/ui/components';
import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';

export function ComposerPickerSheet(props: OverlayPickerSheetProps) {
  const { onClose } = props;
  useFocusEffect(useCallback(() => onClose, [onClose]));
  const sheet = useOverlayPickerSheet(props);
  return <BottomSheet {...sheet} />;
}
