import { type PropsWithChildren, type ReactNode, useEffect, useState } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { ContentStack } from '../../../layout/content-stack';
import { fadeFastEnter } from '../../../motion/presets';
import { BackgroundPressExclusion } from '../../background-press';
import { MessageUsage } from '../usage';

type FooterProps = PropsWithChildren<{
  id: string;
  phase: 'pending' | 'hidden' | 'settled';
  actions?: ReactNode;
  usage?: ReactNode;
  notice?: ReactNode;
  disclaimer?: string;
  disclaimerTestID?: string;
}>;
function Footer({
  id,
  phase,
  actions,
  usage,
  children,
  notice,
  disclaimer,
  disclaimerTestID,
}: FooterProps) {
  const showDisclaimer = Boolean(disclaimer) && phase === 'settled';
  const hasControls = actions !== undefined || usage !== undefined;
  const [footer, setFooter] = useState({
    id,
    phase,
    showDisclaimer,
    entering: false,
    controlsReady: phase === 'settled',
  });
  // The guarded update is applied before the new footer mounts. Reset it whenever a
  // visibility change can cause another mount, including share selection or a recycled row.
  if (footer.id !== id || footer.phase !== phase || footer.showDisclaimer !== showDisclaimer) {
    const isLiveSettlement = footer.id === id && footer.phase === 'pending' && phase === 'settled';
    setFooter({
      id,
      phase,
      showDisclaimer,
      entering: isLiveSettlement,
      // When a streaming reply just settled, split the toolbar/usage native view creation
      // onto the next frame so it does not collide with final Markdown layout and auto-scroll.
      // A plain min-h-7 spacer reserves row height immediately while binding the FadeIn
      // entrance to the frame when controls actually mount.
      controlsReady: phase === 'settled' && !isLiveSettlement,
    });
  }
  useEffect(() => {
    if (!hasControls || phase !== 'settled' || footer.controlsReady) return;
    const frame = requestAnimationFrame(() => {
      setFooter((current) =>
        current.id === id && current.phase === 'settled' && !current.controlsReady
          ? { ...current, controlsReady: true }
          : current,
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [footer.controlsReady, hasControls, id, phase]);
  const entering = footer.entering ? fadeFastEnter : undefined;
  const showControls = phase === 'settled' && footer.controlsReady;

  return (
    <>
      {hasControls && phase === 'settled' ? (
        showControls ? (
          <BackgroundPressExclusion>
            <Animated.View
              className="min-h-7 w-full flex-row items-center gap-2"
              collapsable={false}
              entering={entering}
            >
              {actions}
              <ContentStack align="end" size="remaining">
                {usage}
              </ContentStack>
            </Animated.View>
          </BackgroundPressExclusion>
        ) : (
          <View className="min-h-7 w-full" />
        )
      ) : null}
      {children}
      {phase === 'settled' ? notice : null}
      {showDisclaimer ? (
        <Animated.Text
          className={
            hasControls
              ? 'text-xs text-foreground-tertiary'
              : 'pt-2 text-xs text-foreground-tertiary'
          }
          entering={entering}
          testID={disclaimerTestID}
        >
          {disclaimer}
        </Animated.Text>
      ) : null}
    </>
  );
}

Footer.displayName = 'MessageFooter';

export const MessageFooter = Object.assign(Footer, { Usage: MessageUsage });
