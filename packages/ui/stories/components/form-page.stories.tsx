import CheckIcon from '@cherrystudio/app-icons/icons/check';
import {
  Button,
  FormPage,
  Glyph,
  LongText,
  Section,
  Typography,
} from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';

const meta = { title: 'Components/Form page' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

function Example({ segments = false }: { segments?: boolean }) {
  const [text, setText] = useState('');
  const [step, setStep] = useState<'edit' | 'busy' | 'done'>('edit');
  if (segments)
    return (
      <FormPage.Segments>
        <LongText.Hint>Tap the paragraph to edit it.</LongText.Hint>
        <LongText.Segment
          title="Summary"
          accessibilityLabel="Edit summary"
          value={text}
          onChangeText={setText}
        />
      </FormPage.Segments>
    );
  return (
    <FormPage
      footer={
        <Button
          onPress={() => setStep(step === 'edit' ? 'busy' : step === 'busy' ? 'done' : 'edit')}
        >
          {step === 'edit' ? 'Send' : step === 'busy' ? 'Finish' : 'Edit'}
        </Button>
      }
    >
      {step === 'edit' ? (
        <>
          <Section title="Description">
            <FormPage.TextArea
              accessibilityLabel="Description"
              value={text}
              onChangeText={setText}
              placeholder="Enter details"
            />
          </Section>
          {!text && <FormPage.Error>Enter a description.</FormPage.Error>}
          <FormPage.Consent>Check your details before sending.</FormPage.Consent>
        </>
      ) : step === 'busy' ? (
        <FormPage.Submitting title="Sending" description="Keep this page open." />
      ) : (
        <FormPage.Result
          icon={<Glyph icon={CheckIcon} size="empty" tone="success" />}
          description="Sent"
        >
          <FormPage.Reference>
            <Typography.Compact selectable>REF-01</Typography.Compact>
          </FormPage.Reference>
        </FormPage.Result>
      )}
    </FormPage>
  );
}
export const Submit: Story = { render: () => <Example /> };
export const Segments: Story = { render: () => <Example segments /> };
export const Loading: Story = {
  render: () => <FormPage.Sortable loading loadingLabel="Loading" />,
};
