import type { CherryIpState } from '@cherrystudio/cherry-avatar';
import { Composer, NshTranscriptScope } from '@cherrystudio/ui/components';
import {
  ConversationFrame,
  FullScreenLayerProvider,
  toolbarMetrics,
  useHeaderInset,
  useIsFullScreenLayerCoveringChrome,
} from '@cherrystudio/ui/layout';
import { useHeaderHeight } from 'expo-router/react-navigation';
import {
  type ComponentType,
  type PropsWithChildren,
  type RefObject,
  useRef,
  useState,
} from 'react';
import type { ViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useHideFloatingDock } from '@/frontend/appShell/navigationShell/state';
import { usePreference } from '@/frontend/data/hooks';
import {
  ChatMirrorActivityScope,
  useChatMirrorActivity,
} from '@/frontend/hooks/useChatMirrorActivity';

import {
  ChatShareSelectionScope,
  useChatShareHeaderSelection,
} from '../../share/chatShareSelection';

function OverlayHeaderComposerExpansion({ children }: PropsWithChildren) {
  const reportedHeaderHeight = useHeaderHeight();
  // Retain the last positive height while a full-screen layer temporarily hides the header.
  const [headerHeight, setHeaderHeight] = useState(reportedHeaderHeight);
  if (reportedHeaderHeight > 0 && reportedHeaderHeight !== headerHeight) {
    setHeaderHeight(reportedHeaderHeight);
  }
  const { top } = useSafeAreaInsets();
  const baseTopInset = useHeaderInset(headerHeight, 'overlay') || top + toolbarMetrics.rowHeight;
  const topInset = Math.max(baseTopInset, top + toolbarMetrics.hangingRowHeight);
  return <Composer.Expansion topInset={topInset}>{children}</Composer.Expansion>;
}

export function ChatScreenFrame({
  children,
  header: Header,
  headerPlacement,
  surface,
}: ChatScreenFrameProps) {
  const [nshEnabled] = usePreference('ui.chat.nsh_transcript_enabled');
  const frameContent = (
    <NshTranscriptScope enabled={nshEnabled}>
      <FullScreenLayerProvider>
        <ChatScreenContent header={Header} headerPlacement={headerPlacement} surface={surface}>
          {children}
        </ChatScreenContent>
      </FullScreenLayerProvider>
    </NshTranscriptScope>
  );

  return (
    <ChatShareSelectionScope>
      <ChatMirrorActivityScope>
        {headerPlacement === 'inline' ? (
          <Composer.Expansion topInset={toolbarMetrics.rowHeight}>
            {frameContent}
          </Composer.Expansion>
        ) : (
          <OverlayHeaderComposerExpansion>{frameContent}</OverlayHeaderComposerExpansion>
        )}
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
  const isShareSelecting = useChatShareHeaderSelection() !== undefined;
  return (
    <>
      {surface !== 'sheet' ? <ChatScreenDockGuard hidden={isShareSelecting} /> : null}
      <ConversationFrame
        headerPlacement={headerPlacement}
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
