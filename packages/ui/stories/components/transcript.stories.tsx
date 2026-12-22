import { Transcript, Typography, ContentState } from '@cherrystudio/ui/components';
import {
  ConversationFrame,
  FullScreenLayerProvider,
  useTranscriptInsets,
} from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';

const meta = { title: 'Components/Transcript' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

function Example({ state }: { state: 'opening' | 'older' | 'retry' | 'ready' }) {
  const { contentTopInset } = useTranscriptInsets({ reportedHeaderHeight: 44, speechInset: 0 });
  return (
    <FullScreenLayerProvider>
      <ConversationFrame
        headerPlacement="inline"
        renderHeader={() => <Typography.Body>Conversation</Typography.Body>}
      >
        <Transcript
          contentTopInset={contentTopInset}
          loadingLabel="Loading history"
          isLoadingMore={state === 'older'}
          isCoverVisible={state === 'opening'}
          error={
            state === 'retry' ? (
              <ContentState.Error layout="leading" description="Could not load more" />
            ) : null
          }
        >
          <Transcript.SourceDivider accessibilityLabel="Open source" onPress={() => {}}>
            <Typography.Description fit="fixed">From</Typography.Description>
            <Transcript.SourceTitle>Planning a summer trip</Transcript.SourceTitle>
          </Transcript.SourceDivider>
        </Transcript>
      </ConversationFrame>
    </FullScreenLayerProvider>
  );
}
export const Ready: Story = { render: () => <Example state="ready" /> };
export const Opening: Story = { render: () => <Example state="opening" /> };
export const LoadingOlder: Story = { render: () => <Example state="older" /> };
export const HistoryError: Story = { render: () => <Example state="retry" /> };
