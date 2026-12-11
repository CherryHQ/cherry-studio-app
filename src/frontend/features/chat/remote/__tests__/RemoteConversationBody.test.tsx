import type {
  ConversationMessage,
  WorkspaceRef,
  WorkspaceSummary,
} from '@/frontend/appShell/conversation';
import type { OperationId, PendingRemoteSubmission } from '@/frontend/appShell/conversation/remote';

import {
  hasRemoteDraftAgentsError,
  isPendingRemoteSubmissionVisible,
  matchesRemoteWorkspace,
} from '../RemoteConversationBody';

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
  cn: (...values: (string | undefined)[]) => values.filter(Boolean).join(' '),
}));
jest.mock('@cherrystudio/ui/components', () => ({
  composerContentGap: 12,
  ContentState: {},
  getComposerBottomPadding: () => 0,
  getComposerKeyboardStickyOffset: () => 0,
}));
jest.mock('@cherrystudio/ui/shell', () => ({}));
jest.mock('@/frontend/appShell/navigationShell/state', () => ({
  useNavigationDockClearance: () => 0,
}));
jest.mock('@/frontend/components/Composer', () => ({
  getComposerExtraBottomOffset: () => 0,
}));
jest.mock('@/frontend/components/ConversationStatus', () => ({
  ConversationStatus: () => null,
}));
jest.mock('../../components/ChatScreenFrame', () => ({ ChatScreenFrame: () => null }));
jest.mock('../../components/ChatWorkspace', () => ({
  ChatComposerClearance: () => null,
  ChatWorkspace: () => null,
  RemoteAssistantMessageUsage: () => null,
}));
jest.mock('../../components/ConversationInteractionDock', () => ({
  ConversationInteractionHost: () => null,
}));
jest.mock('../../components/FullScreenLayer', () => ({ FullScreenLayerHost: () => null }));
jest.mock('../RemoteComposer', () => ({ RemoteComposer: () => null }));
jest.mock('@/frontend/utils/constants', () => ({ isLiquidGlassAvailable: false }));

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
