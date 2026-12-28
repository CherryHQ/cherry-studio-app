import { View } from 'react-native';

import { Inline, ContentStack } from '../../../layout/content-stack';
import { toolbarMetrics } from '../../../layout/toolbar-metrics';
import { Typography } from '../../typography';
import { InlineHeaderActionGroup } from '../action';
import type { InlineToolbarProps } from '../toolbar.types';
const NO_ACTIONS: InlineToolbarProps['leftActions'] = [];

/** Lays the shared header contract out as an ordinary row at the top of a pane. */
export function InlineToolbar({
  actionTone,
  leftActions,
  rightActions = NO_ACTIONS,
  title = '',
  titleAlign = 'center',
  titleElement,
}: InlineToolbarProps) {
  if (titleAlign === 'left') {
    return (
      <View
        className="flex-row items-center justify-between px-4"
        style={{ height: toolbarMetrics.rowHeight }}
      >
        <Inline gap="compact" size="remaining">
          <InlineHeaderActionGroup actions={leftActions} tone={actionTone} />
          <ContentStack accessibilityRole="header" size="remaining">
            {titleElement ?? (
              <Typography.SubsectionTitle numberOfLines={1}>{title}</Typography.SubsectionTitle>
            )}
          </ContentStack>
        </Inline>
        <Inline justify="end">
          <InlineHeaderActionGroup actions={rightActions} tone={actionTone} />
        </Inline>
      </View>
    );
  }

  return (
    <View className="flex-row items-center px-4" style={{ height: toolbarMetrics.rowHeight }}>
      {/* Equal flexible sides keep the title centered over the pane. */}
      <View className="flex-1 flex-row items-center justify-start">
        <InlineHeaderActionGroup actions={leftActions} tone={actionTone} />
      </View>
      <ContentStack accessibilityRole="header" align="center" size="shrink">
        {titleElement ?? (
          <Typography.Body emphasis="strong" numberOfLines={1}>
            {title}
          </Typography.Body>
        )}
      </ContentStack>
      <Inline justify="end" size="fill">
        <InlineHeaderActionGroup actions={rightActions} tone={actionTone} />
      </Inline>
    </View>
  );
}
