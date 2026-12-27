import {
  Button,
  MediaWorkspace,
  VideoPreview,
  SurfaceStatusBar,
  MediaToolbar,
  MediaDetails,
  Section,
  Typography,
} from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { fn } from 'storybook/test';

const meta = { title: 'Components/Media workspace' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Recovery: Story = {
  render: () => (
    <MediaWorkspace immersive={false}>
      <SurfaceStatusBar />
      <MediaWorkspace.Canvas blocked={false}>
        <MediaWorkspace.Failure
          aspectRatio={1.5}
          title="Image unavailable"
          prompt="A coastal town at dawn"
        >
          <Inline gap="compact" justify="center">
            <Button onPress={fn()} shape="pill" size="sm">
              <Button.Label>Retry</Button.Label>
            </Button>
            <Button onPress={fn()} shape="pill" size="sm" variant="secondary">
              <Button.Label>Edit</Button.Label>
            </Button>
          </Inline>
        </MediaWorkspace.Failure>
      </MediaWorkspace.Canvas>
    </MediaWorkspace>
  ),
};
export const Versions: Story = {
  render: () => (
    <MediaWorkspace immersive>
      <MediaWorkspace.Canvas blocked={false}>
        <MediaWorkspace.Stage inPane={false} showChrome />
      </MediaWorkspace.Canvas>
      <MediaToolbar
        back={{ label: 'Back', onPress: fn() }}
        destination={{ title: 'Sketches', accessibilityLabel: 'Open sketches', onPress: fn() }}
        items={[{ id: 'details', label: 'Details', onPress: fn() }]}
        menuLabel="More"
        inPane={false}
      />
      <MediaWorkspace.Controls>
        <MediaWorkspace.Counter position={2} count={3} />
        <MediaWorkspace.Versions
          parents={[{ label: 'Original', id: 'original', state: 'error' }]}
          current={{ label: 'Current', id: 'current' }}
          descendants={[{ label: 'Variant', id: 'variant', state: 'pending' }]}
          onFocus={fn()}
          onPreview={fn()}
        />
      </MediaWorkspace.Controls>
    </MediaWorkspace>
  ),
};

export const Details: Story = {
  render: () => (
    <MediaDetails>
      <MediaToolbar.Overview title="Sketches" detail="Three versions" />
      <MediaDetails.Excerpt
        label="Request"
        action={
          <Button onPress={fn()} variant="secondary" size="xs">
            <Button.Label>Copy</Button.Label>
          </Button>
        }
      >
        <Typography.Body selectable>A coastal town at dawn</Typography.Body>
      </MediaDetails.Excerpt>
      <MediaDetails.Group label="Parameters">
        <Section>
          <Section.Item
            label="Size"
            trailing={<MediaDetails.Value>1536 × 1024</MediaDetails.Value>}
          />
        </Section>
      </MediaDetails.Group>
    </MediaDetails>
  ),
};

export const LocalVideo: StoryObj<{ uri: string }> = {
  args: { uri: '' },
  render: ({ uri }) => (
    <VideoPreview
      uri={uri}
      accessibilityLabel="Video"
      fallback={
        <Typography.Description>
          Enter a local file URI in the story controls to preview a clip.
        </Typography.Description>
      }
    />
  ),
};
