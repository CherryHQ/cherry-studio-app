import { ContentState, FirstUse, Verification } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { fn } from 'storybook/test';

const meta = { title: 'Components/Verification' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Permission: Story = {
  render: () => (
    <Verification.Scanner guidance="Scan the invitation on the other device.">
      <ContentState.Empty
        title="Camera access"
        description="Allow access or enter a code."
        primaryAction={{ children: 'Open settings', onPress: fn() }}
      />
    </Verification.Scanner>
  ),
};
export const Setup: Story = {
  render: () => (
    <Verification.Scanner variant="setup">
      <FirstUse.Message>Allow camera access to scan a code.</FirstUse.Message>
      <FirstUse.Button onPress={fn()}>Allow access</FirstUse.Button>
    </Verification.Scanner>
  ),
};
export const Waiting: Story = {
  render: () => (
    <ContentStack gap="group">
      <Verification.Code label="Code" value="024591" />
      <Verification.Steps
        title="Progress"
        steps={[
          { id: 'scan', label: 'Invitation', status: 'done', description: 'Accepted' },
          {
            id: 'wait',
            label: 'Confirmation',
            status: 'current',
            description: 'Waiting for approval',
          },
        ]}
      />
    </ContentStack>
  ),
};
export const Compact: Story = {
  render: () => (
    <ContentStack gap="group">
      <Verification.Code
        label="Code"
        instruction="Confirm this code on your other device."
        value="024591"
      />
      <Verification.Steps
        steps={[
          { id: 'scan', label: 'Invitation', status: 'done' },
          { id: 'wait', label: 'Confirmation', status: 'current' },
        ]}
      />
    </ContentStack>
  ),
};
