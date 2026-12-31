import FolderIcon from '@cherrystudio/app-icons/icons/folder';
import SlidersHorizontalIcon from '@cherrystudio/app-icons/icons/sliders-horizontal';
import {
  ActionList,
  BottomSheet,
  Button,
  ContentState,
  Glyph,
  Picker,
  Section,
} from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';
import { type RefObject, useRef } from 'react';
import { type ViewInstance } from 'react-native';

import type { useConversationWorkspaces, WorkspaceSummary } from '@/frontend/appShell/conversation';
import {
  isFullAccessPermissionMode,
  useConfirmRemoteRiskAction,
} from '@/frontend/appShell/conversation/remote';
import { useI18n } from '@/frontend/i18n';
import type { RemoteSessionConfigOption } from '@/shared/contracts/remoteAgent';

import { ChatToolsMenu } from '../../components/ChatToolsMenu';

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

type RemoteComposerMenuPanel = 'workspace' | `config:${string}`;

type RemoteComposerMenuProps = {
  attachmentsCount: number;
  canChangeWorkspace: boolean;
  canChangeConfigOptions?: boolean;
  configOptions?: readonly RemoteSessionConfigOption[];
  enabled: boolean;
  onSelectConfigOption?: (input: {
    configId: string;
    value: string | boolean;
    confirmedRisk?: boolean;
  }) => Promise<void> | void;
  onSelectWorkspace: (workspace: WorkspaceSummary) => void;
  selectedWorkspace?: WorkspaceSummary;
  showWorkspaceRow: boolean;
  supportsAttachments: boolean;
  workspaceValue?: string;
  workspaces: RemoteWorkspaceCatalog;
};

/** Reuses the shared chat `+` tools sheet for remote media/file attachments, PC workspaces, and session options. */
export function RemoteComposerMenu({
  attachmentsCount,
  canChangeWorkspace,
  canChangeConfigOptions = false,
  configOptions,
  enabled,
  onSelectConfigOption,
  onSelectWorkspace,
  selectedWorkspace,
  showWorkspaceRow,
  supportsAttachments,
  workspaceValue,
  workspaces,
}: RemoteComposerMenuProps) {
  const { t } = useI18n();
  const confirmRisk = useConfirmRemoteRiskAction();
  const workspaceRef = useRef<ViewInstance>(null);
  const configNodesRef = useRef(new Map<string, ViewInstance>());
  const activeConfigIdRef = useRef<string | null>(null);
  const activeConfigRowRef = useRef<ViewInstance | null>(null);

  const handleToggleBooleanOption = (
    option: Extract<RemoteSessionConfigOption, { type: 'boolean' }>,
  ) => {
    if (!canChangeConfigOptions || !onSelectConfigOption) return;
    const nextValue = !option.currentValue;
    if (option.confirmationValue === nextValue) {
      confirmRisk({
        description: t('remoteAgent.sessionOption.confirmDescription'),
        onConfirm: () =>
          onSelectConfigOption({
            configId: option.configId,
            value: nextValue,
            confirmedRisk: true,
          }),
        title: t('remoteAgent.sessionOption.confirmTitle', { name: option.name }),
      });
      return;
    }
    void onSelectConfigOption({ configId: option.configId, value: nextValue });
  };

  return (
    <ChatToolsMenu<RemoteComposerMenuPanel>
      allowCreateFolder={false}
      enabled={enabled}
      isPanelAvailable={(panel) => {
        if (panel === 'workspace') return showWorkspaceRow;
        const configId = panel.slice('config:'.length);
        return Boolean(
          configOptions?.some((item) => item.type === 'select' && item.configId === configId),
        );
      }}
      maxAttachments={REMOTE_MAX_ATTACHMENTS}
      media={supportsAttachments ? 'all' : 'none'}
      mediaDisabled={attachmentsCount >= REMOTE_MAX_ATTACHMENTS}
      renderRows={(menu) => {
        if (!showWorkspaceRow && !configOptions?.length) return null;
        return (
          <>
            {showWorkspaceRow ? (
              <ActionList.Row
                icon={<Glyph icon={FolderIcon} size="control" tone="muted" />}
                label={t('remoteAgent.workspaceLabel')}
                value={workspaceValue}
                onPress={canChangeWorkspace ? () => menu.openPanel('workspace') : undefined}
                ref={workspaceRef}
                testID="remote-composer-workspace"
              />
            ) : null}
            {configOptions?.map((option) => {
              if (option.type === 'boolean') {
                const labelValue = t(option.currentValue ? 'common.enabled' : 'common.disabled');
                return (
                  <ActionList.Row
                    key={option.configId}
                    icon={<Glyph icon={SlidersHorizontalIcon} size="control" tone="muted" />}
                    label={option.name}
                    value={labelValue}
                    onPress={
                      canChangeConfigOptions && onSelectConfigOption
                        ? () => handleToggleBooleanOption(option)
                        : undefined
                    }
                    testID={`remote-composer-config-${option.configId}`}
                  />
                );
              }
              const currentChoice = option.options.find(
                (item) => item.value === option.currentValue,
              );
              return (
                <ActionList.Row
                  key={option.configId}
                  icon={<Glyph icon={SlidersHorizontalIcon} size="control" tone="muted" />}
                  label={option.name}
                  value={currentChoice?.name ?? option.currentValue}
                  onPress={
                    canChangeConfigOptions && onSelectConfigOption
                      ? () => {
                          activeConfigIdRef.current = option.configId;
                          activeConfigRowRef.current =
                            configNodesRef.current.get(option.configId) ?? null;
                          menu.openPanel(`config:${option.configId}`);
                        }
                      : undefined
                  }
                  ref={(node) => {
                    if (node) configNodesRef.current.set(option.configId, node);
                    else configNodesRef.current.delete(option.configId);
                    if (activeConfigIdRef.current === option.configId) {
                      activeConfigRowRef.current = node;
                    }
                  }}
                  testID={`remote-composer-config-${option.configId}`}
                />
              );
            })}
          </>
        );
      }}
      renderPanels={(menu) => {
        if (menu.panel === 'workspace') {
          return (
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
          );
        }
        if (menu.panel?.startsWith('config:')) {
          const configId = menu.panel.slice('config:'.length);
          const option = configOptions?.find(
            (item): item is Extract<RemoteSessionConfigOption, { type: 'select' }> =>
              item.type === 'select' && item.configId === configId,
          );
          if (!option) return null;
          return (
            <BottomSheet
              onClose={menu.closePanel}
              onClosed={() => {
                if (activeConfigIdRef.current === option.configId) {
                  activeConfigIdRef.current = null;
                }
                menu.onPanelClosed();
              }}
              open={menu.open}
              presentation="overlay"
              returnFocusRef={activeConfigRowRef}
              sizes={['medium', 'large']}
              testID={`remote-config-sheet-${option.configId}`}
              title={option.name}
            >
              <Picker.List description={option.description}>
                <Section variant="plain">
                  {option.options.map((choice) => (
                    <Section.RadioItem
                      key={choice.value}
                      description={choice.description}
                      disabled={!canChangeConfigOptions || !onSelectConfigOption}
                      label={choice.name}
                      onPress={() => {
                        if (choice.value === option.currentValue) {
                          menu.closePanel();
                          return;
                        }
                        if (
                          choice.requiresConfirmation ||
                          isFullAccessPermissionMode(choice.permissionMode)
                        ) {
                          menu.closePanel();
                          confirmRisk({
                            ...(isFullAccessPermissionMode(choice.permissionMode)
                              ? { confirmLabel: t('agent.toolApproval.autoConfirmLabel') }
                              : {}),
                            description: t('remoteAgent.sessionOption.confirmDescription'),
                            onConfirm: () =>
                              onSelectConfigOption?.({
                                configId: option.configId,
                                value: choice.value,
                                confirmedRisk: true,
                              }),
                            title: t('remoteAgent.sessionOption.confirmTitle', {
                              name: choice.name,
                            }),
                          });
                          return;
                        }
                        void onSelectConfigOption?.({
                          configId: option.configId,
                          value: choice.value,
                        });
                        menu.closePanel();
                      }}
                      selected={choice.value === option.currentValue}
                      testID={`remote-config-option-${option.configId}-${choice.value}`}
                    />
                  ))}
                </Section>
              </Picker.List>
            </BottomSheet>
          );
        }
        return null;
      }}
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
  const { t } = useI18n();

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
