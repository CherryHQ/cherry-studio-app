import { StateRegion } from '@cherrystudio/ui/layout';
import { ContentState } from '@cherrystudio/ui/shell';
import { type LayoutChangeEvent } from 'react-native';

type RecoveryScreenProps = {
  description: string;
  onLayout?: (event: LayoutChangeEvent) => void;
  onRetry: () => void;
  retryLabel: string;
  secondaryAction?: { label: string; onPress: () => void };
  title: string;
};

export function RecoveryScreen({
  description,
  onLayout,
  onRetry,
  retryLabel,
  secondaryAction,
  title,
}: RecoveryScreenProps) {
  return (
    <StateRegion
      accessibilityLiveRegion="polite"
      placement="centeredScreen"
      spacing="wide"
      onLayout={onLayout}
    >
      <ContentState.Error
        description={description}
        primaryAction={{ children: retryLabel, onPress: onRetry }}
        secondaryAction={
          secondaryAction && { children: secondaryAction.label, onPress: secondaryAction.onPress }
        }
        prominence="prominent"
        title={title}
      />
    </StateRegion>
  );
}
