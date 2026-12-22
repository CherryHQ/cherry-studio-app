import { AnswerCarousel, Typography, type ExpandAnswerRequest } from '@cherrystudio/ui/components';
import {
  ContentStack,
  FullScreenLayerProvider,
  FullScreenLayerHost,
} from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';

const meta = { title: 'Components/Answer carousel' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const ids = ['One', 'Two', 'Three'];
const pageLabel = (index: number) => `${ids[index]}, ${index + 1} of ${ids.length}`;
function Example({ reject, expandable }: { reject: boolean; expandable?: boolean }) {
  const [request, setRequest] = useState<ExpandAnswerRequest>();
  const [activeId, setActiveId] = useState(ids[0]!);
  const index = ids.indexOf(activeId);
  return (
    <FullScreenLayerProvider>
      <FullScreenLayerHost>
        <AnswerCarousel.Transcript active={Boolean(request)}>
          <ContentStack size="fullWidth" gap="control">
            <AnswerCarousel
              activeId={activeId}
              onExpand={expandable ? setRequest : undefined}
              ids={ids}
              pageLabel={pageLabel}
              accessibilityLabel="Responses"
              onSelect={async (id) => {
                if (!reject) setActiveId(id);
                return !reject;
              }}
              renderCard={(id, index) => (
                <AnswerCarousel.Card
                  name={id}
                  truncated={index === 0}
                  lengthLabel={() => '95 characters'}
                  pendingLabel="Composing"
                  status={index === 1 ? 'pending' : index === 2 ? 'error' : undefined}
                  accessibilityHint="Read response"
                >
                  {index === 1 ? (
                    <AnswerCarousel.Pending label="Composing" />
                  ) : index === 2 ? (
                    <AnswerCarousel.Skeleton />
                  ) : (
                    <Typography.Body>{'A paragraph in the preview. '.repeat(30)}</Typography.Body>
                  )}
                </AnswerCarousel.Card>
              )}
            />
            <AnswerCarousel.Navigation
              title={activeId}
              previousLabel="Previous"
              nextLabel="Next"
              pageLabel={pageLabel(index)}
              countLabel={`${index + 1} / ${ids.length}`}
              onPrevious={index > 0 ? () => setActiveId(ids[index - 1]!) : undefined}
              onNext={index < ids.length - 1 ? () => setActiveId(ids[index + 1]!) : undefined}
            />
          </ContentStack>
        </AnswerCarousel.Transcript>
        {request ? (
          <AnswerCarousel.Reader
            request={request}
            shownId={activeId}
            ids={ids}
            onSelect={setActiveId}
            onClosed={() => setRequest(undefined)}
            title={activeId}
            pendingLabel="Composing"
            pageLabel={pageLabel}
            accessibilityLabel="Responses"
            closeLabel="Close"
            renderPage={(id) => (
              <AnswerCarousel.Page isRunning={false}>
                <Typography.Body>{`${id}\n`.repeat(80)}</Typography.Body>
              </AnswerCarousel.Page>
            )}
          />
        ) : null}
      </FullScreenLayerHost>
    </FullScreenLayerProvider>
  );
}
export const Preview: Story = { render: () => <Example reject={false} /> };
export const ReturnToSavedAnswer: Story = { render: () => <Example reject /> };
export const OpenAndSwipe: Story = { render: () => <Example reject={false} expandable /> };
