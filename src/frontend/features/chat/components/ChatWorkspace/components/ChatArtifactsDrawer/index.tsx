import type { MessageListItem } from '@/frontend/components/Message';

import {
  type SessionDesktopTasksSnapshot,
  useSessionDesktopTasks,
  useSharedSessionDesktopTasks,
} from '../../../../hooks/useSessionDesktopTasks';
import { ArtifactsHandle } from './components/ArtifactsHandle';
import type { DrawerPositionProps } from './types';

export function ChatArtifactsDrawer({
  sessionId,
  messages,
  ...position
}: DrawerPositionProps & {
  sessionId: string;
  messages: readonly MessageListItem[];
}) {
  const shared = useSharedSessionDesktopTasks(sessionId);
  if (shared) {
    return <ArtifactsDrawerContent {...position} tasks={shared} />;
  }
  return <StandaloneChatArtifactsDrawer {...position} messages={messages} sessionId={sessionId} />;
}

function StandaloneChatArtifactsDrawer({
  sessionId,
  messages,
  ...position
}: DrawerPositionProps & {
  sessionId: string;
  messages: readonly MessageListItem[];
}) {
  const tasks = useSessionDesktopTasks(sessionId, messages);
  return <ArtifactsDrawerContent {...position} tasks={tasks} />;
}

function ArtifactsDrawerContent({
  tasks,
  ...position
}: DrawerPositionProps & { tasks: SessionDesktopTasksSnapshot }) {
  const { fileEntryIds, sessions } = tasks;
  if (!sessions.length && !fileEntryIds.length) return null;
  return <ArtifactsHandle {...position} fileEntryIds={fileEntryIds} sessions={sessions} />;
}
