import { Button, Dialog, ProgressBar, Typography } from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';

const meta = { title: 'Components/Dialog' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

function Transfer({ percent }: { percent: number | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onPress={() => setOpen(true)}>Show details</Button>
      <Dialog open={open} onOpenChange={setOpen} title="Transfer">
        <Dialog.Body size="short" nested gap="group">
          {Array.from({ length: 16 }, (_, i) => (
            <Typography.Body key={i}>Document {i + 1}</Typography.Body>
          ))}
        </Dialog.Body>
        <ProgressBar layout="dialog" percent={percent} label="Receiving files" />
        <Dialog.Actions>
          <Button onPress={() => setOpen(false)}>Continue in background</Button>
          <Button variant="ghost" onPress={() => setOpen(false)}>
            Cancel
          </Button>
        </Dialog.Actions>
      </Dialog>
    </>
  );
}

export const Download: Story = { render: () => <Transfer percent={26} /> };
export const UnknownTotal: Story = { render: () => <Transfer percent={null} /> };
