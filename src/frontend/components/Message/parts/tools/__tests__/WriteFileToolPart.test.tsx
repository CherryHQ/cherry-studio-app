import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { CherryMessagePart } from '@/shared/data/types/message';

import type { ToolMessagePart } from '../toolPartState';
import { isWriteFileToolPart, WriteFileToolPart } from '../WriteFileToolPart';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

// The real component barrel reaches ESM-only packages Jest cannot parse.
jest.mock('@/frontend/components/MessageDetail', () => {
  const { createElement } = jest.requireActual('react');
  return {
    MessageDetailText: (props: object) => createElement('TextSection', props),
    MessageDetailValue: (props: object) => createElement('ValueSection', props),
  };
});

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    MessagePart: {
      TextSection: (props: object) => createElement('TextSection', props),
      Tool: (props: object) => createElement('Tool', props),
      ValueSection: (props: object) => createElement('ValueSection', props),
    },
  };
});

jest.mock('@/frontend/components/FileEntryPreview', () => {
  const { createElement } = jest.requireActual('react');
  return { FileEntryPreview: (props: object) => createElement('FileEntryPreview', props) };
});
jest.mock('../GenericToolPart', () => {
  const { createElement } = jest.requireActual('react');
  return { GenericToolPart: (props: object) => createElement('GenericToolPart', props) };
});

const ENTRY_ID = '00000000-0000-7000-8000-000000000001';

describe('WriteFileToolPart', () => {
  it('claims only write_file parts', () => {
    expect(isWriteFileToolPart(toolPart({ output: {} }))).toBe(true);
    expect(isWriteFileToolPart(toolPart({ output: {}, toolName: 'read_file' }))).toBe(false);
  });

  it('summarizes a successful write without exposing its internal entry id', () => {
    const renderer = render(
      toolPart({
        output: { status: 'created', fileEntryId: ENTRY_ID, filename: 'report.md', size: 9 },
      }),
    );

    expect(renderer.root.findAllByType('FileEntryPreview')).toHaveLength(0);
    expect(renderer.root.findAllByType('GenericToolPart')).toHaveLength(0);
    expect(renderer.root.findByProps({ testID: 'write-file-tool-part' }).props.statusText).toBe(
      'chat.builtinTool.file.created',
    );
    expect(renderer.root.findByType('ValueSection').props.value).toEqual({
      'chat.builtinTool.file.filename': 'report.md',
      'chat.builtinTool.file.size': '9 B',
    });
  });

  it.each([
    ['append', 'draft_updated', 'chat.builtinTool.file.edited'],
    ['overwrite', 'version_created', 'chat.builtinTool.file.versionCreated'],
  ])('summarizes a confirmed %s by its effect', (operation, effect, key) => {
    const renderer = render(
      toolPart({
        output: { status: 'created', filename: 'report.md', operation, effect },
      }),
    );
    expect(renderer.root.findByProps({ testID: 'write-file-tool-part' }).props.statusText).toBe(
      key,
    );
    expect(renderer.root.findByType('ValueSection').props.title).toBe(key);
  });

  it('surfaces a rejected write, which has no artifact to speak for it', () => {
    const renderer = render(
      toolPart({ output: { status: 'error', message: 'Invalid filename: ...' } }),
    );

    expect(renderer.root.findAllByType('FileEntryPreview')).toHaveLength(0);
    expect(renderer.root.findByProps({ testID: 'write-file-tool-part' })).toBeDefined();
  });

  it.each([
    ['a non-object output', 'written'],
    ['an unknown status', { status: 'queued' }],
    ['an error without a message', { status: 'error' }],
  ])('falls back to the generic rendering for %s', (_case, output) => {
    const renderer = render(toolPart({ output }));

    expect(renderer.root.findByType('GenericToolPart')).toBeDefined();
    expect(renderer.root.findAllByType('FileEntryPreview')).toHaveLength(0);
  });

  it('shows file content generation before complete arguments arrive', () => {
    const renderer = render(toolPart({ input: undefined, state: 'input-streaming' }));

    expect(renderer.root.findAllByType('GenericToolPart')).toHaveLength(0);
    expect(renderer.root.findAllByType('ValueSection')).toHaveLength(0);
    expect(renderer.root.findByProps({ testID: 'write-file-tool-part' }).props).toMatchObject({
      state: 'running',
      statusText: 'chat.builtinTool.file.generating',
    });
  });

  it('shows the filename but not the file body while writing', () => {
    const renderer = render(
      toolPart({
        input: { filename: 'report.md', content: '<html>large generated document</html>' },
        state: 'input-available',
      }),
    );

    expect(renderer.root.findAllByType('GenericToolPart')).toHaveLength(0);
    expect(renderer.root.findByProps({ testID: 'write-file-tool-part' }).props).toMatchObject({
      state: 'running',
      statusText: 'chat.builtinTool.file.writing',
    });
    expect(renderer.root.findByType('ValueSection').props.value).toEqual({
      'chat.builtinTool.file.filename': 'report.md',
    });
  });
});

function render(part: ToolMessagePart): ReactTestRenderer {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<WriteFileToolPart part={part} />);
  });
  return renderer;
}

function toolPart(overrides: Partial<Record<string, unknown>>): ToolMessagePart {
  return {
    input: {},
    state: 'output-available',
    toolCallId: 'call-1',
    toolName: 'write_file',
    type: 'dynamic-tool',
    ...overrides,
  } as Extract<CherryMessagePart, { type: 'dynamic-tool' }>;
}
