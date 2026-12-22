import { getToolActivityTitle } from '../toolActivityTitle';
import type { ToolMessagePart } from '../toolPartState';

const t = ((key: string, options?: Record<string, unknown>) =>
  options?.target ? `${key}:${String(options.target)}` : key) as Parameters<
  typeof getToolActivityTitle
>[1];

function aliasedTool(
  toolName: string,
  capabilityId: string,
  input: Record<string, unknown>,
): ToolMessagePart {
  return {
    type: 'dynamic-tool',
    toolCallId: 'call-1',
    toolName,
    toolRef: { source: 'builtin', capabilityId },
    state: 'input-available',
    input,
  } as ToolMessagePart;
}

describe('getToolActivityTitle', () => {
  test.each([
    [
      aliasedTool('read_file_alias', 'read_file', { path: '/tmp/notes.md' }),
      'chat.toolActivity.readFile:notes.md',
    ],
    [
      aliasedTool('write_file_alias', 'write_file', { filename: 'report.md' }),
      'chat.toolActivity.writeFile:report.md',
    ],
    [
      aliasedTool('edit_file_alias', 'edit_file', { path: 'src/index.ts' }),
      'chat.toolActivity.editFile:index.ts',
    ],
    [
      aliasedTool('web_search_alias', 'web_search', { query: 'cherry studio' }),
      'chat.toolActivity.searchWeb:cherry studio',
    ],
    [
      aliasedTool('desktop_dispatch_alias', 'desktop_dispatch_task', { title: 'Run tests' }),
      'Run tests',
    ],
  ])('resolves structured activity title for aliased built-in tool', (part, expected) => {
    expect(getToolActivityTitle(part, t)).toBe(expected);
  });

  test('preserves meta subagent activity titles', () => {
    const part = {
      type: 'dynamic-tool',
      toolCallId: 'call-subagent',
      toolName: 'stop_subagent',
      toolRef: { source: 'meta', name: 'stop_subagent' },
      state: 'input-available',
      input: {},
    } as ToolMessagePart;
    expect(getToolActivityTitle(part, t)).toBe('chat.subagent.stop');
  });
});
