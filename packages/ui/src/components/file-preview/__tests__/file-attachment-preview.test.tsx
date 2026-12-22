import AudioLinesIcon from '@cherrystudio/app-icons/icons/audio-lines';
import FileIcon from '@cherrystudio/app-icons/icons/file';
import FileCode2Icon from '@cherrystudio/app-icons/icons/file-code-2';
import FileJsonIcon from '@cherrystudio/app-icons/icons/file-json';
import FileSpreadsheetIcon from '@cherrystudio/app-icons/icons/file-spreadsheet';
import FileTextIcon from '@cherrystudio/app-icons/icons/file-text';
import FileType2Icon from '@cherrystudio/app-icons/icons/file-type-2';
import PresentationIcon from '@cherrystudio/app-icons/icons/presentation';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FileAttachmentPreview } from '../components/file-attachment-preview';
import type { FilePreviewFile } from '../file-preview.types';
import { fileVisualPreset } from '../utils/file-presentation';

const onPress = jest.fn();

const file: FilePreviewFile = {
  displayName: 'release-notes.md',
  extensionLabel: 'MD',
  id: 'file-1',
  kind: 'markdown',
  revision: 1,
  uri: 'file:///documents/release-notes.md',
};
const labels = { openWith: 'Open with', unavailable: 'Unavailable' };

describe('FileAttachmentPreview', () => {
  beforeEach(() => {
    onPress.mockReset();
  });

  it('shows the filename stem and document metadata', () => {
    const renderer = render(
      <FileAttachmentPreview
        categoryLabel="Document"
        file={file}
        labels={labels}
        onPress={onPress}
      />,
    );
    const text = renderer.root.findAllByType('Text').flatMap((node) => node.props.children);

    expect(text).toEqual(['release-notes', 'Document · MD']);
  });

  it.each([
    ['report.docx', 'DOCX', 'document', FileType2Icon, 'text-tag-blue-foreground'],
    ['budget.xlsx', 'XLSX', 'document', FileSpreadsheetIcon, 'text-tag-green-foreground'],
    ['data.csv', 'CSV', 'text', FileSpreadsheetIcon, 'text-tag-green-foreground'],
    ['slides.pptx', 'PPTX', 'document', PresentationIcon, 'text-tag-amber-foreground'],
    ['paper.pdf', 'PDF', 'document', FileTextIcon, 'text-tag-red-foreground'],
    ['index.html', 'HTML', 'html', FileCode2Icon, 'text-tag-blue-foreground'],
    ['config.json', 'JSON', 'text', FileJsonIcon, 'text-tag-blue-foreground'],
    ['release-notes.md', 'MD', 'markdown', FileTextIcon, 'text-muted-foreground'],
    ['notes.txt', 'TXT', 'text', FileTextIcon, 'text-tag-blue-foreground'],
    ['recording.mp3', 'MP3', 'audio', AudioLinesIcon, 'text-muted-foreground'],
    ['archive.zip', 'ZIP', 'document', FileTextIcon, 'text-muted-foreground'],
    ['page', '', 'html', FileCode2Icon, 'text-tag-blue-foreground'],
    ['voice', '', 'audio', AudioLinesIcon, 'text-muted-foreground'],
  ] as const)(
    'aligns the icon for %s (%s) with the shared file library preset',
    (displayName, extensionLabel, kind, ExpectedIcon, expectedClassName) => {
      const candidate = { displayName, extensionLabel, kind };
      const expectedPreset = fileVisualPreset(candidate);
      const renderer = render(
        <FileAttachmentPreview
          categoryLabel="Document"
          file={candidate}
          labels={labels}
          onPress={onPress}
        />,
      );
      const icon = renderer.root.findByType(ExpectedIcon);

      expect(expectedPreset.icon).toBe(ExpectedIcon);
      expect(expectedPreset.iconClassName).toBe(expectedClassName);
      expect(icon.props.className).toContain(expectedClassName);
    },
  );

  it('delegates a valid press to the caller', () => {
    const renderer = render(
      <FileAttachmentPreview
        categoryLabel="Document"
        file={file}
        labels={labels}
        onPress={onPress}
      />,
    );
    const pressable = renderer.root.findByProps({ accessibilityRole: 'button' });
    act(() => pressable.props.onPress());

    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('renders a disabled unavailable state without opening', () => {
    const renderer = render(
      <FileAttachmentPreview categoryLabel="Document" labels={labels} onPress={onPress} />,
    );
    const pressable = renderer.root.findByProps({ accessibilityRole: 'button' });
    const icon = renderer.root.findByType(FileIcon);

    expect(pressable.props.disabled).toBe(true);
    expect(pressable.props.accessibilityLabel).toBe('Unavailable');
    expect(icon.props.className).toContain('text-muted-foreground');
    act(() => pressable.props.onPress());
    expect(onPress).not.toHaveBeenCalled();
  });
});

function render(element: React.ReactElement): ReactTestRenderer {
  let renderer: ReactTestRenderer | undefined;
  act(() => {
    renderer = create(element);
  });
  if (!renderer) throw new Error('Renderer was not created');
  return renderer;
}
