import { toAgentMessageDisplayParts } from '../../../agentParts';
import { partitionMessageParts } from '../../partitionMessageParts';
import { getFileToolContent } from '../fileToolContentPresentation';
import type { ToolMessagePart } from '../toolPartState';

function tool(input: Partial<ToolMessagePart> = {}): ToolMessagePart {
  return {
    type: 'dynamic-tool',
    toolName: 'write_file',
    toolCallId: 'call',
    state: 'input-streaming',
    ...input,
  } as ToolMessagePart;
}

test('displays partial content without requiring executable input', () => {
  expect(
    getFileToolContent(tool(), { text: '<html>', name: 'page.html', truncated: false }),
  ).toMatchObject({
    text: '<html>',
    isCode: true,
    isStreaming: true,
  });
});

test('uses authoritative final input instead of a stale live preview', () => {
  expect(
    getFileToolContent(
      tool({
        state: 'input-available',
        input: { filename: 'report.md', content: '# Complete' },
      }),
      { text: '# Incomplete', truncated: false },
    ),
  ).toMatchObject({
    text: '# Complete',
    isCode: false,
    isStreaming: false,
  });
});

test('uses the confirmed filename and type once a note is saved', () => {
  expect(
    getFileToolContent(
      tool({
        state: 'output-available',
        input: { filename: 'meeting notes', content: 'Minutes' },
        output: { status: 'created', filename: 'meeting notes.txt' },
      }),
    ),
  ).toMatchObject({ name: 'meeting notes.txt', text: 'Minutes', isCode: false });
});

test('shows replacement text, not the old text or serialized edit arguments', () => {
  expect(
    getFileToolContent(
      tool({
        toolName: 'edit_file',
        state: 'input-available',
        input: { old_string: 'before', new_string: 'after', file_entry_id: 'private-id' },
      }),
    ),
  ).toMatchObject({ text: 'after' });
});

test.each([
  { old_string: 'drop', new_string: '' },
  { edits: [{ old_string: 'before', new_string: 'after' }] },
])('shows the stored excerpt for a deletion or batch only after a successful edit', (input) => {
  const output = { filename: 'notes.md', snippet: 'context\nafter', snippetStartLine: 9 };
  const edit = { toolName: 'edit_file', state: 'output-available' as const, input };
  expect(
    getFileToolContent(tool({ ...edit, output: { ...output, status: 'edited' } })),
  ).toMatchObject({
    name: 'notes.md',
    text: output.snippet,
    isCode: false,
    excerptStartLine: 9,
  });
  expect(
    getFileToolContent(tool({ ...edit, output: { ...output, status: 'error' } })),
  ).toBeUndefined();
});

test('retains the visible partial content after an interrupted call', () => {
  expect(
    getFileToolContent(
      tool({
        state: 'output-error',
        errorText: '',
        inputPreview: { text: 'partial', truncated: false },
      }),
    ),
  ).toMatchObject({ text: 'partial', isStreaming: false });
});

test('preserves the full completed content beyond the streaming preview budget', () => {
  const text = 'body\n'.repeat(10_000);
  const content = getFileToolContent(
    tool({
      state: 'output-available',
      input: { filename: 'report.md', content: text },
    }),
  );
  expect(content).toMatchObject({ text, truncated: false, isCode: false, isStreaming: false });
});

test('keeps file content previews for aliased write_file and edit_file tools across projection and partitioning', () => {
  const projected =
    toAgentMessageDisplayParts([
      {
        id: 'write-alias',
        type: 'dynamic-tool',
        toolCallId: 'call-write',
        toolName: 'write_file_alias',
        toolRef: { source: 'builtin', capabilityId: 'write_file' },
        title: 'write_file_alias',
        state: 'output-available',
        input: { filename: 'report.md', content: 'Draft' },
        output: { value: { status: 'created', filename: 'report.md' }, artifacts: [] },
      },
      {
        id: 'edit-alias',
        type: 'dynamic-tool',
        toolCallId: 'call-edit',
        toolName: 'edit_file_alias',
        toolRef: { source: 'builtin', capabilityId: 'edit_file' },
        title: 'edit_file_alias',
        state: 'output-available',
        input: { old_string: 'old', new_string: 'new' },
        output: { value: { status: 'edited', filename: 'report.md' }, artifacts: [] },
      },
    ]).parts ?? [];

  const processParts = partitionMessageParts(projected).process.map(
    ({ part }) => part as ToolMessagePart,
  );
  expect(processParts).toHaveLength(2);
  expect(getFileToolContent(processParts[0])).toMatchObject({
    name: 'report.md',
    text: 'Draft',
  });
  expect(getFileToolContent(processParts[1])).toMatchObject({
    name: 'report.md',
    text: 'new',
  });
});
