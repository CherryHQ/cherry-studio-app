import {
  MessageActions,
  MessageBubble,
  MessageAuthor,
  MessageFooter,
  MessageQuote,
  PageControls,
  Typography,
  Button,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';

const meta = { title: 'Components/Message rows' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
function Example({ selecting = false }: { selecting?: boolean }) {
  const [page, setPage] = useState(1);
  const [pending, setPending] = useState(true);
  return (
    <ContentStack size="fullWidth" gap="section">
      <MessageBubble
        variant={selecting ? 'selection' : 'default'}
        editingContext={selecting ? undefined : 'question'}
        attachments={<Typography.Caption>Notes.pdf</Typography.Caption>}
        notices={[{ key: '1', text: 'Two pages were skipped', tone: 'warning' }]}
        quote={<MessageQuote text="From an earlier message" isOpening={false} />}
      >
        <Typography.Body>Compare the notes</Typography.Body>
      </MessageBubble>
      <MessageActions.User>
        <PageControls
          countLabel={`${page}/2`}
          pageLabel={`Page ${page} of 2`}
          previousLabel="Previous"
          nextLabel="Next"
          onPrevious={page === 1 ? undefined : () => setPage(1)}
          onNext={page === 2 ? undefined : () => setPage(2)}
        />
      </MessageActions.User>
      <MessageAuthor
        avatar={<Typography.Body>A</Typography.Body>}
        name="Assistant"
        isSelecting={selecting}
        secondary={{
          text: 'Response model',
          icon: <Typography.Caption>M</Typography.Caption>,
          accessibilityLabel: 'Answered by response model',
        }}
      />
      <MessageBubble.Group continuation={!selecting}>
        <Typography.Body>Here are the differences.</Typography.Body>
      </MessageBubble.Group>
      <MessageFooter
        id="a"
        phase={pending ? 'pending' : selecting ? 'hidden' : 'settled'}
        disclaimer="Check important details."
        actions={
          <MessageActions>
            <Typography.Caption>Actions</Typography.Caption>
          </MessageActions>
        }
      />
      <Button onPress={() => setPending((value) => !value)}>
        {pending ? 'Finish' : 'Restart'}
      </Button>
    </ContentStack>
  );
}
export const Response: Story = { render: () => <Example /> };
export const Selection: Story = { render: () => <Example selecting /> };
