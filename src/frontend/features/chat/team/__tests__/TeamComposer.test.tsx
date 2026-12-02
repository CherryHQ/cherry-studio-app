import { type ComponentProps } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { startTeamSessionAndSend } from '@/frontend/appShell/conversation/team';
import { ComposerSurface } from '@/frontend/components/Composer';
import type { TeamAgentModule, TeamChatView, TeamConversation } from '@/shared/contracts/teamAgent';

import { TeamComposer } from '../TeamComposer';

jest.mock('@cherrystudio/ui/components', () => ({
  Button: () => null,
  useAlert: () => ({ alert: {} }),
  useToast: () => ({ toast: {} }),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/frontend/appShell/conversation/team', () => ({
  startTeamSessionAndSend: jest.fn(),
  useTeamComposerDraft: () => ({ current: true }),
}));
jest.mock('@/frontend/components/Composer', () => ({
  ComposerSurface: () => null,
  useComposerState: () => ({ draft: 'hello' }),
  useComposerActions: () => ({ setDraft: jest.fn() }),
}));
jest.mock('../../components/ChatInput', () => ({ ChatInputSurface: () => null }));

it('blocks sending and session creation while an existing session is loading', async () => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <TeamComposer
        module={{} as TeamAgentModule}
        contextKey="account"
        draftKey="draft"
        hasSessionTarget
        state={{ phase: 'loading', view: null, submitting: false }}
        agent={{ id: 'agent', name: 'Agent', canCreateSession: true }}
        onSessionCreated={jest.fn()}
      />,
    );
  });
  try {
    const { canSend, onSend } = renderer.root.findByType(ComposerSurface).props;
    expect(canSend).toBe(false);
    await expect(onSend({ text: 'hello', attachments: [] })).rejects.toMatchObject({
      code: 'unavailable',
    });
    expect(startTeamSessionAndSend).not.toHaveBeenCalled();
  } finally {
    act(() => renderer.unmount());
  }
});

const composerProps = {
  module: {} as TeamAgentModule,
  contextKey: 'account',
  draftKey: 'draft',
  agent: { id: 'agent', name: 'Agent', canCreateSession: true },
  onSessionCreated: jest.fn(),
};

function verifyNotice(props: ComponentProps<typeof TeamComposer>, label: string, hidden?: string) {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<TeamComposer {...props} />);
  });
  try {
    const labels = renderer.root.findAllByType(Text).map((node) => node.props.children);
    expect(labels).toContain(label);
    if (hidden) expect(labels).not.toContain(hidden);
    expect(renderer.root.findByType(ComposerSurface).props.canSend).toBe(false);
  } finally {
    act(() => renderer.unmount());
  }
}

const readonlyView: TeamChatView = {
  messages: [],
  run: null,
  pending: [],
  canSend: false,
  canStop: false,
  canRespond: false,
};

it.each([
  ['channel', 'teamAgent.channelReadOnly'],
  ['agent-not-ready', 'teamAgent.agentNotReady'],
  ['awaiting-response', 'teamAgent.awaitingApproval'],
] as const)('explains why a current %s session is read-only', (readOnlyReason, label) => {
  verifyNotice(
    {
      ...composerProps,
      conversation: {} as TeamConversation,
      hasSessionTarget: true,
      state: { phase: 'current', view: { ...readonlyView, readOnlyReason }, submitting: false },
    },
    label,
  );
});

it('explains why sending from a non-ready agent draft is disabled', () => {
  verifyNotice(
    {
      ...composerProps,
      hasSessionTarget: false,
      agent: { ...composerProps.agent, canCreateSession: false },
      state: { phase: 'loading', view: null, submitting: false },
    },
    'teamAgent.agentNotReady',
  );
});

it('gives uncertain delivery priority over read-only notices', () => {
  verifyNotice(
    {
      ...composerProps,
      conversation: {} as TeamConversation,
      hasSessionTarget: true,
      state: {
        phase: 'current',
        view: { ...readonlyView, readOnlyReason: 'channel' },
        submitting: false,
        unknown: { requestId: 'request', input: 'hello' },
      },
    },
    'teamAgent.unknownTitle',
    'teamAgent.channelReadOnly',
  );
});
