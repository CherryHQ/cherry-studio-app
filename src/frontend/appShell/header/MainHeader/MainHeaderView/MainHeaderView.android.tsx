import ArrowLeftIcon from '@cherrystudio/app-icons/icons/arrow-left';
import { Toolbar } from '@cherrystudio/ui/components';
import { routeOptions } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';

import { HeaderActionGroup } from '../../components/HeaderActionGroup/HeaderActionGroup';
import { MainHeaderAgentLabel, MainHeaderAgentSwitch } from '../MainHeaderAgentLabel';
import { useMainHeaderActions } from '../useMainHeaderActions';
import type { MainHeaderViewProps } from './MainHeaderView.types';

/** Route options for a screen that hosts this header: the overlay replaces the native toolbar. */
export const mainHeaderScreenOptions = routeOptions.hidden;

export function MainHeaderView({
  agent,
  agentActivity,
  onAgentPress,
  onAgentSwitch,
  onNewChat,
  hidden,
  actions,
  selection,
}: MainHeaderViewProps) {
  const { t } = useTranslation();
  const { leadingAction, rightActions } = useMainHeaderActions(onNewChat, actions);

  if (hidden) return null;

  return (
    <Toolbar.Overlay
      leading={
        <HeaderActionGroup
          actions={
            selection
              ? [
                  {
                    key: 'exit-selection',
                    type: 'icon',
                    accessibilityLabel: t('common.cancel'),
                    icon: ArrowLeftIcon,
                    onPress: selection.onExit,
                  },
                ]
              : leadingAction
                ? [leadingAction]
                : []
          }
          placement="left"
        />
      }
      trailing={<HeaderActionGroup actions={rightActions} placement="right" />}
      selectionLabel={
        selection ? t('common.selection.count', { count: selection.selectedCount }) : undefined
      }
      center={
        agent ? (
          <MainHeaderAgentLabel
            agent={agent}
            agentActivity={agentActivity}
            onPress={onAgentPress}
          />
        ) : null
      }
      accessory={onAgentSwitch ? <MainHeaderAgentSwitch onPress={onAgentSwitch} /> : null}
    />
  );
}
