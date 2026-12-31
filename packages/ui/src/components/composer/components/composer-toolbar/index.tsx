import type { ComposerToolbarProps } from '@ui/components/composer/composer.types';
import { toolbarStyle } from '@ui/components/composer/utils/composer-layout';
import { View } from 'react-native';

/**
 * The row under the text field. It is one flex row and nothing more: tools sit
 * where they are written, and `Composer.Send` pins itself right on its own, so
 * callers never have to wrap their tools in grouping views.
 */
export function ComposerToolbar({ children, testID }: ComposerToolbarProps) {
  return (
    <View className="flex-row items-center" style={toolbarStyle} testID={testID}>
      {children}
    </View>
  );
}

ComposerToolbar.displayName = 'Composer.Toolbar';
