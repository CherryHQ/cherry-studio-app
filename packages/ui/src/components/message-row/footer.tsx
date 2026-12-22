import { type PropsWithChildren, type ReactNode, useState } from 'react';
import Animated from 'react-native-reanimated';

import { ContentStack } from '../../layout/content-stack';
import { fadeFastEnter } from '../../motion/presets';
import { BackgroundPressExclusion } from '../background-press';
import { MessageUsage } from './usage';

type FooterProps = PropsWithChildren<{
  id: string;
  phase: 'pending' | 'hidden' | 'settled';
  actions: ReactNode;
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
  const [footer, setFooter] = useState({ id, phase, showDisclaimer, entering: false });
  // The guarded update is applied before the new footer mounts. Reset it whenever a
  // visibility change can cause another mount, including share selection or a recycled row.
  if (footer.id !== id || footer.phase !== phase || footer.showDisclaimer !== showDisclaimer) {
    setFooter({
      id,
      phase,
      showDisclaimer,
      entering: footer.id === id && footer.phase === 'pending' && phase === 'settled',
    });
  }
  const entering = footer.entering ? fadeFastEnter : undefined;

  return (
    <>
      {phase === 'settled' ? (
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
      ) : null}
      {children}
      {phase === 'settled' ? notice : null}
      {showDisclaimer ? (
        <Animated.Text
          className="text-xs text-foreground-tertiary"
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
