import type { CherryIpState } from '@cherrystudio/cherry-avatar';
import { Composer, useComposerExpansion } from '@cherrystudio/ui/components';
import {
  ConversationFrame,
  FullScreenLayerProvider,
  useIsFullScreenLayerCoveringChrome,
} from '@cherrystudio/ui/layout';
import { type ComponentType, type PropsWithChildren, type RefObject, useRef } from 'react';
import type { ViewInstance } from 'react-native';

import { useHideFloatingDock } from '@/frontend/appShell/navigationShell/state';
import {
  ChatMirrorActivityScope,
  useChatMirrorActivity,
} from '@/frontend/hooks/useChatMirrorActivity';

import { ChatShareSelectionScope, useChatShareHeaderSelection } from '../share/chatShareSelection';

export function ChatScreenFrame({
  children,
  header: Header,
  headerPlacement,
  surface,
}: ChatScreenFrameProps) {
  return (
    <ChatShareSelectionScope>
      <ChatMirrorActivityScope>
        <Composer.Expansion>
          <FullScreenLayerProvider>
            <ChatScreenContent header={Header} headerPlacement={headerPlacement} surface={surface}>
              {children}
            </ChatScreenContent>
          </FullScreenLayerProvider>
        </Composer.Expansion>
      </ChatMirrorActivityScope>
    </ChatShareSelectionScope>
  );
}

type ChatScreenFrameProps = PropsWithChildren<{
  header: ComponentType<ChatHeaderProps>;
  headerPlacement?: 'overlay' | 'inline';
  surface?: 'default' | 'sheet';
}>;

function ChatScreenContent({
  children,
  header: Header,
  headerPlacement = 'overlay',
  surface = 'default',
}: ChatScreenFrameProps) {
  const blurTarget = useRef<ViewInstance>(null);
  const expansion = useComposerExpansion();
  const isShareSelecting = useChatShareHeaderSelection() !== undefined;
  return (
    <>
      {surface !== 'sheet' ? (
        <ChatScreenDockGuard hidden={Boolean(expansion?.state.isPresented || isShareSelecting)} />
      ) : null}
      <ConversationFrame
        headerPlacement={headerPlacement}
        headerHidden={expansion?.state.isPresented}
        surface={surface}
        renderHeader={(hidden) => (
          <ChatHeader header={Header} blurTarget={blurTarget} hidden={hidden} />
        )}
      >
        {children}
      </ConversationFrame>
    </>
  );
}

/** Keeps floating-dock subscriptions isolated so mid-motion chrome toggles never re-render the header. */
function ChatScreenDockGuard({ hidden }: { hidden: boolean }) {
  const isLayerCoveringChrome = useIsFullScreenLayerCoveringChrome();
  useHideFloatingDock(hidden || isLayerCoveringChrome);
  return null;
}

type ChatHeaderProps = {
  agentActivity?: CherryIpState;
  blurTarget: RefObject<ViewInstance | null>;
  hidden?: boolean;
  selection?: { selectedCount: number; onExit(): void };
};

function ChatHeader({
  header: Header,
  ...props
}: ChatHeaderProps & { header: ComponentType<ChatHeaderProps> }) {
  const selection = useChatShareHeaderSelection();
  const agentActivity = useChatMirrorActivity();
  return <Header {...props} agentActivity={agentActivity} selection={selection} />;
}
