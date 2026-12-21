import {
  Button,
  SelectionExcerpt,
  ThemeChoices,
  ToolbarLabel,
  Typography,
} from '@cherrystudio/ui/components';
import { ContentStack, SelectionFooter } from '@cherrystudio/ui/layout';
import { EdgeGuard, TranscriptEdges } from '@cherrystudio/ui/materials';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { fn } from 'storybook/test';

const meta = { title: 'Components/Edge guards' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const modes = ['system', 'light', 'dark'] as const;
function Sample() {
  const [value, select] = useState<(typeof modes)[number]>('system');
  const [measurement, measure] = useState({ label: '', width: 0 });
  const label = 'A long toolbar title in limited space';
  return (
    <ContentStack gap="group">
      <ThemeChoices
        options={modes}
        accessibilityLabel="Appearance"
        value={value}
        onValueChange={select}
        labelFor={(mode) => mode}
      />
      <View className="w-36 flex-row">
        <ToolbarLabel.Title label={label} naturalWidth={measurement.width} />
        <ToolbarLabel.Measure role="primary" label={label} onMeasure={measure} />
      </View>
      <View className="h-96 overflow-hidden bg-chat-background">
        <SelectionExcerpt selected={false}>
          <Typography.Body>
            {'Scrollable content under selection controls. '.repeat(45)}
          </Typography.Body>
        </SelectionExcerpt>
        <TranscriptEdges contentTopInset={36} statusBarInset={0} />
        <SelectionFooter tone="transcript" bottomInset={16} onHeightChange={fn()}>
          <Button onPress={fn()}>Select all</Button>
        </SelectionFooter>
      </View>
    </ContentStack>
  );
}
export const Appearance: Story = { render: () => <Sample /> };
export const Immersive: Story = {
  render: () => (
    <View className="h-96 bg-secondary">
      <Typography.Body>{'Media behind an overlay. '.repeat(80)}</Typography.Body>
      <EdgeGuard.Media topInset={0} bottomInset={0} />
    </View>
  ),
};
