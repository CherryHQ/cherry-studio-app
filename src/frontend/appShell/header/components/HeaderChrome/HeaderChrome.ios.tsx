import { toolbarMetrics } from '@cherrystudio/ui/layout';
import { Stack, useIsPreview } from 'expo-router';
import { useMemo } from 'react';

import { usePaneChrome } from '@/frontend/appShell/layout';

import { headerScreenOptions } from '../../headerScreenOptions';
import { renderHeaderToolbarItem } from '../HeaderAction';
import { HeaderActionGroup } from '../HeaderActionGroup/HeaderActionGroup';
import type { HeaderChromeProps } from './HeaderChrome.types';
import { InlineHeaderChrome } from './InlineHeaderChrome';

/** Mounts the shared header contract through iOS native toolbar slots, or inline in a pane. */
export function HeaderChrome(props: HeaderChromeProps) {
  return usePaneChrome() ? <InlineHeaderChrome {...props} /> : <NativeHeaderChrome {...props} />;
}

function NativeHeaderChrome({
  actionTone,
  leftActions,
  rightActions,
  title = '',
  titleAlign,
  titleElement,
}: HeaderChromeProps) {
  const isPreview = useIsPreview();
  const options = useMemo(
    () => ({
      ...headerScreenOptions,
      headerTitleAlign: titleAlign,
      title: titleElement ? '' : title,
    }),
    [title, titleAlign, titleElement],
  );

  if (isPreview) {
    return null;
  }

  return (
    <>
      <Stack.Screen options={options} />
      {titleElement && titleAlign === 'left' ? (
        // iOS centers Stack.Title; leading titles share the toolbar with the back action.
        <Stack.Toolbar placement="left">
          {leftActions.map((action) => renderHeaderToolbarItem(action, actionTone))}
          <Stack.Toolbar.Spacer
            hidden={leftActions.length === 0}
            width={toolbarMetrics.identityGap}
          />
          <Stack.Toolbar.View>{titleElement}</Stack.Toolbar.View>
        </Stack.Toolbar>
      ) : (
        <>
          {titleElement ? <Stack.Title asChild>{titleElement}</Stack.Title> : null}
          <HeaderActionGroup actions={leftActions} placement="left" tone={actionTone} />
        </>
      )}
      {rightActions && rightActions.length > 0 ? (
        <HeaderActionGroup actions={rightActions} placement="right" tone={actionTone} />
      ) : null}
    </>
  );
}
