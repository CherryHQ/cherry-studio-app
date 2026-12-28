import { DockedPanel, useDockedPanel, type PanelDock } from '@cherrystudio/ui/components';
import { useIsFocused } from 'expo-router';
import { useState } from 'react';

import { useFocusedBackPress } from '@/frontend/appShell/navigation';
import type { DesktopTaskPipViewModel } from '@/frontend/components/Message';
import { cacheService } from '@/frontend/data/CacheService';
import { useI18n } from '@/frontend/i18n';

import { isRemoteDispatchActive } from '../../../../../../utils/sessionDesktopDispatches';
import type { DrawerPositionProps } from '../../types';
import { DrawerSections } from '../DrawerSections';

const DOCK_CACHE_KEY = 'chat.artifacts_handle_dock';
function persistDock(dock: PanelDock) {
  cacheService.setPersist(DOCK_CACHE_KEY, dock);
}

export function ArtifactsHandle({
  fileEntryIds,
  sessions,
  ...position
}: DrawerPositionProps & {
  fileEntryIds: readonly string[];
  sessions: readonly DesktopTaskPipViewModel[];
}) {
  const { t } = useI18n();
  const isFocused = useIsFocused();

  const [initialDock] = useState(() => cacheService.getPersist(DOCK_CACHE_KEY));
  const controller = useDockedPanel();
  useFocusedBackPress(controller.close, controller.isOpen);
  return (
    <DockedPanel
      {...position}
      idPrefix="chat-artifacts"
      active={isFocused && sessions.some((view) => isRemoteDispatchActive(view.state))}
      controller={controller}
      initialDock={initialDock}
      onDockChange={persistDock}
      handleHint={t('chat.artifactsDrawer.handleHint')}
      handleLabel={t('chat.artifactsDrawer.open')}
    >
      <DrawerSections fileEntryIds={fileEntryIds} onClose={controller.close} sessions={sessions} />
    </DockedPanel>
  );
}
