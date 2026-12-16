import {
  Button,
  type ToastShowOptions,
  type ToastVariant,
  useToast,
} from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { Text, View } from 'react-native';
import { ScopedTheme } from 'uniwind';

const variants: ToastVariant[] = ['default', 'success', 'warning', 'danger'];
const themes = ['light', 'dark'] as const;

function ToastPreview({ duration, label, variant }: ToastShowOptions) {
  const { toast } = useToast();

  return (
    <View className="gap-4 p-4">
      {themes.map((theme) => (
        <ScopedTheme key={theme} theme={theme}>
          <View className="gap-3 border border-border bg-background p-4">
            <Text className="text-base font-semibold text-foreground">
              {theme === 'light' ? 'Light' : 'Dark'}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              <Button
                onPress={() => toast.show({ duration, label, variant })}
                shape="pill"
                size="sm"
              >
                Show pill toast
              </Button>
              <Button
                onPress={() =>
                  toast.show({
                    actions: [{ label: 'Undo', onPress: () => undefined }],
                    dismissLabel: 'Dismiss',
                    duration: 5000,
                    label: 'Conversation archived',
                    placement: 'bottom',
                    variant: 'default',
                  })
                }
                shape="pill"
                size="sm"
                variant="secondary"
              >
                Show action toast
              </Button>
            </View>
          </View>
        </ScopedTheme>
      ))}
    </View>
  );
}

const meta = {
  title: 'Components/Primitives/Toast',
  component: ToastPreview,
  args: {
    duration: 4000,
    label: 'Changes saved',
    variant: 'success',
  },
  argTypes: {
    duration: { control: { min: 500, step: 500, type: 'number' } },
    label: { control: 'text' },
    variant: { control: 'inline-radio', options: variants },
  },
} satisfies Meta<typeof ToastPreview>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

export const LongMessage: Story = {
  args: {
    label:
      'Model information has been updated. Your custom settings are preserved, so you can continue using your existing configuration.',
  },
};
