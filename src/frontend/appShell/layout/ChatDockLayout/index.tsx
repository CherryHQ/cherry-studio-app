import { useHeaderHeight } from 'expo-router/react-navigation';
import { createContext, type PropsWithChildren, use, useEffect, useState } from 'react';

const ChatHeaderHeightContext = createContext(0);
const SetChatHeaderHeightContext = createContext<((height: number) => void) | null>(null);

/**
 * Shares the chat's header height with the drawer, so the sidebar's floating title row
 * can line up with the chat's controls.
 */
export function ChatDockLayoutProvider({ children }: PropsWithChildren) {
  const [headerHeight, setHeaderHeight] = useState(0);

  return (
    <SetChatHeaderHeightContext value={setHeaderHeight}>
      <ChatHeaderHeightContext value={headerHeight}>{children}</ChatHeaderHeightContext>
    </SetChatHeaderHeightContext>
  );
}

/** The chat's native header height, or 0 before a chat has laid it out. */
export function useChatHeaderHeight() {
  return use(ChatHeaderHeightContext);
}

/** Publishes the chat stack's header height; call from the chat header. */
export function useReportChatHeaderHeight() {
  const setHeaderHeight = use(SetChatHeaderHeightContext);
  const headerHeight = useHeaderHeight();
  useEffect(() => {
    setHeaderHeight?.(headerHeight);
  }, [headerHeight, setHeaderHeight]);
}
