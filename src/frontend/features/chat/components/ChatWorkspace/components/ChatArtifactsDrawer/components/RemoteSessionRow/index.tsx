import { DockedPanel } from '@cherrystudio/ui/components';

import type { RemoteSessionSheetTarget } from '@/frontend/appShell/navigation/chat';
import {
  DESKTOP_TASK_PIP_STATUS_KEYS,
  type DesktopTaskPipViewModel,
} from '@/frontend/components/Message';
import { useI18n } from '@/frontend/i18n';

import {
  desktopTaskSheetTarget,
  isRemoteDispatchActive,
} from '../../../../../../utils/sessionDesktopDispatches';

export function RemoteSessionRow({
  view,
  onOpen,
}: {
  view: DesktopTaskPipViewModel;
  onOpen?: (target: RemoteSessionSheetTarget) => void;
}) {
  const { t } = useI18n();
  const { state } = view;
  const target = desktopTaskSheetTarget(view);
  const title = view.title ?? t('desktopDispatch.tool.dispatchTask');
  const status = t(DESKTOP_TASK_PIP_STATUS_KEYS[state]);
  return (
    <DockedPanel.Task
      title={title}
      status={status}
      state={
        state === 'running' || state === 'completed'
          ? state
          : isRemoteDispatchActive(state)
            ? 'active'
            : 'inactive'
      }
      onPress={target && onOpen ? () => onOpen(target) : undefined}
    />
  );
}
