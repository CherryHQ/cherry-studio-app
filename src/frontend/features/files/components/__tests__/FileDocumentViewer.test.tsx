import type { FilePreviewSelection } from '@cherrystudio/file-preview-webview/protocol';
import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { getChatComposerHandoff } from '@/frontend/appShell/navigation/chat';
import { FileEntrySchema } from '@/shared/data/types/file';

import { FileDocumentViewer } from '../FileDocumentViewer';

const mockReturnToChat = jest.fn();

jest.mock('@/frontend/appShell/navigation/chat', () =>
  jest.requireActual('@/frontend/appShell/navigation/chat/chatComposerHandoff'),
);
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@cherrystudio/ui/components', () => ({
  Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
  Button: () => null,
  OverflowGuide: () => null,
}));
jest.mock('@/frontend/components/AgentMenu', () => ({
  AgentMenu: (props: object) => jest.requireActual('react').createElement('AgentMenu', props),
}));
jest.mock('@/frontend/components/FileEntryPreview', () => ({
  canPreviewDocument: () => true,
  useOpenFileEntry: () => ({}),
}));
jest.mock('../../hooks/useAddFileToChat', () => ({
  useAddFileToChat: () => ({ returnsToSourceChat: false }),
}));
jest.mock('../../hooks/useDocumentPreviewPage', () => ({
  useDocumentPreviewPage: () => ({ data: {} }),
}));
jest.mock('../../hooks/useReturnToChat', () => ({ useReturnToChat: () => mockReturnToChat }));
jest.mock('../../hooks/useSelectionSourceChat', () => ({ acceptsSelection: () => true }));
jest.mock('../FileDocumentPreview', () => ({
  FileDocumentPreview: (props: object) =>
    jest.requireActual('react').createElement('Preview', props),
}));
jest.mock('../FileViewerHeader', () => ({
  FileViewerHeader: (props: object) => jest.requireActual('react').createElement('Header', props),
}));
jest.mock('@cherrystudio/ui/layout', () => ({
  StateRegion: jest.requireActual('@cherrystudio/ui/layout').StateRegion,

  PageFooter: ({ children }: { children: ReactNode }) => children,
}));

it('hands an Office reference to a new chat with the matching managed attachment and selection', () => {
  const entry = FileEntrySchema.parse({
    id: '00000000-0000-7000-8000-000000000001',
    filename: 'report.docx',
    mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    provenance: 'generated',
    size: 100,
    createdAt: 1,
    updatedAt: 42,
  });
  const selected: FilePreviewSelection = {
    sourceId: entry.id,
    revision: String(entry.updatedAt),
    anchor: { format: 'docx', paragraph: 2 },
    excerpt: 'Selected text',
  };
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <FileDocumentViewer file={{ kind: 'managed', uri: 'file:///report.docx', entry }} />,
    );
  });
  try {
    act(() => renderer.root.findByType('Header' as never).props.items[0].onPress());
    act(() => renderer.root.findByType('Preview' as never).props.onSelection(selected));
    act(() => renderer.root.findByType('AgentMenu' as never).props.onSelect({ id: 'writer' }));
    expect(mockReturnToChat).toHaveBeenCalledWith({
      kind: 'draft',
      agentId: 'writer',
      composerHandoff: expect.any(String),
    });
    const handoff = getChatComposerHandoff(mockReturnToChat.mock.calls[0]![0].composerHandoff);
    expect(handoff).toMatchObject({
      attachments: [{ fileEntryId: entry.id, status: 'ready' }],
      draft: '',
      selection: {
        label: 'report.docx · ¶3',
        selection: { file_entry_id: entry.id, anchor: selected.anchor, excerpt: selected.excerpt },
      },
    });
  } finally {
    act(() => renderer.unmount());
  }
});
