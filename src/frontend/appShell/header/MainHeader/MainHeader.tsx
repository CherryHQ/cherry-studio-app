import { useLocalSearchParams, useRouter } from 'expo-router';
import { type RefObject, useState } from 'react';
import { Keyboard, type ViewInstance } from 'react-native';

import {
  ConversationSourceBoundary,
  useConversationAgents,
} from '@/frontend/appShell/conversation';
import {
  type ChatRouteParamsInput,
  chatReturnToHref,
  chatRouteParams,
  parseChatRoute,
} from '@/frontend/appShell/navigation/chat';
import { useOptionalNavigationShellLayout } from '@/frontend/appShell/navigationShell/state';
import { AgentEditor } from '@/frontend/components/AgentEditor';
import { AgentPickerSheet } from '@/frontend/components/AgentPicker';

import type { HeaderToolbarAction } from '../components/HeaderAction';
import { useMainHeaderAgent } from './MainHeaderAgentLabel';
import { MainHeaderView } from './MainHeaderView/MainHeaderView';

export function MainHeader({
  blurTarget,
  hidden,
  actions,
  selection,
}: {
  blurTarget: RefObject<ViewInstance | null>;
  hidden?: boolean;
  actions?: readonly HeaderToolbarAction[];
  selection?: { selectedCount: number; onExit(): void };
}) {
  const { agent, openNewSession } = useMainHeaderAgent();
  const route = parseChatRoute(useLocalSearchParams<ChatRouteParamsInput>());
  const editorReturnTo = route.status === 'ready' ? chatReturnToHref(route.target) : undefined;
  const layout = useOptionalNavigationShellLayout();
  const showAgentSwitch = layout?.shellMode === 'wide-rail';
  const [picker, setPicker] = useState<'open' | 'closing' | 'closed'>('closed');
  const [editingAgentId, setEditingAgentId] = useState<string>();
  return (
    <>
      <MainHeaderView
        agent={agent}
        blurTarget={blurTarget}
        hidden={hidden}
        actions={actions}
        selection={selection}
        onNewChat={openNewSession}
        onAgentPress={() => {
          Keyboard.dismiss();
          if (showAgentSwitch) {
            setEditingAgentId(agent?.id);
          } else {
            setPicker('open');
          }
        }}
        onAgentSwitch={
          showAgentSwitch
            ? () => {
                Keyboard.dismiss();
                setPicker('open');
              }
            : undefined
        }
      />
      {picker !== 'closed' ? (
        <ConversationSourceBoundary source={{ kind: 'local' }} fallback={() => null}>
          <LocalAgentPicker
            currentAgentId={agent?.id}
            open={picker === 'open'}
            onClose={() => setPicker('closing')}
            onClosed={() => setPicker((current) => (current === 'closing' ? 'closed' : current))}
          />
        </ConversationSourceBoundary>
      ) : null}
      {editingAgentId ? (
        <AgentEditor
          agentId={editingAgentId}
          loginReturnTo={editorReturnTo}
          onClose={() => setEditingAgentId(undefined)}
          presentation="sheet"
        />
      ) : null}
    </>
  );
}

function LocalAgentPicker({
  currentAgentId,
  open,
  onClose,
  onClosed,
}: {
  currentAgentId?: string;
  open: boolean;
  onClose(): void;
  onClosed(): void;
}) {
  const catalog = useConversationAgents(open);
  const router = useRouter();
  const route = parseChatRoute(useLocalSearchParams<ChatRouteParamsInput>());
  const workspaceDraftId =
    route.status === 'ready' && route.target.kind === 'draft'
      ? route.target.workspaceDraftId
      : undefined;
  return (
    <AgentPickerSheet
      testID="main-header-agent-picker"
      currentAgentId={currentAgentId}
      catalog={catalog}
      open={open}
      onClose={onClose}
      onClosed={onClosed}
      onEdit={(agentId) => router.push({ params: { agentId }, pathname: '/agents/[agentId]/edit' })}
      onCreate={() => router.push({ params: { startChat: 'true' }, pathname: '/agents/new' })}
      onSelect={(agentId) =>
        router.setParams(chatRouteParams({ agentId, kind: 'draft', workspaceDraftId }))
      }
    />
  );
}
