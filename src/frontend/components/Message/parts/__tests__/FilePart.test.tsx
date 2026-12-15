import type { ReactElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useFileOcrState } from '@/frontend/hooks/file';
import type { CherryMessagePart } from '@/shared/data/types/message';

import { FilePart } from '../FilePart';

jest.mock('@cherrystudio/ui/components', () => ({
  Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
  BackgroundPressExclusion: (props: object) =>
    jest.requireActual('react').createElement('BackgroundPressExclusion', props),
}));

jest.mock('@/frontend/hooks/file', () => ({
  useFileOcrState: jest.fn(),
  useAudioTranscriptionActivity: jest.fn(),
}));

jest.mock('@/frontend/components/FileEntryPreview', () => {
  const { createElement } = jest.requireActual('react');
  return {
    FileEntryPreview: (props: object) => createElement('FileEntryPreview', props),
  };
});

describe('FilePart', () => {
  test('protects a standalone managed attachment from background presses', () => {
    const part = {
      ...filePart('application/pdf'),
      providerMetadata: {
        cherry: { fileEntryId: '00000000-0000-7000-8000-000000000001' },
      },
    };
    const renderer = render(<FilePart part={part} />);

    const exclusion = renderer.root.findByType('BackgroundPressExclusion');
    expect(exclusion.findByType('FileEntryPreview').props).toMatchObject({
      entryId: '00000000-0000-7000-8000-000000000001',
      variant: 'attachment',
    });
  });

  test('shows recognition progress of a scanned PDF on its own tile', () => {
    const part = {
      ...filePart('application/pdf'),
      providerMetadata: { cherry: { fileEntryId: '00000000-0000-7000-8000-000000000001' } },
    };
    jest
      .mocked(useFileOcrState)
      .mockReturnValue({ status: 'recognizing', kind: 'pdf', completedPages: 12, totalPages: 40 });
    const preview = render(<FilePart part={part} />).root.findByType('FileEntryPreview');
    expect(preview.props.transfer).toMatchObject({ state: 'processing', progress: 0.3 });
    expect(render(preview.props.badge).toJSON()).toMatchObject({ children: ['12/40'] });

    jest.mocked(useFileOcrState).mockReturnValue(undefined);
    const idle = render(<FilePart part={part} />).root.findByType('FileEntryPreview');
    expect(idle.props.transfer).toBeUndefined();
    expect(idle.props.badge).toBeUndefined();
  });

  test('does not render unmanaged attachments', () => {
    const renderer = render(<FilePart part={filePart('application/pdf')} />);

    expect(renderer.toJSON()).toBeNull();
  });
});

function render(element: ReactElement): ReactTestRenderer {
  let renderer: ReactTestRenderer | undefined;
  act(() => {
    renderer = create(element);
  });
  if (!renderer) {
    throw new Error('Renderer was not created');
  }
  return renderer;
}

function filePart(mediaType: string): Extract<CherryMessagePart, { type: 'file' }> {
  return {
    filename: 'brief.pdf',
    mediaType,
    type: 'file',
    url: 'file:///old-sandbox/brief.pdf',
  };
}
