import { BottomSheet, Button, Typography, useToast, WebSurface } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useState, useSyncExternalStore } from 'react';
import { Keyboard } from 'react-native';

import { useBackendModule } from '@/frontend/data';
import { useI18n, type TextKey } from '@/frontend/i18n';
import type { BrowserActivity, BrowserModule, BrowserStep } from '@/shared/contracts/browser';

import { BrowserSurface } from '../../../../../modules/agent-browser';

const steps = {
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
  function command(action: Parameters<BrowserModule['control']>[2]) {
    void browser
      .control(sessionId, turnId, action)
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
        footer={
          <ContentStack gap="compact">
            <Inline justify="between" gap="compact">
              <ContentStack size="remaining">
                <Typography.Body emphasis="medium" numberOfLines={1}>
                  {status}
                </Typography.Body>
                {control === 'user' ? (
                  <Typography.Caption tone="muted">{t('browser.private')}</Typography.Caption>
                ) : (
                  <Typography.Caption tone="muted" numberOfLines={2} ellipsizeMode="tail">
                    {history.length === 1 && control === 'agent'
                      ? t('browser.active')
                      : history
                          .slice(-3)
                          .map((entry) => t(steps[entry]))
                          .join('  ›  ')}
                  </Typography.Caption>
                )}
              </ContentStack>
              {activity.remembered ? (
                <Button size="sm" variant="ghost" onPress={() => setConfirmClear(!confirmClear)}>
                  {t('common.clear')}
                </Button>
              ) : null}
            </Inline>
            {confirmClear ? (
              <Button variant="destructive" onPress={() => command('forget')}>
                {t('browser.forget')}
              </Button>
            ) : (
              <Inline gap="compact" wrap>
                <Button
                  variant="secondary"
                  testID="browser-panel-stop"
                  onPress={() => command('stop')}
                >
                  {t('chat.subagent.stop')}
                </Button>
                {control !== 'user' ? (
                  <Button
                    disabled={!tabId}
                    testID="browser-take"
                    variant={control === 'paused' ? 'secondary' : 'default'}
                    onPress={() => command('take')}
                  >
                    {t('browser.take')}
                  </Button>
                ) : null}
                {control === 'user' || control === 'paused' ? (
                  <Button testID="browser-resume" onPress={() => command('resume')}>
                    {t('browser.resume')}
                  </Button>
                ) : null}
              </Inline>
            )}
          </ContentStack>
        }
      >
        <WebSurface.Stage control={control}>
          {open && tabId ? <BrowserSurface tabId={tabId} /> : null}
        </WebSurface.Stage>
      </BottomSheet>
    </>
  );
}
