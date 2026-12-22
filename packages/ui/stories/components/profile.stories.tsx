import { IdentityAvatar, LongText, Profile, Section, Button } from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { fn } from 'storybook/test';

const meta = { title: 'Components/Profile' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

function Editor() {
  const [name, setName] = useState('Ada');
  return (
    <Profile.Editor headerHeight={0} inSheet={false} footer={<Button onPress={fn()}>Save</Button>}>
      <Profile.Header>
        <Profile.EditableAvatar>
          <IdentityAvatar initial="A" size={Profile.avatarSize} accessibilityLabel="Portrait" />
        </Profile.EditableAvatar>
        <Profile.Identity editing>
          <Profile.Name
            variant="prominent"
            accessibilityLabel="Name"
            value={name}
            onChangeText={setName}
            invalid={!name.trim()}
          />
        </Profile.Identity>
      </Profile.Header>
      <Section title="Notes">
        <LongText.Preview placeholder="Describe your work" value="" />
      </Section>
    </Profile.Editor>
  );
}

export const InlineDraft: Story = { render: () => <Editor /> };
function InlineRow() {
  const [name, setName] = useState('Research');
  return (
    <Profile.Header layout="editableRow">
      <Profile.EditableAvatar compact>
        <IdentityAvatar initial="R" size={Profile.compactAvatarSize} accessibilityLabel="Photo" />
      </Profile.EditableAvatar>
      <Profile.Name
        accessibilityLabel="Name"
        onChangeText={setName}
        placeholder="Name"
        value={name}
        variant="row"
      />
    </Profile.Header>
  );
}
export const CompactDraft: Story = { render: () => <InlineRow /> };
export const ReadOnly: Story = {
  render: () => (
    <Profile.Details>
      <Profile.Header>
        <IdentityAvatar initial="J" size={Profile.avatarSize} accessibilityLabel="Portrait" />
        <Profile.Identity>
          <Profile.Title>Jo</Profile.Title>
          <Profile.Subtitle group="Research" status="Active" description="Shared with the team" />
        </Profile.Identity>
      </Profile.Header>
    </Profile.Details>
  ),
};
