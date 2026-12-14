import {
  Composer,
  type ComposerDockProps as CherryComposerDockProps,
} from '@cherrystudio/ui/components';
import { useDockInsets } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';

import { useNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';

import { useComposerPresentationSignals } from '../context/ComposerProvider';

/** Connects CherryUI's dock motion to this composer's input lifecycle. */
export function ComposerDock(props: CherryComposerDockProps) {
  const { t } = useTranslation();
  const { keyboardTracking } = useComposerPresentationSignals();
  const dockClearance = useNavigationDockClearance();
  const { extraBottomOffset } = useDockInsets(dockClearance);

  return (
    <Composer.Dock
      collapseLabel={t('chat.input.action.collapseEditor')}
      extraBottomOffset={extraBottomOffset}
      keyboardTracking={keyboardTracking}
      {...props}
    />
  );
}
