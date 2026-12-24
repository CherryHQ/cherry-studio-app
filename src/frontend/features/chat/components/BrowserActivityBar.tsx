import { BottomSheet, Button, useToast, WebSurface } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useState, useSyncExternalStore } from 'react';
import { Keyboard } from 'react-native';

import { useBackendModule } from '@/frontend/data';
import { useI18n, type TextKey } from '@/frontend/i18n';
import type {
  BrowserActivity,
  BrowserModule,
  BrowserStep,
  BrowserViewport,
} from '@/shared/contracts/browser';

import { BrowserSurface } from '../../../../../modules/agent-browser';

const steps = {
  answering: 'browser.answering',
  open: 'browser.open',
  read: 'browser.read',
  click: 'browser.click',
  fill: 'browser.fill',
  scroll: 'browser.scroll',
  back: 'browser.back',
  switch: 'browser.switch',
  capture: 'browser.capture',
  handover: 'browser.use',
} as const satisfies Record<BrowserStep, TextKey>;

export function BrowserActivityBar({ sessionId }: { sessionId: string }) {
  const browser = useBackendModule('browser');
  const activity = useSyncExternalStore(browser.subscribe, () => browser.activity(sessionId));
  if (!activity) return null;
  return (
    <BrowserControls
      key={activity.turnId}
      sessionId={sessionId}
      browser={browser}
      activity={activity}
    />
  );
}

/** Visibility is independent of input ownership. Dismissing a private page never grants model access. */
function BrowserControls({
  sessionId,
  browser,
  activity,
}: {
  sessionId: string;
  browser: BrowserModule;
  activity: BrowserActivity;
}) {
  const { t, format } = useI18n();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const { control, step, site, turnId, tabId, tabIds, history } = activity;
  const status = control === 'agent' ? t(steps[step]) : t(`browser.${control}`);
  const location = site.slice('https://'.length);
  const position =
    tabIds.length > 1
      ? `  ·  ${format.number(tabIds.indexOf(tabId) + 1)}/${format.number(tabIds.length)}`
      : '';
  function command(action: Parameters<BrowserModule['control']>[2], viewport?: BrowserViewport) {
    void browser
      .control(sessionId, turnId, action, viewport)
      .catch(() => toast.show({ label: t('browser.failed'), variant: 'danger' }));
  }
  function show() {
    Keyboard.dismiss();
    setOpen(true);
    if (control === 'waiting') command('take');
  }
  function hide() {
    setOpen(false);
    setConfirmClear(false);
  }
  const actions = [];
  if (confirmClear) {
    actions.push({
      label: t('browser.forget'),
      testID: 'browser-forget',
      destructive: true,
      onPress: () => command('forget'),
    });
  } else {
    if (control !== 'user')
      actions.push({
        label: t('browser.take'),
        disabled: !tabId,
        testID: 'browser-take',
        onPress: () => command('take'),
      });
    if (control === 'user' || control === 'paused')
      actions.push({
        label: t('browser.resume'),
        testID: 'browser-resume',
        onPress: (viewport?: BrowserViewport) => command('resume', viewport),
      });
    actions.push({
      label: t('chat.subagent.stop'),
      testID: 'browser-panel-stop',
      destructive: true,
      onPress: () => command('stop'),
    });
  }

  const recent = history.slice(-3).map((entry) => t(steps[entry]));
  return (
    <>
      <Inline justify="center" gap="tight" pointerEvents="box-none">
        <ContentStack size="compress">
          <WebSurface.Activity
            control={control}
            status={status}
            site={location + position}
            testID="browser-activity"
            onPress={show}
          />
        </ContentStack>
        {control === 'agent' ? (
          <Button
            variant="secondary"
            size="sm"
            testID="browser-pause"
            onPress={() => command('pause')}
          >
            {t('browser.pause')}
          </Button>
        ) : null}
        <Button variant="secondary" size="sm" testID="browser-stop" onPress={() => command('stop')}>
          {t('chat.subagent.stop')}
        </Button>
      </Inline>
      <BottomSheet
        open={open}
        onClose={hide}
        size="full"
        avoidKeyboard
        title={location + position}
        closeAction={{ accessibilityLabel: t('common.close') }}
        testID="browser-panel"
        headerAction={
          activity.remembered ? (
            <Button size="sm" variant="ghost" onPress={() => setConfirmClear(!confirmClear)}>
              {t('common.clear')}
            </Button>
          ) : null
        }
      >
        {open ? (
          <WebSurface.Stage
            control={control}
            toolbar={{
              status,
              detail:
                control === 'agent'
                  ? step === 'answering'
                    ? undefined
                    : t('chat.tool.running')
                  : control === 'user'
                    ? undefined
                    : recent.at(-1),
              hint:
                control === 'agent' && history.length === 1
                  ? t('browser.active')
                  : recent.join('  ›  '),
              notice: control === 'user' ? t('browser.private') : undefined,
              moveUpLabel: t('browser.moveToTop'),
              moveDownLabel: t('browser.moveToBottom'),
              actions,
            }}
          >
            {tabId ? <BrowserSurface tabId={tabId} /> : null}
          </WebSurface.Stage>
        ) : null}
      </BottomSheet>
    </>
  );
}
