import { Composer } from '@cherrystudio/ui/components';
import type { ComponentProps, PropsWithChildren } from 'react';
import { AppState } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type {
  ConversationMessage,
  WorkspaceRef,
  WorkspaceSummary,
} from '@/frontend/appShell/conversation';
import {
  clearActiveRemoteDraft,
  type OperationId,
  type PendingRemoteSubmission,
  readActiveRemoteDraft,
  readRemoteDraft,
  remoteDraftKey,
  writeActiveRemoteDraft,
} from '@/frontend/appShell/conversation/remote';
import { createComposerValue } from '@/frontend/components/Composer/ComposerDraft';
import { ConversationStatus } from '@/frontend/components/ConversationStatus';
import { cacheService } from '@/frontend/data/CacheService';

import { RemoteComposer } from '../RemoteComposer';
import {
  hasRemoteDraftAgentsError,
  isPendingRemoteSubmissionVisible,
  matchesRemoteWorkspace,
  RemoteConversationBody,
} from '../RemoteConversationBody';

const mockText = createComposerValue('');
function mockSlot({ children }: PropsWithChildren) {
  return children;
}

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn() },
  useIsFocused: () => true,
  useIsPreview: () => false,
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('react-native-reanimated', () => ({
  useSharedValue: (initial: unknown) => ({ get: () => initial, set: jest.fn() }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('@cherrystudio/ui/utils', () => ({
  useProductColorScheme: jest.requireActual('@cherrystudio/ui/utils').useProductColorScheme,

  useCommittedCallback: jest.requireActual('@cherrystudio/ui/utils').useCommittedCallback,
  useThemeColor: jest.requireActual('@cherrystudio/ui/utils').useThemeColor,

  cn: (...values: (string | undefined)[]) => values.filter(Boolean).join(' '),
}));
jest.mock('@cherrystudio/ui/components', () => ({
  DocumentReader: jest.requireActual('@cherrystudio/ui/components').DocumentReader,

  TranscriptMarker: jest.requireActual('@cherrystudio/ui/components').TranscriptMarker,
  TaskCard: jest.requireActual('@cherrystudio/ui/components').TaskCard,

  Citation: jest.requireActual('@cherrystudio/ui/components').Citation,
  InlineMention: jest.requireActual('@cherrystudio/ui/components').InlineMention,

  WebSurface: jest.requireActual('@cherrystudio/ui/components').WebSurface,

  Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

  TextChange: jest.requireActual('@cherrystudio/ui/components').TextChange,

  GenerationFrame: jest.requireActual('@cherrystudio/ui/components').GenerationFrame,
  AttachmentImage: () => null,
  FilePlaceholder: Object.assign(() => null, { Attachment: () => null, List: () => null }),

  Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
  Composer: {
    SheetBackdrop: () => null,
    Clearance: () => null,
    ExpansionMeasure: ({ children }: PropsWithChildren) => children,
  },
  getComposerExtraBottomOffset: () => 0,
  composerContentGap: 12,
  ContentState: { Error: () => null },
  getComposerKeyboardStickyOffset: () => 0,
}));
jest.mock('@cherrystudio/ui/shell', () => ({}));
jest.mock('@/frontend/appShell/conversation', () => ({
  useConversationSourceState: () => ({ availability: { state: 'enabled' } }),
  useConversationWorkspaces: () => ({ items: [] }),
}));
jest.mock('@/frontend/appShell/conversation/remote/RemoteAgentDetailSheet', () => ({
  RemoteAgentDetailSheet: () => null,
}));
jest.mock('@/frontend/appShell/conversation/remote/RemoteModelPicker', () => ({
  RemoteModelPicker: () => null,
}));
jest.mock('@/frontend/appShell/conversation/remote', () => ({
  ...jest.requireActual('@/frontend/appShell/conversation/remote'),
  useConversationDraft: () => ({}),
  useRemoteDraftModel: () => ({}),
}));
jest.mock('@/frontend/data', () => ({ useBackendModule: () => ({}) }));
jest.mock('@/frontend/appShell/navigationShell/state', () => ({
  useNavigationDockClearance: () => 0,
}));
jest.mock('@/frontend/components/Composer', () => ({
  ComposerSessionProvider: mockSlot,
  ComposerDropArea: mockSlot,
  ComposerDismissArea: mockSlot,
  useComposerActions: () => ({ getState: () => ({ draft: mockText.get() }) }),
  useComposerDraftSelector: (select: (text: string) => unknown) => {
    const React = jest.requireActual<typeof import('react')>('react');
    return React.useSyncExternalStore(mockText.subscribe, () => select(mockText.get()));
  },
}));
jest.mock('@/frontend/components/ConversationStatus', () => ({
  ConversationStatus: () => null,
}));
jest.mock('../../components/ChatScreenFrame', () => ({ ChatScreenFrame: mockSlot }));
jest.mock('../../share/ChatShareSelectionProvider', () => ({
  ChatShareSelectionProvider: mockSlot,
}));
jest.mock('../../share/ChatShareControls', () => ({
  ChatShareComposerGuard: mockSlot,
  ChatShareSelectionControls: () => null,
}));
jest.mock('../../components/ChatWorkspace', () => ({
  ChatWorkspace: () => null,
  RemoteAssistantMessageUsage: () => null,
}));
jest.mock('../../components/ConversationInteractionDock', () => ({
  ConversationInteractionHost: mockSlot,
}));
jest.mock('@cherrystudio/ui/layout', () => ({
  useWatermarkAppearance: jest.requireActual('@cherrystudio/ui/layout').useWatermarkAppearance,
  useEmbeddedViewport: jest.requireActual('@cherrystudio/ui/layout').useEmbeddedViewport,

  useConversationLayout: jest.requireActual('@cherrystudio/ui/layout').useConversationLayout,

  StateRegion: jest.requireActual('@cherrystudio/ui/layout').StateRegion,
  ContentStack: jest.requireActual('@cherrystudio/ui/layout').ContentStack,
  FullScreenLayerHost: () => null,
}));
jest.mock('../RemoteComposer', () => ({ RemoteComposer: () => null }));

describe('remote composer session', () => {
  const source = {
    scope: 'source',
    catalog: { listAgents: jest.fn(), listSessions: jest.fn() },
    draftScope: 'binding',
    ref: { kind: 'desktop', connectionId: 'desktop' },
  } as const;
  const draftKey = remoteDraftKey(source, 'draft:d');
  const initialAppState = AppState.currentState;
  let renderer: ReactTestRenderer;

  function body(
    agentId: string | undefined,
    {
      hidden,
      sessionId,
      targetAgentId,
    }: { hidden?: boolean; sessionId?: string; targetAgentId?: string } = {},
  ) {
    const props = {
      source,
      target: {
        connectionId: 'desktop',
        sessionId,
        ...(targetAgentId ? { agentId: targetAgentId } : {}),
      },
      draftId: 'd',
      identity: 'draft:d',
      draftKey: sessionId ? remoteDraftKey(source, `session:${sessionId}`) : draftKey,
      agent: agentId ? { id: agentId, ref: agentId } : undefined,
      agents: {},
      opened: hidden ? { error: new Error('offline') } : {},
      snapshot: { actions: {}, executions: [] },
      turns: {},
      messages: [],
    } as unknown as ComponentProps<typeof RemoteConversationBody>;
    return <RemoteConversationBody {...props} />;
  }

  beforeEach(() => {
    jest.useFakeTimers();
    AppState.currentState = 'active';
    mockText.set('');
    act(() => {
      renderer = create(body('a'));
    });
  });
  afterEach(() => {
    act(() => renderer.unmount());
    AppState.currentState = initialAppState;
    cacheService.cleanup();
    jest.useRealTimers();
  });

  it('keeps one draft writer across Agent changes and temporary composer removal', () => {
    act(() => mockText.set('first'));
    act(() => renderer.update(body('b')));
    expect(readRemoteDraft(draftKey)).toBe('');
    act(() => jest.advanceTimersByTime(500));
    expect(readRemoteDraft(draftKey)).toBe('first');
    expect(readActiveRemoteDraft(source)).toEqual({ draftId: 'd', agentId: 'b' });

    act(() => renderer.update(body('b', { hidden: true })));
    expect(renderer.root.findAllByType(RemoteComposer)).toHaveLength(0);
    act(() => mockText.set('latest'));
    act(() => jest.advanceTimersByTime(500));
    expect(readRemoteDraft(draftKey)).toBe('latest');
    expect(readActiveRemoteDraft(source)).toEqual({ draftId: 'd', agentId: 'b' });

    act(() => mockText.set(''));
    act(() => jest.advanceTimersByTime(500));
    expect(readRemoteDraft(draftKey)).toBe('');
    expect(cacheService.getPersist('remote_agent.active_drafts')).toEqual({});
  });

  it('saves a pending edit without reactivating a draft cleared before background or unmount', () => {
    act(() => mockText.set('unsent'));
    clearActiveRemoteDraft(source, 'd');
    const onChange = jest.mocked(AppState.addEventListener).mock.lastCall![1];
    act(() => {
      AppState.currentState = 'background';
      onChange('background');
    });
    expect(readActiveRemoteDraft(source)).toBeUndefined();
    act(() => renderer.update(<></>));
    expect(readRemoteDraft(draftKey)).toBe('unsent');
    expect(readActiveRemoteDraft(source)).toBeUndefined();
  });

  it('preserves route or saved agentId when backgrounding before the agent catalog loads', () => {
    const onChange = jest.mocked(AppState.addEventListener).mock.lastCall![1];
    act(() => renderer.update(body(undefined, { targetAgentId: 'b' })));
    act(() => {
      mockText.set('typed early');
      AppState.currentState = 'background';
      onChange('background');
    });
    expect(readActiveRemoteDraft(source)).toEqual({ draftId: 'd', agentId: 'b' });

    writeActiveRemoteDraft(source, { draftId: 'd', agentId: 'c' });
    act(() => {
      AppState.currentState = 'active';
      onChange('active');
    });
    act(() => renderer.update(body(undefined)));
    act(() => {
      mockText.set('typed again');
      AppState.currentState = 'background';
      onChange('background');
    });
    expect(readActiveRemoteDraft(source)).toEqual({ draftId: 'd', agentId: 'c' });
  });

  it('indexes the synchronous composer text when backgrounding before the edit renders', () => {
    const onChange = jest.mocked(AppState.addEventListener).mock.lastCall![1];
    act(() => {
      mockText.set('last edit');
      AppState.currentState = 'background';
      onChange('background');
      expect(readRemoteDraft(draftKey)).toBe('last edit');
      expect(readActiveRemoteDraft(source)).toEqual({ draftId: 'd', agentId: 'a' });
    });
  });

  it('persists follow-up input under the created session without making it an active draft', () => {
    const sessionKey = remoteDraftKey(source, 'session:created');
    const composer = renderer.root.findByType(RemoteComposer);
    act(() => renderer.update(body('a', { sessionId: 'created' })));
    expect(renderer.root.findByType(RemoteComposer)).toBe(composer);
    act(() => mockText.set('follow-up'));
    act(() => jest.advanceTimersByTime(500));
    expect(readRemoteDraft(sessionKey)).toBe('follow-up');
    expect(readRemoteDraft(draftKey)).toBe('');
    expect(cacheService.getPersist('remote_agent.active_drafts')).toEqual({});
  });

  it('resets Agent-specific controls when switching Agents, then keeps them through confirmation', () => {
    const initial = renderer.root.findByType(RemoteComposer);
    act(() => renderer.update(body('b')));
    const selected = renderer.root.findByType(RemoteComposer);
    expect(selected).not.toBe(initial);
    act(() => renderer.update(body('b', { sessionId: 'created' })));
    expect(renderer.root.findByType(RemoteComposer)).toBe(selected);
  });

  it('measures connection status separately from the expandable composer', () => {
    const status = renderer.root.findByType(Composer.ExpansionMeasure);
    expect(status.findAllByType(ConversationStatus)).toHaveLength(1);
    expect(status.findAllByType(RemoteComposer)).toHaveLength(0);
  });
});

function makeMessage(
  key: string,
  role: 'user' | 'assistant',
  text: string,
  state: ConversationMessage['state'] = 'success',
): ConversationMessage {
  return {
    key,
    state,
    completeness: 'complete',
    actions: {},
    display: {
      id: key,
      role,
      status: state === 'streaming' ? 'pending' : 'success',
      data: { parts: [{ type: 'text', text }] },
    },
  };
}

function makePending(text: string, userMessageId?: string): PendingRemoteSubmission {
  return {
    id: 'op-1' as OperationId,
    ...(userMessageId ? { userMessageId } : {}),
    input: { parts: [{ type: 'text', text }] },
  };
}

describe('matchesRemoteWorkspace', () => {
  it('matches system workspaces by kind and registered workspaces by id', () => {
    const systemA: WorkspaceSummary = { kind: 'system', ref: 'w1' as WorkspaceRef };
    const systemB: WorkspaceSummary = { kind: 'system', ref: 'w2' as WorkspaceRef };
    const repoA: WorkspaceSummary = {
      kind: 'registered',
      id: 'repo-1',
      name: 'Repo',
      ref: 'w3' as WorkspaceRef,
    };
    const repoB: WorkspaceSummary = {
      kind: 'registered',
      id: 'repo-2',
      name: 'Repo 2',
      ref: 'w4' as WorkspaceRef,
    };

    expect(matchesRemoteWorkspace(systemA, systemB)).toBe(true);
    expect(matchesRemoteWorkspace(repoA, systemA)).toBe(false);
    expect(matchesRemoteWorkspace(repoA, repoA)).toBe(true);
    expect(matchesRemoteWorkspace(repoA, repoB)).toBe(false);
    expect(matchesRemoteWorkspace(repoA, undefined)).toBe(false);
  });
});

describe('hasRemoteDraftAgentsError', () => {
  it('only blocks draft rendering when agents query errors without a cached resolved agent', () => {
    expect(hasRemoteDraftAgentsError(false, true, false)).toBe(true);
    expect(hasRemoteDraftAgentsError(false, true, true)).toBe(false);
    expect(hasRemoteDraftAgentsError(true, true, false)).toBe(false);
    expect(hasRemoteDraftAgentsError(false, false, false)).toBe(false);
  });
});

describe('isPendingRemoteSubmissionVisible', () => {
  it('does not hide a queued pending send behind an unrelated streaming turn', () => {
    const messages = [
      makeMessage('u1', 'user', 'First turn'),
      makeMessage('a1', 'assistant', 'Streaming reply...', 'streaming'),
    ];
    expect(isPendingRemoteSubmissionVisible(makePending('Second queued turn'), messages)).toBe(
      false,
    );
  });

  it('hides pending send once persisted history contains the matching trailing user message', () => {
    const messages = [
      makeMessage('u1', 'user', 'First turn'),
      makeMessage('a1', 'assistant', 'Done'),
      makeMessage('u2', 'user', 'Follow-up'),
    ];
    expect(isPendingRemoteSubmissionVisible(makePending('Follow-up'), messages)).toBe(true);
  });

  it('keeps pending send visible when earlier history had identical text before a completed reply', () => {
    const messages = [
      makeMessage('u1', 'user', 'ping'),
      makeMessage('a1', 'assistant', 'pong', 'success'),
    ];
    expect(isPendingRemoteSubmissionVisible(makePending('ping'), messages)).toBe(false);
  });

  it('hides pending send when its user row and streaming assistant reply are both visible', () => {
    const messages = [
      makeMessage('u2', 'user', 'Follow-up'),
      makeMessage('a2', 'assistant', 'Working...', 'streaming'),
    ];
    expect(isPendingRemoteSubmissionVisible(makePending('Follow-up'), messages)).toBe(true);
  });

  it('matches explicitly populated userMessageId anywhere in messages', () => {
    const messages = [makeMessage('u-exact', 'user', 'Exact')];
    expect(isPendingRemoteSubmissionVisible(makePending('Other', 'u-exact'), messages)).toBe(true);
    expect(isPendingRemoteSubmissionVisible(makePending('Exact', 'u-missing'), messages)).toBe(
      false,
    );
  });
});
