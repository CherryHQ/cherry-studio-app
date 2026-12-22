import ArrowLeftIcon from '@cherrystudio/app-icons/icons/arrow-left';
import BotIcon from '@cherrystudio/app-icons/icons/bot';
import { HeaderIconButton, Toolbar, type HeaderToolbarAction } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { View } from 'react-native';
import { fn } from 'storybook/test';

const meta = { title: 'Components/Toolbar' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const back = [
  { key: 'back', type: 'icon', icon: ArrowLeftIcon, onPress: fn(), accessibilityLabel: 'Back' },
] satisfies HeaderToolbarAction[];
const done = [
  { key: 'done', type: 'label', label: 'Done', onPress: fn() },
] satisfies HeaderToolbarAction[];
export const InlineBars: Story = {
  render: () => (
    <ContentStack gap="group">
      <Toolbar.Inline title="Centered" leftActions={back} rightActions={done} />
      <Toolbar.Inline titleAlign="left" title="Leading title" leftActions={back} />
      <Inline gap="compact">
        <HeaderIconButton accessibilityLabel="Back" onPress={fn()}>
          <ArrowLeftIcon className="size-4.5 text-foreground" />
        </HeaderIconButton>
        <Toolbar.Identity
          name="Long identity in limited space"
          onPress={fn()}
          renderAvatar={(size) => <BotIcon size={size} />}
        />
        <Toolbar.Switcher accessibilityLabel="Switch" icon={BotIcon} onPress={fn()} />
      </Inline>
    </ContentStack>
  ),
};
export const Selection: Story = {
  render: () => (
    <View className="h-64">
      <Toolbar.Overlay
        leading={<Toolbar.Group actions={back} />}
        trailing={null}
        selectionLabel="2 selected"
      />
      <Toolbar.Batch
        toggle={{ label: 'All', onPress: fn() }}
        actions={[{ label: 'Share', id: 'share', onPress: fn() }]}
        destructive={{ label: 'Delete', onPress: fn() }}
      />
    </View>
  ),
};
