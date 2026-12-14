import FileTextIcon from '@cherrystudio/app-icons/icons/file-text';
import HashIcon from '@cherrystudio/app-icons/icons/hash';
import { Button, ExportPreview, Glyph, Typography } from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';

const meta = { title: 'Components/Export preview' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
const labels = {
  previous: 'Previous',
  next: 'Next',
  page: (index: number, count: number) => `${index} / ${count}`,
};
const items = [
  { value: 'html', label: 'HTML', icon: FileTextIcon },
  { value: 'markdown', label: 'Markdown', icon: HashIcon },
] as const;

function Example({ files = false }: { files?: boolean }) {
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<'html' | 'markdown'>('markdown');
  const [index, setIndex] = useState(0);
  const close = () => setOpen(false);
  return (
    <>
      <Button onPress={() => setOpen(true)}>Preview</Button>
      {open ? (
        <ExportPreview.Sheet
          kind={files ? 'files' : 'document'}
          onClose={close}
          onShare={close}
          saveLabel="Save"
          onSave={close}
          shareLabel="Share"
          isPending={false}
          formatControls={
            files ? undefined : (
              <ExportPreview.Formats<'html' | 'markdown'>
                label="Format"
                items={items}
                value={format}
                onValueChange={setFormat}
                disabled={false}
              />
            )
          }
        >
          {(bottomInset) =>
            files ? (
              <ExportPreview.FilePages
                items={[
                  { uri: '1', name: 'Phone notes.txt' },
                  { uri: '2', name: 'Changelog.txt' },
                ]}
                index={index}
                onIndexChange={setIndex}
                labels={labels}
                original
                failureLabel="Unavailable"
                bottomInset={bottomInset}
                renderFileIcon={() => <Glyph icon={FileTextIcon} size="empty" />}
              />
            ) : (
              <ExportPreview.Pages
                items={['Draft']}
                bottomInset={bottomInset}
                labels={labels}
                index={0}
                onIndexChange={setIndex}
                renderItem={(_, frame) => (
                  <ExportPreview.Source
                    filename={format === 'html' ? 'draft.html' : 'draft.md'}
                    source={'## Preview\n\nContent\n\n'.repeat(35)}
                    detail="1 KB"
                    format={format}
                    bottomInset={bottomInset}
                  >
                    <ExportPreview.Viewport
                      width={frame.width}
                      height={frame.height}
                      sourceWidth={360}
                      bottomInset={bottomInset}
                    >
                      {() => <Typography.Body>Scaled page</Typography.Body>}
                    </ExportPreview.Viewport>
                  </ExportPreview.Source>
                )}
              />
            )
          }
        </ExportPreview.Sheet>
      ) : null}
    </>
  );
}
export const Document: Story = { render: () => <Example /> };
export const Files: Story = { render: () => <Example files /> };
