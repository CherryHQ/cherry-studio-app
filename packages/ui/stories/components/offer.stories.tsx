import { Button, Offer, Order, Tabs, Typography, Usage } from '@cherrystudio/ui/components';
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
function CheckoutPreview() {
  const [agreed, setAgreed] = useState(false);
  return (
    <>
      <Plans />
      <Order.Sheet
        open
        title="Alipay app"
        closeLabel="Close"
        onClose={fn()}
        footer={
          <ContentStack gap="control">
            <Offer.Consent
              accessibilityLabel="I agree to the Service Agreement and Auto-Renewal Agreement."
              checked={agreed}
              onPress={() => setAgreed(!agreed)}
            >
              I agree to the{' '}
              <Typography.Span accessibilityRole="link" onPress={fn()} underline>
                Service Agreement
              </Typography.Span>{' '}
              and{' '}
              <Typography.Span accessibilityRole="link" onPress={fn()} underline>
                Auto-Renewal Agreement
              </Typography.Span>
              .
            </Offer.Consent>
            <Button disabled={!agreed} onPress={fn()} shape="pill" size="lg" variant="default">
              Confirm and pay
            </Button>
            <Order.PolicyLink onPress={fn()}>Privacy Policy</Order.PolicyLink>
          </ContentStack>
        }
      >
        <Order.Summary
          title="Cherry Plus"
          source={undefined}
          intervalLabel="Monthly"
          amount="¥19.90"
          details={[
            { label: 'First cycle', value: '¥19.90' },
            { label: 'Renewal', value: '¥39.90' },
            { label: 'Payment method', value: 'Alipay app' },
          ]}
        />
      </Order.Sheet>
    </>
  );
}
export const Choices: Story = {
  parameters: { noSafeArea: true },
  render: () => <Plans />,
};
export const Checkout: Story = {
  parameters: { noSafeArea: true },
  render: () => <CheckoutPreview />,
};
export const Progress: Story = {
  render: () => (
    <ContentStack gap="section">
      <Usage.Window
        title="Today"
        resetLabel="Resets tonight"
        percent={35}
        remainingLabel="35% remaining"
      />
      <Order.Status title="Waiting for confirmation" hint="You can check again later." busy />
      <Offer.Consent accessibilityLabel="Accept terms" checked={false} onPress={fn()}>
        Accept these terms
      </Offer.Consent>
    </ContentStack>
  ),
};
