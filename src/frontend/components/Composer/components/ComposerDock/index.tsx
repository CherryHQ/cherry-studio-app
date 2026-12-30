import {
  Composer,
  type ComposerDockProps as CherryComposerDockProps,
} from '@cherrystudio/ui/components';
import { useDockInsets } from '@cherrystudio/ui/layout';

import { useNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';
import { useI18n } from '@/frontend/i18n';

import {
  useComposerHasSendableContent,
  useComposerPresentationSignals,
} from '../../context/ComposerProvider';

/** Connects CherryUI's dock motion to this composer's input lifecycle. */
export function ComposerDock(props: CherryComposerDockProps) {
  const { t } = useI18n();
  const { keyboardTracking, editingActive } = useComposerPresentationSignals();
  const hasDraft = useComposerHasSendableContent();
  const dockClearance = useNavigationDockClearance();
  const { extraBottomOffset } = useDockInsets(dockClearance);

  return (
    <Composer.Dock
      collapseLabel={t('chat.input.action.collapseEditor')}
      extraBottomOffset={extraBottomOffset}
      keyboardTracking={keyboardTracking}
      readingPolicy={{ editingActive, hasDraft }}
      {...props}
    />
  );
}
