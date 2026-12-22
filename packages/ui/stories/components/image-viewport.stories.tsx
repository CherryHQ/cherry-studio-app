import {
  AnnotatedImage,
  AttachmentImage,
  Button,
  FilePlaceholder,
  ImagePages,
  WebSurface,
  GenerationFrame,
  ImageGenerationLoader,
  type ImageAnnotation,
  OverflowGuide,
  ZoomableImage,
} from '@cherrystudio/ui/components';
import { ContentStack, PageFooter } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { fn } from 'storybook/test';

const meta = { title: 'Components/Image viewport' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
const image = 'https://picsum.photos/id/1015/960/640';

function Markers() {
  const [items, setItems] = useState<ImageAnnotation[]>([{ id: 1, x: 0.4, y: 0.55 }]);
  const [selection, select] = useState<number | null>(1);
  const next = useRef(2);
  return (
    <View className="h-96">
      <AnnotatedImage
        annotations={items}
        canAnnotate
        decode="screen"
        accessibilityLabel="River"
        annotationHint="Hold to add a note"
        annotationLabel={(id) => `Note ${id}`}
        unavailableLabel="Image unavailable"
        uri={image}
        imageCount={1}
        onSwipe={fn()}
        onAddAnnotation={(x, y) => {
          const id = next.current++;
          setItems((old) => [...old, { id, x, y }]);
          select(id);
        }}
        onRemoveAnnotation={(id) => {
          setItems((old) => old.filter((item) => item.id !== id));
          if (id === selection) select(null);
        }}
        onSelectAnnotation={select}
        selectedAnnotationId={selection}
      />
    </View>
  );
}

export const Editable: Story = { render: () => <Markers /> };
export const Viewer: Story = {
  render: () => (
    <ContentStack>
      <ZoomableImage
        uri={image}
        accessibilityLabel="River"
        height={400}
        width={300}
        bottomBalanceInset={48}
        onZoomChange={fn()}
      />
      <PageFooter>
        <Button onPress={fn()}>Add to collection</Button>
      </PageFooter>
    </ContentStack>
  ),
};
export const Loading: Story = {
  render: () => (
    <ContentStack gap="compact">
      <FilePlaceholder.List count={2} />
      <FilePlaceholder.Attachment aspectRatio={4} />
      <GenerationFrame aspectRatio={3}>
        {(size) => <ImageGenerationLoader {...size} active accessibilityLabel="Rendering" />}
      </GenerationFrame>
      <AttachmentImage
        label="River.png"
        failureLabel="Preview unavailable"
        initialAspectRatio={3}
        unavailable
      />
    </ContentStack>
  ),
};
export const External: Story = {
  render: () => (
    <View className="h-96">
      <OverflowGuide title="Local preview unavailable" hint="Open in another application" />
    </View>
  ),
};

export const Pages: Story = {
  render: () => (
    <ImagePages
      images={[{ uri: image, width: 960, height: 640, label: 'Landscape' }]}
      width={320}
      onError={fn()}
      renderLongImage={() => null}
    />
  ),
};
export const DiagramPreview: Story = {
  render: () => (
    <WebSurface.DiagramPreview
      accessibilityLabel="Diagram"
      accessibilityHint="Open in viewer"
      title="Flow"
      onPress={fn()}
      loadingLabel="Rendering"
      action={
        <Button size="sm" onPress={fn()} variant="ghost">
          Copy
        </Button>
      }
    >
      <WebSurface
        surface="transparent"
        javaScriptEnabled={false}
        source={{
          html: '<meta name="viewport" content="width=device-width"><p style="text-align:center;color:#777">Plan → Review → Done</p>',
        }}
      />
    </WebSurface.DiagramPreview>
  ),
};
