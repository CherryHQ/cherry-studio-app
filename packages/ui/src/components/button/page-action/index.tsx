import { Typography } from '@ui/components/typography';
import { layoutSpacing } from '@ui/layout/spacing';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '../control';

export type PageActionProps = {
  disabled: boolean;
  hint?: string;
  label: string;
  loading?: boolean;
  onPress: () => void;
  testID?: string;
};

/** Standalone footer for pages without a KeyboardForm footer. */
export function PageAction({
  disabled,
  hint,
  label,
  loading = false,
  onPress,
  testID,
}: PageActionProps) {
  const { bottom } = useSafeAreaInsets();
  return (
    <View
      className="gap-2 px-4 pt-3"
      style={{ paddingBottom: Math.max(bottom, layoutSpacing.pageGutter) }}
    >
      <Button disabled={disabled} loading={loading} onPress={onPress} size="lg" testID={testID}>
        {label}
      </Button>
      {disabled && hint && !loading ? (
        <Typography.Caption align="center">{hint}</Typography.Caption>
      ) : null}
    </View>
  );
}
