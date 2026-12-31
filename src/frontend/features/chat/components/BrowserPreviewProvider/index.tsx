import { BottomSheet, useToast, WebSurface } from '@cherrystudio/ui/components';
import { useIsFocused } from 'expo-router';
import {
  createContext,
  use,
  useCallback,
  useMemo,
  useState,
  useSyncExternalStore,
  type PropsWithChildren,
  type ReactNode,
} from 'react';
import { Keyboard } from 'react-native';

import type { MessageListItem } from '@/frontend/components/Message';
import { useBackendModule } from '@/frontend/data';
import { useI18n, type TextKey } from '@/frontend/i18n';
import type { BrowserActivity, BrowserStep, BrowserViewport } from '@/shared/contracts/browser';

import { BrowserSurface } from '../../../../../../modules/agent-browser/view';
import { useIsChatShareSelecting } from '../../share/chatShareSelection';

const steps = {
  login: 'browser.login',
  answering: 'browser.answering',
  open: 'browser.open',
  read: 'browser.read',
  find: 'browser.action.find',
  wait: 'browser.action.wait',
  click: 'browser.click',
  fill: 'browser.fill',
  search: 'chat.webSearch.searching',
  scroll: 'browser.scroll',
  back: 'browser.back',
  switch: 'browser.switch',
  capture: 'browser.capture',
  handover: 'browser.use',
} as const satisfies Record<BrowserStep, TextKey>;

type PageOwner = { sessionId: string; turnId: string };
const BrowserPreviewContext = createContext<(PageOwner & { content: ReactNode }) | null>(null);

/** Persisted receipts, alternate sessions and settled answers cannot host a live page. */
export function useBrowserPreview(message: MessageListItem) {
  if (
    message.role !== 'assistant' ||
    message.status !== 'pending' ||
    !message.agentSessionId ||
    !message.turnId
  )
    return null;
  const preview = use(BrowserPreviewContext);
  return preview?.sessionId === message.agentSessionId && preview.turnId === message.turnId
    ? preview.content
    : null;
}

/** Keep the expanded page outside recycled list rows. There is only one native host at a time. */
export function BrowserPreviewProvider({
  sessionId,
  children,
}: PropsWithChildren<{ sessionId?: string }>) {
  const browser = useBackendModule('browser');
  const focused = useIsFocused();
  const selecting = useIsChatShareSelecting();
  const subscribe = useCallback((notify: () => void) => browser.subscribe(notify), [browser]);
  const activity = useSyncExternalStore(subscribe, () =>
    focused && !selecting && sessionId ? browser.activity(sessionId) : null,
  );
  const [opened, setOpened] = useState<PageOwner>();
  if (opened && (opened.sessionId !== sessionId || opened.turnId !== activity?.turnId)) {
    setOpened(undefined);
  }

  const { t } = useI18n();
  const { toast } = useToast();
  const preview = useMemo(() => {
    if (!activity?.tabId || !sessionId) return null;
    const { control, step, tabId, site, turnId } = activity;
    const open = opened?.turnId === turnId && opened.sessionId === sessionId;
    const location = site.slice('https://'.length);
    const status =
      control === 'agent' || (control === 'waiting' && step === 'login')
        ? t(steps[step])
        : t(`browser.${control}`);
    const command = (action: 'take' | 'resume', viewport?: BrowserViewport) => {
      void browser.control(sessionId, turnId, action, viewport).catch(() =>
        toast.show({
          label:
            action === 'resume' && control === 'user'
              ? t('browser.returnToSite', { site: location })
              : t('browser.failed'),
          variant: 'danger',
        }),
      );
    };
    const inline = {
      sessionId,
      turnId,
      content: (
        <WebSurface.Activity
          key={turnId}
          control={control}
          site={location}
          status={status}
          accessibilityHint={t(control === 'waiting' ? 'browser.take' : 'browser.open')}
          testID="browser-activity"
          onPress={() => {
            Keyboard.dismiss();
            setOpened({ sessionId, turnId });
            if (control === 'waiting') command('take');
          }}
        >
          {!open && control === 'agent' ? <BrowserSurface key={tabId} tabId={tabId} /> : null}
        </WebSurface.Activity>
      ),
    };
    return {
      inline,
      panel: (
        <BrowserPanel
          key={turnId}
          open={open}
          onClose={() => setOpened(undefined)}
          activity={activity}
          location={location}
          status={control === 'agent' ? t('browser.active') : status}
          command={command}
        />
      ),
    };
  }, [activity, browser, opened, sessionId, t, toast]);
  return (
    <BrowserPreviewContext value={preview?.inline ?? null}>
      {children}
      {preview?.panel}
    </BrowserPreviewContext>
  );
}

function BrowserPanel({
  open,
  onClose,
  activity,
  location,
  status,
  command,
}: {
  open: boolean;
  onClose: () => void;
  activity: BrowserActivity;
  location: string;
  status: string;
  command: (action: 'take' | 'resume', viewport?: BrowserViewport) => void;
}) {
  const { t, format } = useI18n();
  const [host, setHost] = useState<{ tabId: string; value: string }>();
  const { tabId, tabIds, control } = activity;
  const activeHost = host?.tabId === tabId ? host.value : undefined;
  const position =
    tabIds.length > 1
      ? `${format.number(tabIds.indexOf(tabId) + 1)}/${format.number(tabIds.length)}`
      : undefined;
  const handback = control === 'user' || control === 'paused';
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      size="full"
      avoidKeyboard
      title={[control === 'user' && activeHost ? activeHost : location, position]
        .filter(Boolean)
        .join('  ·  ')}
      closeAction={{ accessibilityLabel: t('common.close') }}
      testID="browser-panel"
    >
      {open ? (
        <WebSurface.Stage
          control={control}
          title={activity.purpose ?? location}
          status={status}
          moveToTopLabel={t('browser.moveToTop')}
          moveToBottomLabel={t('browser.moveToBottom')}
          notice={control === 'user' ? t('browser.private') : undefined}
          action={
            handback
              ? {
                  label: t('browser.resume'),
                  testID: 'browser-resume',
                  onPress: (viewport) => command('resume', viewport),
                }
              : { label: t('browser.take'), testID: 'browser-take', onPress: () => command('take') }
          }
        >
          <BrowserSurface
            key={tabId}
            tabId={tabId}
            onHostChange={({ nativeEvent }) => setHost({ tabId, value: nativeEvent.host })}
          />
        </WebSurface.Stage>
      ) : null}
    </BottomSheet>
  );
}
