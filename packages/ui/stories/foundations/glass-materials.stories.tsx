import { ProgressiveBlur, Surface } from '@cherrystudio/ui/materials';
import type { Meta, StoryObj } from '@storybook/react-native';
import { Text, View } from 'react-native';

import { FoundationPage, Group, ThemeSplit } from './showcase';

function GlassMaterialsCanvas() {
  return (
    <View className="gap-6">
      <Group
        hint="Quiet for reading surfaces, Chrome inside ProgressiveBlur.Scope for live GPU refraction/Liquid Glass, Popover for floating menus."
        title="Material Tiers (Quiet · Chrome · Live Backdrop Scope)"
      >
        <View className="relative overflow-hidden rounded-3xl border border-border border-continuous">
          <ProgressiveBlur.Scope backdropId="glass-materials-demo">
            <ProgressiveBlur.Target>
              <View className="gap-3 bg-chat-background p-4">
                <View className="flex-row gap-2">
                  <View className="h-10 flex-1 rounded-2xl bg-primary/20 border-continuous" />
                  <View className="h-10 flex-1 rounded-2xl bg-link/20 border-continuous" />
                  <View className="h-10 flex-1 rounded-2xl bg-secondary border-continuous" />
                </View>
                <Text className="text-sm text-foreground">
                  Real chat content sits underneath inside ProgressiveBlur.Target while floating
                  chrome samples the backing RenderNode on Android API 31+ or renders native Liquid
                  Glass on iOS 26+.
                </Text>
                <View className="rounded-xl border border-border-subtle bg-card p-3 border-continuous">
                  <Text className="font-mono text-xs text-muted-foreground">
                    const glass = &apos;controls only, reading stays quiet&apos;;
                  </Text>
                </View>
                <View className="h-14" />
              </View>
            </ProgressiveBlur.Target>

            <View className="absolute right-3 bottom-3 left-3 flex-row flex-wrap items-center gap-2.5">
              <Surface shape="pill" tone="default">
                <View className="h-10 justify-center px-3.5">
                  <Text className="font-medium text-xs text-foreground">Quiet</Text>
                </View>
              </Surface>

              <Surface interactive shape="pill" tone="chrome">
                <View className="h-10 justify-center px-3.5">
                  <Text className="font-medium text-xs text-foreground">Live Chrome</Text>
                </View>
              </Surface>

              <Surface interactive shape="pill" tone="popover">
                <View className="h-10 justify-center px-3.5">
                  <Text className="font-medium text-xs text-foreground">Live Popover</Text>
                </View>
              </Surface>
            </View>
          </ProgressiveBlur.Scope>
        </View>
      </Group>

      <Group
        hint="Standalone Chrome and Popover surfaces outside a live backdrop scope retain crisp semantic contrast."
        title="Standalone Chrome vs Popover"
      >
        <View className="flex-row flex-wrap gap-3">
          <Surface interactive shape="pill" tone="chrome">
            <View className="h-11 justify-center px-4">
              <Text className="font-medium text-sm text-foreground">Chrome Capsule</Text>
            </View>
          </Surface>
          <Surface shape="card" tone="popover">
            <View className="h-11 justify-center px-4">
              <Text className="font-medium text-sm text-foreground">Popover Surface</Text>
            </View>
          </Surface>
        </View>
      </Group>
    </View>
  );
}

const meta = {
  title: 'Foundations/Glass Materials',
  decorators: [
    (Story) => (
      <FoundationPage>
        <Story />
      </FoundationPage>
    ),
  ],
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const LightAndDark: Story = {
  render: () => (
    <ThemeSplit>
      <GlassMaterialsCanvas />
    </ThemeSplit>
  ),
};
