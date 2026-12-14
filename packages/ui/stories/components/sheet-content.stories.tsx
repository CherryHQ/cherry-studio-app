import {
  Chip,
  Picker,
  Section,
  SheetContent,
  Typography,
  ValueRow,
} from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';

const meta = { title: 'Components/Sheet content' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Facts: Story = {
  render: () => (
    <SheetContent layout="sections">
      <Chip.Note>Local</Chip.Note>
      <Section.Facts grouped>
        <ValueRow variant="detail" label="Time" value="240 ms" selectable />
        <ValueRow variant="detail" label="Storage location" value="On this device" selectable />
      </Section.Facts>
    </SheetContent>
  ),
};
export const Description: Story = {
  render: () => (
    <SheetContent layout="description">
      <SheetContent.Description>
        Details shared with the team are available on this page.
      </SheetContent.Description>
      <Typography.Caption>Updated today</Typography.Caption>
    </SheetContent>
  ),
};
function AudioExample() {
  const [selected, setSelected] = useState('System');
  const [preview, setPreview] = useState<string>();
  return (
    <Picker.AudioOptions
      options={['System', 'Voice 1', 'Voice 2'].map((label) => ({
        id: label,
        label,
        accessibilityLabel: label,
        selected: selected === label,
        isPreviewing: preview === label,
        previewLabel: preview === label ? `Stop ${label}` : `Preview ${label}`,
        previewDisabled: false,
        onPreview: () => setPreview(preview === label ? undefined : label),
        onSelect: () => setSelected(label),
      }))}
    />
  );
}
export const Audio: Story = { render: () => <AudioExample /> };
