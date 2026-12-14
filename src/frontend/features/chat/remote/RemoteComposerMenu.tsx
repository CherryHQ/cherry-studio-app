import FolderIcon from '@cherrystudio/app-icons/icons/folder';
import {
  BottomSheet,
  Button,
  ContentState,
  ActionList,
  Glyph,
  Picker,
} from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';
import { type RefObject, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { type ViewInstance } from 'react-native';

import type { useConversationWorkspaces, WorkspaceSummary } from '@/frontend/appShell/conversation';

import { ChatToolsMenu } from '../components/ChatInput';

export const REMOTE_MAX_ATTACHMENTS = 8;

type RemoteWorkspaceCatalog = Pick<
  ReturnType<typeof useConversationWorkspaces>,
  | 'items'
  | 'isLoading'
  | 'isError'
  | 'refetch'
  | 'hasNextPage'
  | 'isFetchingNextPage'
  | 'fetchNextPage'
>;

type RemoteComposerMenuProps = {
  attachmentsCount: number;
  canChangeWorkspace: boolean;
  enabled: boolean;
  onSelectWorkspace: (workspace: WorkspaceSummary) => void;
  selectedWorkspace?: WorkspaceSummary;
  showWorkspaceRow: boolean;
  supportsAttachments: boolean;
  workspaceValue?: string;
  workspaces: RemoteWorkspaceCatalog;
};

/** Reuses the shared chat `+` tools sheet for remote media/file attachments and PC workspace selection. */
export function RemoteComposerMenu({
  attachmentsCount,
  canChangeWorkspace,
  enabled,
  onSelectWorkspace,
  selectedWorkspace,
  showWorkspaceRow,
  supportsAttachments,
  workspaceValue,
  workspaces,
}: RemoteComposerMenuProps) {
  const { t } = useTranslation();
  const workspaceRef = useRef<ViewInstance>(null);

  return (
    <ChatToolsMenu<'workspace'>
      allowCreateFolder={false}
      enabled={enabled}
      maxAttachments={REMOTE_MAX_ATTACHMENTS}
      media={supportsAttachments ? 'all' : 'none'}
      mediaDisabled={attachmentsCount >= REMOTE_MAX_ATTACHMENTS}
      renderRows={(menu) =>
        showWorkspaceRow ? (
          <ActionList.Row
            icon={<Glyph icon={FolderIcon} size="control" tone="muted" />}
            label={t('remoteAgent.workspaceLabel')}
            value={workspaceValue}
            onPress={canChangeWorkspace ? () => menu.openPanel('workspace') : undefined}
            ref={workspaceRef}
            testID="remote-composer-workspace"
          />
        ) : null
      }
      renderPanels={(menu) =>
        menu.panel === 'workspace' ? (
          <RemoteWorkspaceSheet
            disabled={!canChangeWorkspace}
            onClose={menu.closePanel}
            onClosed={menu.onPanelClosed}
            onSelect={(item) => {
              onSelectWorkspace(item);
              menu.closePanel();
            }}
            open={menu.open}
            presentation="overlay"
            returnFocusRef={workspaceRef}
            selectedWorkspace={selectedWorkspace}
            workspaces={workspaces}
          />
        ) : null
      }
    />
  );
}

/** PC workspace picker sheet supporting both overlay presentation in the tools menu and standalone guidance. */
export function RemoteWorkspaceSheet({
  disabled = false,
  onClose,
  onClosed,
  onSelect,
  open,
  presentation = 'default',
  returnFocusRef,
  selectedWorkspace,
  workspaces,
}: {
  disabled?: boolean;
  onClose: () => void;
  onClosed?: () => void;
  onSelect: (workspace: WorkspaceSummary) => void;
  open: boolean;
  presentation?: 'default' | 'overlay';
  returnFocusRef?: RefObject<ViewInstance | null>;
  selectedWorkspace?: WorkspaceSummary;
  workspaces: RemoteWorkspaceCatalog;
}) {
  const { t } = useTranslation();

  return (
    <BottomSheet
      onClose={onClose}
      onClosed={onClosed}
      open={open}
      presentation={presentation}
      returnFocusRef={returnFocusRef}
      sizes={presentation === 'overlay' ? ['large', 'full'] : ['medium', 'large']}
      testID="remote-workspace-sheet"
      title={t('remoteAgent.workspace')}
    >
      <Picker.OverlayList>
        {workspaces.items.map((item) => {
          const label = item.kind === 'system' ? t('remoteAgent.systemWorkspace') : item.name;
          const selected = selectedWorkspace?.ref === item.ref;
          return (
            <Picker.Radio
              key={item.ref}
              label={label}
              icon={<Glyph icon={FolderIcon} size="control" tone="muted" />}
              selected={selected}
              disabled={disabled}
              onPress={() => onSelect(item)}
              testID={
                item.kind === 'system'
                  ? 'remote-workspace-option-system'
                  : `remote-workspace-option-${item.id}`
              }
            />
          );
        })}
        {workspaces.isLoading ? (
          <StateRegion spacing="group">
            <ContentState.Loading title={t('remoteAgent.loading')} />
          </StateRegion>
        ) : null}
        {workspaces.isError ? (
          <ContentState.Error
            title={t('remoteAgent.loadFailed')}
            primaryAction={{
              children: t('common.retry'),
              onPress: () => void workspaces.refetch(),
            }}
          />
        ) : null}
        {workspaces.hasNextPage ? (
          <Button
            variant="ghost"
            loading={workspaces.isFetchingNextPage}
            onPress={() => void workspaces.fetchNextPage()}
          >
            {t('remoteAgent.loadMore')}
          </Button>
        ) : null}
      </Picker.OverlayList>
    </BottomSheet>
  );
}
