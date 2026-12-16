import type { CherryIpState } from '@cherrystudio/cherry-avatar';
import { useLocalSearchParams } from 'expo-router';
import { type RefObject, useState } from 'react';
import { Keyboard, type ViewInstance } from 'react-native';

import {
  type ChatRouteParamsInput,
  chatReturnToHref,
  parseChatRoute,
} from '@/frontend/appShell/navigation/chat';
import { useOptionalNavigationShellLayout } from '@/frontend/appShell/navigationShell/state';
import { AgentEditor } from '@/frontend/components/AgentEditor';

import type { HeaderToolbarAction } from '../components/HeaderAction';
import { useMainHeaderAgent } from './MainHeaderAgentLabel';
import { MainHeaderView } from './MainHeaderView/MainHeaderView';
import { UnifiedAgentPicker } from './UnifiedAgentPicker';

export function MainHeader({
  agentActivity,
  blurTarget,
  hidden,
  actions,
  selection,
}: {
  agentActivity?: CherryIpState;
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
        agentActivity={agentActivity}
        blurTarget={blurTarget}
        hidden={hidden}
        actions={actions}
        selection={selection}
        onNewChat={openNewSession}
        onAgentPress={() => {
          Keyboard.dismiss();
          setEditingAgentId(agent?.id);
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
        <UnifiedAgentPicker
          currentAgentId={agent?.id}
          currentAgentSource="local"
          open={picker === 'open'}
          onClose={() => setPicker('closing')}
          onClosed={() => setPicker((current) => (current === 'closing' ? 'closed' : current))}
        />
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
