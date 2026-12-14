import {
  AttachmentTray,
  Composer,
  InputQueue,
  RecordingControl,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import { fn } from 'storybook/test';

const meta = { title: 'Components/Composer/Accessories' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

function PendingQueue() {
  const [expanded, setExpanded] = useState(true);
  return (
    <InputQueue title="Queued (2)" expanded={expanded} onToggle={() => setExpanded(!expanded)}>
      {['Revise the first paragraph', 'Check spelling'].map((title, index) => (
        <InputQueue.Item
          key={title}
          title={title}
          position={index + 1}
          preview={{ label: 'Preview', onPress: fn() }}
          submit={{ label: 'Send', onPress: fn() }}
          remove={{ label: 'Remove', onPress: fn() }}
          loading={index === 1 ? 'remove' : undefined}
        />
      ))}
    </InputQueue>
  );
}

function Capture() {
  const level = useSharedValue(0.5);
  return (
    <Inline gap="compact">
      <RecordingControl.Cancel label="Cancel" onCancel={fn()} />
      <RecordingControl.Status label="Listening" elapsed="0:12" />
      <RecordingControl
        label="Finish"
        level={level}
        state="listening"
        onStart={fn()}
        onStop={fn()}
      />
    </Inline>
  );
}

export const Editing: Story = {
  render: () => (
    <ContentStack gap="compact">
      <Composer.EditingBanner
        title="Editing"
        detail="1 image"
        cancelLabel="Cancel"
        onCancel={fn()}
      />
      <AttachmentTray.Group collapsible>
        <AttachmentTray>
          <AttachmentTray.Item removeLabel="Remove" onRemove={fn()}>
            <AttachmentTray.Pending name="Cover image.png" />
          </AttachmentTray.Item>
        </AttachmentTray>
      </AttachmentTray.Group>
    </ContentStack>
  ),
};
export const Queued: Story = { render: () => <PendingQueue /> };
export const Listening: Story = { render: () => <Capture /> };
