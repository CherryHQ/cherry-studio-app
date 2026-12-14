import { Typography } from '@cherrystudio/ui/components';
import { Inline, ContentStack } from '@cherrystudio/ui/layout';
import { View } from 'react-native';

import { usePaneChrome } from '@/frontend/appShell/layout';

import { mainHeaderRowHeight } from '../../headerScreenOptions';
import { InlineHeaderActionGroup } from '../HeaderActionGroup/InlineHeaderActionGroup';
import type { HeaderChromeProps } from './HeaderChrome.types';

const NO_ACTIONS: HeaderChromeProps['leftActions'] = [];

/** Lays the shared header contract out as an ordinary row at the top of a pane. */
export function InlineHeaderChrome({
  actionTone,
  leftActions,
  rightActions = NO_ACTIONS,
  title = '',
  titleAlign = 'center',
  titleElement,
}: HeaderChromeProps) {
  const paneAction = usePaneChrome()?.headerAction;
  const trailingActions = paneAction ? [paneAction, ...rightActions] : rightActions;

  if (titleAlign === 'left') {
    return (
      <View
        className="flex-row items-center justify-between px-4"
        style={{ height: mainHeaderRowHeight }}
      >
        <Inline gap="compact" size="remaining">
          <InlineHeaderActionGroup actions={leftActions} placement="left" tone={actionTone} />
          <ContentStack accessibilityRole="header" size="remaining">
            {titleElement ?? (
              <Typography.SubsectionTitle numberOfLines={1}>{title}</Typography.SubsectionTitle>
            )}
          </ContentStack>
        </Inline>
        <Inline justify="end">
          <InlineHeaderActionGroup actions={trailingActions} placement="right" tone={actionTone} />
        </Inline>
      </View>
    );
  }

  return (
    <View className="flex-row items-center px-4" style={{ height: mainHeaderRowHeight }}>
      {/* Equal flexible sides keep the title centered over the pane. */}
      <View className="flex-1 flex-row items-center justify-start">
        <InlineHeaderActionGroup actions={leftActions} placement="left" tone={actionTone} />
      </View>
      <ContentStack accessibilityRole="header" align="center" size="shrink">
        {titleElement ?? (
          <Typography.Body emphasis="strong" numberOfLines={1}>
            {title}
          </Typography.Body>
        )}
      </ContentStack>
      <Inline justify="end" size="fill">
        <InlineHeaderActionGroup actions={trailingActions} placement="right" tone={actionTone} />
      </Inline>
    </View>
  );
}
