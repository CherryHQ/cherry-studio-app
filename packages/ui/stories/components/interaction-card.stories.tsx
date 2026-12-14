import { InteractionCard, RadioGroup, TextChange } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { fn } from 'storybook/test';

const meta = { title: 'Components/InteractionCard' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

function Review() {
  const [selected, setSelected] = useState<'yes' | 'no'>();
  const [note, setNote] = useState('');
  return (
    <InteractionCard
      header={
        <InteractionCard.Header
          title="Review changes"
          collapse={{ label: 'Collapse', onPress: fn() }}
        />
      }
      footer={
        <InteractionCard.Guidance
          accessibilityLabel="Reason"
          placeholder="Add a reason"
          disabled={false}
          value={note}
          onChangeText={setNote}
        >
          <InteractionCard.Action
            compact
            tone="primary"
            label="Send"
            disabled={!note}
            onPress={fn()}
          />
        </InteractionCard.Guidance>
      }
    >
      <InteractionCard.Body layout="approval">
        <InteractionCard.Preview
          text="Update display name"
          detail={{ key: 'name', label: 'Details', layout: 'separate', render: renderChange }}
        />
        <InteractionCard.Control label="Allow edits?" control="segments">
          <RadioGroup.Segments
            accessibilityLabel="Allow edits?"
            options={[
              { label: 'Yes', value: 'yes' },
              { label: 'No', value: 'no' },
            ]}
            onValueChange={setSelected}
            value={selected}
          />
        </InteractionCard.Control>
      </InteractionCard.Body>
    </InteractionCard>
  );
}
function renderChange() {
  return (
    <TextChange
      reason="Capitalize the first letter"
      before="cherry"
      after="Cherry"
      beforeLabel="Before"
      afterLabel="After"
      removedLabel="Removed"
    />
  );
}
export const Approval: Story = { render: () => <Review /> };
export const Questions: Story = {
  render: () => (
    <ContentStack gap="group">
      <InteractionCard.Collapsed label="One pending request" expandLabel="Show" onExpand={fn()} />
      <InteractionCard
        header={
          <InteractionCard.Header
            title="Which option?"
            step={{
              label: '1/2',
              previous: { label: 'Previous', disabled: true, onPress: fn() },
              next: { label: 'Next', onPress: fn() },
            }}
          />
        }
      >
        <InteractionCard.Body>
          <ContentStack>
            <InteractionCard.Option
              disabled={false}
              index={0}
              label="Standard"
              onPress={fn()}
              selected
            />
            <InteractionCard.Option
              disabled={false}
              index={1}
              label="Custom"
              onPress={fn()}
              selected={false}
            />
          </ContentStack>
        </InteractionCard.Body>
      </InteractionCard>
    </ContentStack>
  ),
};
export const Form: Story = {
  render: () => (
    <InteractionCard header={<InteractionCard.Header title="Connection details" />}>
      <InteractionCard.Form
        fields={['Server', 'Account', 'Folder'].map((label) => ({
          id: label,
          content: (
            <InteractionCard.Input accessibilityLabel={label} placeholder={label} value="" />
          ),
        }))}
      />
    </InteractionCard>
  ),
};
