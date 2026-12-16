import { Offer, Order, Tabs, Typography, Usage } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { fn } from 'storybook/test';

const meta = { title: 'Components/Offers' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

function Plans() {
  const [value, setValue] = useState('day');
  const [agreed, setAgreed] = useState(false);
  return (
    <Offer
      title="Plans"
      close={{ label: 'Close', onPress: fn() }}
      footer={
        <Offer.Consent
          accessibilityLabel="Accept service terms"
          checked={agreed}
          onPress={() => setAgreed(!agreed)}
        >
          Accept{' '}
          <Typography.Span accessibilityRole="link" onPress={fn()} tone="link" underline>
            service terms
          </Typography.Span>
        </Offer.Consent>
      }
    >
      <Tabs
        variant="segmented"
        value={value}
        onValueChange={setValue}
        items={[
          { value: 'day', label: 'Day' },
          { value: 'week', label: 'Week' },
        ]}
      />
      <Offer.Title
        title={value === 'day' ? 'Day pass' : 'Week pass'}
        badge="Trial"
        subtitle="Access across devices"
      />
      <Offer.Highlights items={['Full library', 'Export history']} />
      <Usage.Comparison title="Standard" value="50" percent={50} />
      <Usage.Comparison title="Extended" value="100" percent={100} emphasized />
      <Offer.Note>Usage is shared between devices.</Offer.Note>
    </Offer>
  );
}
export const Choices: Story = { render: () => <Plans /> };
export const Progress: Story = {
  render: () => (
    <ContentStack gap="section">
      <Usage.Window
        title="Today"
        resetLabel="Resets tonight"
        percent={35}
        remainingLabel="35% remaining"
      />
      <Order.Header title="Order" back={{ label: 'Back', onPress: fn() }} />
      <Order.Status title="Waiting for confirmation" hint="You can check again later." busy />
      <Offer.Consent accessibilityLabel="Accept terms" checked={false} onPress={fn()}>
        Accept these terms
      </Offer.Consent>
    </ContentStack>
  ),
};
