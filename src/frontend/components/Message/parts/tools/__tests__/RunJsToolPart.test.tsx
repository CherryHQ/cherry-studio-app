import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { CherryMessagePart } from '@/shared/data/types/message';

import { RunJsToolPart } from '../RunJsToolPart';
import type { ToolMessagePart } from '../toolPartState';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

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
    formatMessagePartValue: (value: unknown) => JSON.stringify(value),
    MessagePart: {
      TextSection: (props: object) => createElement('TextSection', props),
      Tool: (props: object) => createElement('Tool', props),
    },
  };
});

jest.mock('../GenericToolPart', () => {
  const { createElement } = jest.requireActual('react');
  return { GenericToolPart: (props: object) => createElement('GenericToolPart', props) };
});

jest.mock('../ToolProgress', () => {
  const { createElement } = jest.requireActual('react');
  return { ToolProgress: (props: object) => createElement('ToolProgress', props) };
});

describe('RunJsToolPart', () => {
  it('shows the result, the code as code, and console output', () => {
    const renderer = render(
      toolPart({ output: { status: 'ok', result: { total: 42 }, logs: 'summed\n' } }),
    );

    expect(sections(renderer)).toEqual([
      ['chat.tool.result', '{"total":42}'],
      ['chat.tool.code', 'return { total: 42 }'],
      ['chat.tool.logs', 'summed\n'],
    ]);
  });

  it('shows a falsy result the code did return', () => {
    expect(sections(render(toolPart({ output: { status: 'ok', result: 0 } })))).toEqual([
      ['chat.tool.result', '0'],
      ['chat.tool.code', 'return { total: 42 }'],
    ]);
  });

  it('shows output cut to the model budget in place of the result and console output', () => {
    const cut = 'Warning: truncated output (original token count: 20000)\n…';
    expect(
      sections(
        render(
          toolPart({ output: { status: 'ok', output: cut, fullOutputFileEntryId: 'file-1' } }),
        ),
      ),
    ).toEqual([
      ['chat.tool.result', cut],
      ['chat.tool.code', 'return { total: 42 }'],
    ]);
    expect(
      sections(
        render(
          toolPart({
            output: { status: 'error', kind: 'cancelled', message: 'Cancelled.', output: cut },
          }),
        ),
      ),
    ).toEqual([
      ['chat.tool.error', 'Cancelled.'],
      ['chat.tool.code', 'return { total: 42 }'],
      ['chat.tool.logs', cut],
    ]);
  });

  it('marks a script failure as a failed call', () => {
    const renderer = render(
      toolPart({ output: { status: 'error', kind: 'syntax', message: 'Compiling JS failed' } }),
    );

    expect(renderer.root.findByType('Tool').props.statusTone).toBe('danger');
    expect(sections(renderer)[0]).toEqual(['chat.tool.error', 'Compiling JS failed']);
  });

  it.each([
    ['a running call', { state: 'input-available', output: undefined }],
    ['an unrecognized output', { output: 'ok' }],
    ['a running script', { toolName: 'codemode', state: 'input-available', output: undefined }],
    [
      'a script the app closed out',
      {
        toolName: 'codemode',
        state: 'output-error',
        errorText: 'The tool ended without a confirmed result.',
        providerMetadata: { cherry: { settledByApp: true } },
      },
    ],
  ])('falls back to generic rendering for %s', (_case, overrides) => {
    expect(render(toolPart(overrides)).root.findByType('GenericToolPart')).toBeDefined();
  });

  it('shows a finished script with its output, the tool calls it made, and its code', () => {
    const renderer = render(
      toolPart({
        toolName: 'codemode',
        output: {
          output: 'Script completed\nWall time 0.1 seconds\nOutput:\n42',
          details: {
            calls: [
              {
                id: 1,
                name: 'mcp_lookup_0ab12cd',
                title: 'lookup',
                subject: { url: 'https://a.test/report.pdf' },
                args: '{"url":"https://a.test"}',
                status: 'ok',
              },
              {
                id: 2,
                name: 'web_fetch',
                subject: {},
                args: '{"url":"https://b.test"}',
                status: 'cancelled',
              },
            ],
          },
        },
      }),
    );

    expect(sections(renderer)).toEqual([
      ['chat.tool.result', 'Script completed\nWall time 0.1 seconds\nOutput:\n42'],
      ['chat.tool.code', 'return { total: 42 }'],
    ]);
    expect(renderer.root.findByType('ToolProgress').props.progress.calls).toEqual([
      {
        id: '1',
        name: 'mcp_lookup_0ab12cd',
        title: 'lookup',
        subject: 'https://a.test/report.pdf',
        args: '{"url":"https://a.test"}',
        status: 'ok',
      },
      { id: '2', name: 'web_fetch', args: '{"url":"https://b.test"}', status: 'interrupted' },
    ]);
  });

  it('uses the codemode protocol even when toolRef maps capabilityId to run_js', () => {
    const renderer = render(
      toolPart({
        toolName: 'codemode',
        toolRef: { source: 'builtin', capabilityId: 'run_js' },
        output: {
          output: 'Script completed\nOutput:\n99',
          details: { calls: [] },
        },
      }),
    );

    expect(sections(renderer)).toEqual([
      ['chat.tool.result', 'Script completed\nOutput:\n99'],
      ['chat.tool.code', 'return { total: 42 }'],
    ]);
  });

  it('shows a failed script with its error text and its code', () => {
    const renderer = render(
      toolPart({
        toolName: 'codemode',
        state: 'output-error',
        output: undefined,
        errorText: 'Script error:\nSyntaxError: unexpected token',
      }),
    );

    expect(renderer.root.findByType('Tool').props.statusTone).toBe('danger');
    expect(sections(renderer)).toEqual([
      ['chat.tool.error', 'Script error:\nSyntaxError: unexpected token'],
      ['chat.tool.code', 'return { total: 42 }'],
    ]);
  });

  it('shows recorded child calls with subject on a failed or timed-out script', () => {
    const renderer = render(
      toolPart({
        toolName: 'codemode',
        state: 'output-error',
        errorText: 'Script timed out: its deadline passed while it was not running.',
        output: {
          status: 'error',
          error: {
            code: 'script_timeout',
            message: 'Script timed out: its deadline passed while it was not running.',
            retryable: false,
          },
          details: {
            calls: [
              {
                id: 1,
                name: 'write_file',
                subject: { path: 'notes/a.md' },
                args: '{"content":"..."}',
                status: 'ok',
              },
            ],
          },
        },
      }),
    );

    expect(renderer.root.findByType('Tool').props.statusTone).toBe('danger');
    expect(renderer.root.findByType('ToolProgress').props.progress.calls).toEqual([
      {
        id: '1',
        name: 'write_file',
        subject: 'notes/a.md',
        args: '{"content":"..."}',
        status: 'ok',
      },
    ]);
  });
});

function sections(renderer: ReactTestRenderer): [string, string][] {
  return renderer.root
    .findAllByType('TextSection')
    .map((section) => [section.props.title, section.props.value]);
}

function render(part: ToolMessagePart): ReactTestRenderer {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<RunJsToolPart part={part} />);
  });
  return renderer;
}

function toolPart(overrides: Partial<Record<string, unknown>>): ToolMessagePart {
  return {
    input: { code: 'return { total: 42 }' },
    state: 'output-available',
    toolCallId: 'call-1',
    toolName: 'run_js',
    type: 'dynamic-tool',
    ...overrides,
  } as Extract<CherryMessagePart, { type: 'dynamic-tool' }>;
}
