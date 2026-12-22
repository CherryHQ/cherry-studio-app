import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { CherryMessagePart } from '@/shared/data/types/message';

import { toAgentMessageDisplayParts } from '../../../agentParts';
import { partitionMessageParts } from '../../partitionMessageParts';
import { ToolPartRenderer } from '../ToolPartRenderer';
import type { ToolMessagePart } from '../toolPartState';

jest.mock('../AgentManagementToolPart', () => mockCreateToolPart('AgentManagementToolPart'));
jest.mock('../DesktopTaskPipPart', () => mockCreateToolPart('DesktopTaskPipPart'));
jest.mock('../GenericToolPart', () => mockCreateToolPart('GenericToolPart'));
jest.mock('../FileToolContent', () => mockCreateToolPart('FileToolContent'));
jest.mock('../EditFileToolPart', () => ({
  ...mockCreateToolPart('EditFileToolPart'),
  isEditFileToolPart: (part: ToolMessagePart) => mockGetToolName(part) === 'edit_file',
}));
jest.mock('../McpToolPart', () => ({
  ...mockCreateToolPart('McpToolPart'),
  isMcpToolPart: (part: ToolMessagePart) => mockGetToolName(part) === 'mcp',
}));
jest.mock('../metaTool/MetaToolPartRenderer', () => ({
  ...mockCreateToolPart('MetaToolPartRenderer'),
  isMetaToolPart: (part: ToolMessagePart) => mockGetToolName(part) === 'meta',
}));
jest.mock('../ReadFileToolPart', () => ({
  ...mockCreateToolPart('ReadFileToolPart'),
  isReadFileToolPart: (part: ToolMessagePart) => mockGetToolName(part) === 'read_file',
}));
jest.mock('../RunJsToolPart', () => mockCreateToolPart('RunJsToolPart'));
jest.mock('../SubagentToolPart', () => mockCreateToolPart('SubagentToolPart'));
jest.mock('../SkillToolPart', () => mockCreateToolPart('SkillToolPart'));
jest.mock('../SshToolPart', () => mockCreateToolPart('SshToolPart'));
jest.mock('../TranscribeAudioToolPart', () => mockCreateToolPart('TranscribeAudioToolPart'));
jest.mock('../../PendingImagePart', () => mockCreateToolPart('PendingImagePart'));
jest.mock('../UserQuestionPart', () => mockCreateToolPart('UserQuestionPart'));
jest.mock('../WebSearchToolPart', () => mockCreateToolPart('WebSearchToolPart'));
jest.mock('../WriteFileToolPart', () => ({
  ...mockCreateToolPart('WriteFileToolPart'),
  isWriteFileToolPart: (part: ToolMessagePart) => mockGetToolName(part) === 'write_file',
}));

describe('ToolPartRenderer', () => {
  it.each([
    ['web_search', 'WebSearchToolPart'],
    ['web_fetch', 'WebSearchToolPart'],
    ['meta', 'MetaToolPartRenderer'],
    ['mcp', 'McpToolPart'],
    ['edit_file', 'EditFileToolPart'],
    ['read_file', 'ReadFileToolPart'],
    ['write_file', 'WriteFileToolPart'],
    ['run_js', 'RunJsToolPart'],
    ['ssh_execute', 'SshToolPart'],
    ['transcribe_audio', 'TranscribeAudioToolPart'],
    ['ask_user_question', 'UserQuestionPart'],
    ['agent_create', 'AgentManagementToolPart'],
    ['agent_update', 'AgentManagementToolPart'],
    ['load_skill', 'SkillToolPart'],
    ['find_skills', 'SkillToolPart'],
    ['install_skill', 'SkillToolPart'],
    ['subagent', 'GenericToolPart'],
    ['other', 'GenericToolPart'],
  ])('routes %s tools to %s', (toolName, expectedType) => {
    const part = makeToolPart(toolName);
    let renderer: ReactTestRenderer | undefined;
    act(() => {
      renderer = create(<ToolPartRenderer part={part} />);
    });

    expect(renderer?.root.findByType(expectedType).props.part).toBe(part);
  });

  it('routes the local delegation receipt to its task details', () => {
    const part: ToolMessagePart = {
      ...makeToolPart('subagent'),
      toolRef: { source: 'meta', name: 'subagent' },
    };
    let renderer: ReactTestRenderer | undefined;
    act(() => {
      renderer = create(<ToolPartRenderer part={part} />);
    });
    expect(renderer?.root.findByType('SubagentToolPart').props.part).toBe(part);
  });

  it('routes a built-in desktop dispatch to its task card', () => {
    const part: ToolMessagePart = {
      ...makeToolPart('desktop_dispatch_alias'),
      toolRef: { source: 'builtin', capabilityId: 'desktop_dispatch_task' },
    };
    let renderer: ReactTestRenderer | undefined;
    act(() => {
      renderer = create(<ToolPartRenderer part={part} />);
    });

    expect(renderer?.root.findByType('DesktopTaskPipPart').props.part).toBe(part);
  });

  it.each([
    {
      capabilityId: 'desktop_dispatch_task',
      toolName: 'desktop_dispatch_alias',
      state: 'output-available' as const,
      expectedPlacement: 'dispatches' as const,
      expectedType: 'DesktopTaskPipPart',
    },
    {
      capabilityId: 'generate_image',
      toolName: 'generate_image_alias',
      state: 'input-available' as const,
      expectedPlacement: 'body' as const,
      expectedType: 'PendingImagePart',
    },
    {
      capabilityId: 'agent_update',
      toolName: 'agent_update_alias',
      state: 'output-available' as const,
      expectedPlacement: 'body' as const,
      expectedType: 'AgentManagementToolPart',
    },
    {
      capabilityId: 'run_office_script',
      toolName: 'run_office_script_alias',
      state: 'output-available' as const,
      expectedPlacement: 'process' as const,
      expectedType: 'RunJsToolPart',
    },
  ] as const)(
    'routes projected and partitioned aliased built-in $capabilityId to $expectedPlacement/$expectedType',
    ({ capabilityId, toolName, state, expectedPlacement, expectedType }) => {
      const displayParts =
        toAgentMessageDisplayParts([
          {
            id: 'tool-1',
            type: 'dynamic-tool',
            toolCallId: 'call-1',
            toolName,
            toolRef: { source: 'builtin', capabilityId },
            title: toolName,
            input: capabilityId === 'generate_image' ? { aspectRatio: '16:9', prompt: 'Cat' } : {},
            state,
            ...(state === 'output-available' ? { output: { value: {}, artifacts: [] } } : {}),
          },
        ]).parts ?? [];
      const partition = partitionMessageParts(displayParts);
      const projected = partition[expectedPlacement][0]?.part as ToolMessagePart;
      expect(projected).toBeDefined();
      expect(projected.toolRef).toEqual({ source: 'builtin', capabilityId });
      let renderer: ReactTestRenderer | undefined;
      act(() => {
        renderer = create(<ToolPartRenderer part={projected} />);
      });
      if (expectedType === 'PendingImagePart') {
        expect(renderer?.root.findByType('PendingImagePart').props.aspectRatio).toBeCloseTo(16 / 9);
      } else {
        expect(renderer?.root.findByType(expectedType).props.part).toBe(projected);
      }
    },
  );

  it('holds a running image generation at the requested shape', () => {
    const part = {
      ...makeToolPart('generate_image'),
      input: { aspectRatio: '16:9', prompt: 'A cherry orchard' },
      state: 'input-available',
    } as ToolMessagePart;
    let renderer: ReactTestRenderer | undefined;
    act(() => {
      renderer = create(<ToolPartRenderer part={part} />);
    });

    expect(renderer?.root.findByType('PendingImagePart').props.aspectRatio).toBeCloseTo(16 / 9);
    // Once it settles, the call is an ordinary tool row again.
    act(() => {
      renderer?.update(<ToolPartRenderer part={makeToolPart('generate_image')} />);
    });
    expect(renderer?.root.findAllByType('PendingImagePart')).toHaveLength(0);
    expect(renderer?.root.findAllByType('GenericToolPart')).toHaveLength(1);
  });

  it('suppresses provider-owned web search parts before general web-search routing', () => {
    const part = {
      ...makeToolPart('web_search'),
      toolMetadata: { cherry: { tool: { type: 'provider' } } },
    } as ToolMessagePart;
    let renderer: ReactTestRenderer | undefined;
    act(() => {
      renderer = create(<ToolPartRenderer part={part} />);
    });

    expect(renderer?.toJSON()).toBeNull();
  });
});

function mockCreateToolPart(name: string) {
  const { createElement } = jest.requireActual('react');
  return { [name]: (props: object) => createElement(name, props) };
}

function mockGetToolName(part: ToolMessagePart) {
  return part.type === 'dynamic-tool' ? part.toolName : part.type.slice('tool-'.length);
}

function makeToolPart(toolName: string): ToolMessagePart {
  return {
    input: {},
    output: {},
    state: 'output-available',
    toolCallId: 'call-1',
    toolName,
    type: 'dynamic-tool',
  } as Extract<CherryMessagePart, { type: 'dynamic-tool' }>;
}
