import { EffortPicker } from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';

const meta = { title: 'Components/EffortPicker' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

function Example({ levels }: { levels: string[] }) {
  const [value, setValue] = useState(levels[0] ?? '');
  return (
    <EffortPicker
      options={levels.map((label) => ({ label, value: label }))}
      value={value}
      onChange={setValue}
      selectionScope="example"
      title="Effort"
    >
      <EffortPicker.Trigger />
    </EffortPicker>
  );
}
export const Endpoints: Story = { render: () => <Example levels={['Low', 'High']} /> };
export const MultipleStops: Story = {
  render: () => <Example levels={['Default', 'Low', 'Medium', 'High', 'Maximum']} />,
};
