import FileTextIcon from '@cherrystudio/app-icons/icons/file-text';
import {
  Analytics,
  CardContent,
  ContentList,
  InteractionCard,
  PageControls,
  Typography,
  RadioGroup,
  TextChange,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { fn } from 'storybook/test';

const meta = { title: 'Components/InteractionCard' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const InlineShortlist: Story = {
  render: () => (
    <InteractionCard.Inline title="Morning commute">
      <CardContent.Group>
        <Analytics.Metric
          label="Monthly fare"
          value="$112"
          change={{ label: '12%', trend: 'up', tone: 'error' }}
        />
        <CardContent.Divider />
        <ContentList
          marker="number"
          preview={{ count: 2, expandLabel: 'Show all routes', collapseLabel: 'Show fewer routes' }}
        >
          <CardContent.ListItem
            icon="clock"
            title="Express train"
            description="18 min · No transfers"
            value="$4"
          >
            <CardContent.Status label="Fastest" tone="positive" />
          </CardContent.ListItem>
          <CardContent.ListItem
            title="Bus via the central market and library"
            description="32 min"
            value="$2"
          >
            <CardContent.Status label="Service change" tone="warning" />
          </CardContent.ListItem>
          <CardContent.ListItem title="Walk" description="55 min" value="Free" />
        </ContentList>
        <CardContent.Alert title="Peak hours" text="Allow extra time for transfers." tone="info" />
      </CardContent.Group>
    </InteractionCard.Inline>
  ),
};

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

function SheetAnswersExample() {
  const [answer, setAnswer] = useState('');
  const [team, setTeam] = useState(false);
  return (
    <ContentStack size="fill" gap="group">
      <InteractionCard.SheetBody>
        <InteractionCard.Answer
          control="radio"
          label="Individual"
          description="Only me"
          selected={!team}
          disabled={false}
          onPress={() => setTeam(false)}
        />
        <InteractionCard.Answer
          control="radio"
          label="Team"
          selected={team}
          disabled={false}
          onPress={() => setTeam(true)}
        />
      </InteractionCard.SheetBody>
      <InteractionCard.Response
        placeholder="Or write an answer"
        accessibilityLabel="Answer"
        value={answer}
        onChangeText={setAnswer}
      />
      <PageControls
        placement="footer"
        pageLabel="Question 1 of 2"
        countLabel="1/2"
        previousLabel="Previous"
        nextLabel="Next"
        onNext={fn()}
      />
    </ContentStack>
  );
}

export const SheetAnswers: Story = { render: () => <SheetAnswersExample /> };

export const RequestSummary: Story = {
  render: () => (
    <InteractionCard.SheetBody layout="approval">
      <InteractionCard.Path
        source="Studio"
        target="Design"
        detail="Team"
        accessibilityLabel="Studio, Design, Team"
      />
      <InteractionCard.Summary title="Review brief" count="240 characters">
        <InteractionCard.Attachment icon={FileTextIcon} label="Brief.md" />
      </InteractionCard.Summary>
      <InteractionCard.Details showLabel="Show details" hideLabel="Hide details">
        <Typography.Body selectable>Use approved references.</Typography.Body>
      </InteractionCard.Details>
    </InteractionCard.SheetBody>
  ),
};
