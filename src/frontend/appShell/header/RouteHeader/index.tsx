import ArrowLeftIcon from '@cherrystudio/app-icons/icons/arrow-left';
import { useMemo } from 'react';

import { usePaneChrome } from '@/frontend/appShell/layout';
import { useI18n } from '@/frontend/i18n';

import type { HeaderToolbarAction } from '../components/HeaderAction';
import { HeaderChrome } from '../components/HeaderChrome';
import type { RouteHeaderProps } from './RouteHeader.types';
import { useRouteHeaderLeadingAction } from './useRouteHeaderLeadingAction';

/** Shared page header whose leading behavior is owned by the active route stack. */
export function RouteHeader({
  leftActions,
  onBack,
  rightActions,
  selection,
  title = '',
  titleElement,
}: RouteHeaderProps) {
  const { t } = useI18n();
  const paneChrome = usePaneChrome();
  const leadingAction = useRouteHeaderLeadingAction(onBack);
  const defaultLeftActions = useMemo<HeaderToolbarAction[]>(
    () => (leadingAction ? [leadingAction] : []),
    [leadingAction],
  );
  const selectionActions: HeaderToolbarAction[] | undefined = selection
    ? [
        {
          accessibilityLabel: t('common.cancel'),
          icon: ArrowLeftIcon,
          key: 'exit-selection',
          nativeIcon: require('@/assets/header-toolbar/arrow-left.png'),
          onPress: selection.onExit,
          type: 'icon',
        },
      ]
    : undefined;

  return (
    <HeaderChrome
      leftActions={
        selectionActions ??
        (leftActions && leftActions.length > 0 ? leftActions : defaultLeftActions)
      }
      rightActions={selection ? undefined : rightActions}
      title={selection ? t('common.selection.count', { count: selection.selectedCount }) : title}
      titleAlign={paneChrome?.titleAlign ?? 'center'}
      titleElement={selection ? undefined : titleElement}
    />
  );
}

export { RouteHeaderProvider } from './RouteHeaderProvider';
export type { RouteHeaderProps, RouteHeaderRootAction } from './RouteHeader.types';
export { useRouteHeaderLeadingAction } from './useRouteHeaderLeadingAction';
