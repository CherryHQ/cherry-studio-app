import './storybook.css';
import { Toast } from '@cherrystudio/ui/components';
import type { Preview } from '@storybook/react-native';
import { BottomSheetProvider } from '@swmansion/react-native-bottom-sheet';
import { HeroUINativeProvider } from 'heroui-native/provider';
import { type ReactNode, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { ScopedTheme } from 'uniwind';

type StoryTheme = 'light' | 'dark';

function parseStoryTheme(value: unknown): StoryTheme {
  return value === 'dark' ? 'dark' : 'light';
}

function ThemeDecorator({
  initialTheme,
  children,
}: {
  initialTheme: StoryTheme;
  children: ReactNode;
}) {
  const [selectedTheme, setSelectedTheme] = useState<StoryTheme>(initialTheme);
  const [previousInitialTheme, setPreviousInitialTheme] = useState<StoryTheme>(initialTheme);

  if (initialTheme !== previousInitialTheme) {
    setPreviousInitialTheme(initialTheme);
    setSelectedTheme(initialTheme);
  }

  return (
    <ScopedTheme theme={selectedTheme}>
      <HeroUINativeProvider config={{ devInfo: { stylingPrinciples: false }, toast: 'disabled' }}>
        <Toast.Provider>
          <BottomSheetProvider>
            <View className="flex-1 bg-background">
              <View className="flex-row items-center justify-end gap-1 border-b border-border bg-surface px-3 py-2">
                {(['light', 'dark'] as const).map((option) => {
                  const isActive = selectedTheme === option;
                  return (
                    <Pressable
                      key={option}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isActive }}
                      className={
                        isActive
                          ? 'rounded-full bg-accent px-3 py-1'
                          : 'rounded-full bg-background px-3 py-1'
                      }
                      onPress={() => setSelectedTheme(option)}
                    >
                      <Text
                        className={
                          isActive
                            ? 'text-xs font-medium text-accent-foreground'
                            : 'text-xs font-medium text-foreground-secondary'
                        }
                      >
                        {option === 'light' ? 'Light' : 'Dark'}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <View className="flex-1">{children}</View>
            </View>
          </BottomSheetProvider>
        </Toast.Provider>
      </HeroUINativeProvider>
    </ScopedTheme>
  );
}

const preview: Preview = {
  globalTypes: {
    theme: {
      name: 'Theme',
      description: 'Color theme for stories',
      toolbar: {
        title: 'Theme',
        items: [
          { value: 'light', title: 'Light' },
          { value: 'dark', title: 'Dark' },
        ],
      },
    },
  },
  initialGlobals: {
    theme: 'light',
  },
  decorators: [
    (Story, context) => (
      <ThemeDecorator initialTheme={parseStoryTheme(context.globals.theme)}>
        <Story />
      </ThemeDecorator>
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
