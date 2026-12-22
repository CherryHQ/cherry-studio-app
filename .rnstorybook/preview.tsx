import './storybook.css';
import {
  BottomSheetProvider,
  OverlayNavigationProvider,
  Portal,
  Toast,
} from '@cherrystudio/ui/components';
import type { Preview } from '@storybook/react-native';
import { View } from 'react-native';

const preview: Preview = {
  decorators: [
    (Story) => (
      <Portal.Provider>
        <OverlayNavigationProvider>
          <Portal.AccessibilityBoundary>
            <Toast.Provider>
              <BottomSheetProvider>
                <View className="flex-1 bg-background">
                  <Story />
                </View>
              </BottomSheetProvider>
            </Toast.Provider>
          </Portal.AccessibilityBoundary>
        </OverlayNavigationProvider>
      </Portal.Provider>
    ),
  ],
  parameters: {
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/,
      },
    },
  },
};

export default preview;
