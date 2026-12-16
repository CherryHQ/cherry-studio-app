import FolderOpenIcon from '@cherrystudio/app-icons/icons/folder-open';
import SidebarExpandIcon from '@cherrystudio/app-icons/icons/sidebar-expand';
import { ContentState, Glyph } from '@cherrystudio/ui/components';
import {
  MasterDetail,
  resolveMasterColumnWidth,
  PageContainer,
  StateRegion,
} from '@cherrystudio/ui/layout';
import { type ReactElement, type ReactNode, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { type HeaderToolbarAction, RouteHeader } from '@/frontend/appShell/header';
import { isAcross, PaneChromeProvider, useFoldRegion } from '@/frontend/appShell/layout';
import {
  useNavigationShellActions,
  useNavigationShellLayout,
  useReportMiddleColumnWidth,
} from '@/frontend/appShell/navigationShell/state';

import {
  LibraryMasterDetailContext,
  type LibraryMasterDetailSelectOptions,
  type LibraryMasterDetailState,
} from './LibraryMasterDetailContext';

type LibraryMasterDetailHostProps = {
  library: ReactNode;
  renderPreview: (fileEntryId: string) => ReactNode;
};

/**
 * Scheme A wide Files Master-Detail layout:
 * - Compact / vertical-rail: renders the standalone file library stack screen.
 * - Wide rail: permanent collapsible left master list (`288pt`) + right live preview pane,
 *   removing the redundant root back button and legacy chat-split controls.
 */
export function LibraryMasterDetailHost({
  library,
  renderPreview,
}: LibraryMasterDetailHostProps): ReactElement {
  const { t } = useTranslation();
  const fold = useFoldRegion();
  const { isFileListCollapsed, shellMode } = useNavigationShellLayout();
  const { toggleFileListCollapsed } = useNavigationShellActions();
  const [selection, setSelection] = useState<{
    allowOutsideList: boolean;
    fileId: string | null;
  }>({ allowOutsideList: false, fileId: null });
  const selectFile = useCallback(
    (fileEntryId: string | null, options?: LibraryMasterDetailSelectOptions) => {
      setSelection({
        allowOutsideList: Boolean(fileEntryId && options?.allowOutsideList),
        fileId: fileEntryId,
      });
    },
    [],
  );
  const selectedFileId = selection.fileId;

  const isMasterDetail = shellMode === 'wide-rail';
  const masterWidth = isMasterDetail && !isFileListCollapsed ? resolveMasterColumnWidth(fold) : 0;
  useReportMiddleColumnWidth('files', masterWidth);

  const contextValue = useMemo<LibraryMasterDetailState>(
    () => ({
      isListCollapsed: isFileListCollapsed,
      isMasterDetail,
      isOutsideListSelection: selection.allowOutsideList,
      selectFile,
      selectedFileId,
      toggleListCollapsed: toggleFileListCollapsed,
    }),
    [
      isFileListCollapsed,
      isMasterDetail,
      selectFile,
      selectedFileId,
      selection.allowOutsideList,
      toggleFileListCollapsed,
    ],
  );

  const toggleAction = useMemo<HeaderToolbarAction>(
    () => ({
      accessibilityLabel: t('navigation.toggleFileList'),
      icon: SidebarExpandIcon,
      key: 'files-master-toggle',
      onPress: toggleFileListCollapsed,
      testID: 'files-master-toggle',
      type: 'icon',
    }),
    [t, toggleFileListCollapsed],
  );

  const leadingToggleAction = fold && !isAcross(fold) ? undefined : toggleAction;

  if (!isMasterDetail) {
    return <LibraryMasterDetailContext value={contextValue}>{library}</LibraryMasterDetailContext>;
  }

  return (
    <LibraryMasterDetailContext value={contextValue}>
      <MasterDetail
        testID="files-master-detail"
        masterWidth={masterWidth}
        masterTestID="files-master-column"
        detailTestID="files-detail-column"
        master={
          <PaneChromeProvider leadingAction={undefined} titleAlign="left">
            {library}
          </PaneChromeProvider>
        }
      >
        <PaneChromeProvider leadingAction={leadingToggleAction}>
          {selectedFileId ? renderPreview(selectedFileId) : <FilesMasterEmptyState />}
        </PaneChromeProvider>
      </MasterDetail>
    </LibraryMasterDetailContext>
  );
}

function FilesMasterEmptyState() {
  const { t } = useTranslation();

  return (
    <PageContainer flex gutter="none" surface="background">
      <RouteHeader title="" />
      <StateRegion placement="center" spacing="panel">
        <ContentState.Empty
          icon={
            <ContentState.Icon>
              <Glyph icon={FolderOpenIcon} size="empty" tone="muted" />
            </ContentState.Icon>
          }
          title={t('navigation.filesEmptySelection')}
        />
      </StateRegion>
    </PageContainer>
  );
}
