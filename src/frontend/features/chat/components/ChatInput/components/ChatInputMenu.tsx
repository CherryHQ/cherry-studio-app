import BoxesIcon from '@cherrystudio/app-icons/icons/boxes';
import FolderIcon from '@cherrystudio/app-icons/icons/folder';
import NetworkIcon from '@cherrystudio/app-icons/icons/network';
import TerminalIcon from '@cherrystudio/app-icons/icons/terminal';
import ToolCaseIcon from '@cherrystudio/app-icons/icons/tool-case';
import { ActionList, Glyph, Picker } from '@cherrystudio/ui/components';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { type RefObject, useRef, useState } from 'react';
import { type ViewInstance } from 'react-native';
import { v7 as uuidv7 } from 'uuid';

import {
  type ChatRouteParamsInput,
  chatRouteParams,
  parseChatRoute,
} from '@/frontend/appShell/navigation/chat';
import { type FileWorkspaceAddress, useFileWorkspace } from '@/frontend/hooks/file';
import { useMcpIcon } from '@/frontend/hooks/mcp/useMcpIcon';
import { usePluginCatalog, usePluginConnections } from '@/frontend/hooks/plugin';
import { useI18n } from '@/frontend/i18n';
import type { AgentMode } from '@/shared/data/types/agent';

import { FileWorkspaceSheet } from '../../FileWorkspaceSheet';
import { useChatInputMcpPrompts } from '../hooks/useChatInputMcpPrompts';
import { getConnectedChatInputPlugins } from '../utils/chatInputPlugins';
import { ChatInputPluginSheet } from './ChatInputPluginSheet';
import { ChatInputPromptSheet } from './ChatInputPromptSheet';
import { ChatInputSkillSheet } from './ChatInputSkillSheet';
import { ChatInputSshSheet } from './ChatInputSsh';
import { ChatToolsMenu } from './ChatToolsMenu';

type ToolPanel = 'workspace' | 'plugins' | 'skills' | 'prompts' | 'ssh';
type ReadyChatTarget = Extract<ReturnType<typeof parseChatRoute>, { status: 'ready' }>['target'];

/** The tool menu stays mounted beneath its independently dismissible child sheet. */
export function ChatInputMenu({
  agentId,
  canClearDefaultSsh,
  defaultFolderId,
  enabled,
  media,
  mediaDisabled = false,
  mode = 'standard',
  onOpenSwarm,
  onPickSsh,
  promptAgentId,
  showPlugins = false,
  skillAgentId,
  sshContextId,
}: {
  agentId?: string;
  canClearDefaultSsh?: boolean;
  defaultFolderId?: string | null;
  enabled: boolean;
  media: 'all' | 'images';
  mediaDisabled?: boolean;
  mode?: AgentMode;
  onOpenSwarm?: () => void;
  onPickSsh?: () => void;
  promptAgentId?: string;
  showPlugins?: boolean;
  skillAgentId?: string;
  sshContextId?: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const route = parseChatRoute(useLocalSearchParams<ChatRouteParamsInput>());
  const target = route.status === 'ready' ? route.target : undefined;
  const [workspaceAddress, setWorkspaceAddress] = useState<FileWorkspaceAddress>();
  if (!enabled && workspaceAddress) {
    setWorkspaceAddress(undefined);
  }
  const selectionHandoff = target?.selectionHandoff;
  const [shownSelectionHandoff, setShownSelectionHandoff] = useState(selectionHandoff);
  // Returning a file reference from its preview goes straight to the composer.
  if (selectionHandoff !== shownSelectionHandoff) {
    setShownSelectionHandoff(selectionHandoff);
    if (selectionHandoff) {
      setWorkspaceAddress(undefined);
    }
  }
  const workspaceRef = useRef<ViewInstance>(null);
  const pluginRef = useRef<ViewInstance>(null);
  const skillRef = useRef<ViewInstance>(null);
  const promptRef = useRef<ViewInstance>(null);
  const sshRef = useRef<ViewInstance>(null);

  function openWorkspace(openPanel: (panel: ToolPanel) => void) {
    if (!target) return;
    if (target.kind === 'session') {
      setWorkspaceAddress({ sessionId: target.sessionId });
    } else {
      const workspaceDraftId = target.workspaceDraftId ?? uuidv7();
      if (!target.workspaceDraftId)
        router.setParams(chatRouteParams({ ...target, workspaceDraftId }));
      setWorkspaceAddress({ workspaceDraftId });
    }
    openPanel('workspace');
  }

  if (mode !== 'standard') {
    return (
      <ChatToolsMenu
        allowCreateFolder={false}
        dismissToken={selectionHandoff}
        enabled={enabled}
        media={media}
        mediaDisabled={mediaDisabled}
      />
    );
  }

  return (
    <ChatToolsMenu<ToolPanel>
      dismissToken={selectionHandoff}
      enabled={enabled}
      media={media}
      mediaDisabled={mediaDisabled}
      onAfterClose={() => setWorkspaceAddress(undefined)}
      renderRows={(menu) => (
        <>
          {target ? (
            <ChatInputWorkspaceRow
              defaultFolderId={defaultFolderId}
              onPress={() => openWorkspace(menu.openPanel)}
              rowRef={workspaceRef}
              target={target}
            />
          ) : null}
          {showPlugins ? (
            <ActionList.Row
              icon={<Glyph icon={BoxesIcon} size="control" tone="muted" />}
              label={t('plugins.title')}
              onPress={() => menu.openPanel('plugins')}
              ref={pluginRef}
              testID="chat-composer-plugins"
            />
          ) : null}
          {skillAgentId ? (
            <ActionList.Row
              icon={<Glyph icon={ToolCaseIcon} size="control" tone="muted" />}
              label={t('skills.title')}
              onPress={() => menu.openPanel('skills')}
              ref={skillRef}
              testID="chat-composer-skills"
            />
          ) : null}
          {promptAgentId ? (
            <ChatInputMcpPromptRow
              onPress={() => menu.openPanel('prompts')}
              promptAgentId={promptAgentId}
              rowRef={promptRef}
            />
          ) : null}
          {onOpenSwarm ? (
            <ActionList.Row
              icon={<Glyph icon={NetworkIcon} size="control" tone="muted" />}
              label={t('chat.swarm.title')}
              onPress={() => menu.closeMenu(onOpenSwarm)}
              testID="chat-composer-swarm"
            />
          ) : null}
          {onPickSsh ? (
            <ActionList.Row
              icon={<Glyph icon={TerminalIcon} size="control" tone="muted" />}
              label={t('ssh.title')}
              onPress={() => {
                onPickSsh();
                menu.openPanel('ssh');
              }}
              ref={sshRef}
              testID="chat-composer-ssh"
            />
          ) : null}
        </>
      )}
      renderPanels={(menu) => (
        <>
          {menu.panel === 'workspace' && workspaceAddress ? (
            <FileWorkspaceSheet
              address={
                workspaceAddress.sessionId
                  ? workspaceAddress
                  : { ...workspaceAddress, defaultFolderId }
              }
              onClose={menu.closePanel}
              onClosed={menu.onPanelClosed}
              onOpenPreview={() => menu.closeMenu()}
              open={menu.open}
              returnFocusRef={workspaceRef}
            />
          ) : null}
          {menu.panel === 'plugins' && showPlugins ? (
            <ChatInputPluginPanel
              onClose={menu.closePanel}
              onClosed={menu.onPanelClosed}
              onSelect={menu.completeSelection}
              onConnect={() => menu.closeMenu(() => router.push('/plugins'))}
              open={menu.open}
              returnFocusRef={pluginRef}
            />
          ) : null}
          {menu.panel === 'skills' && skillAgentId ? (
            <ChatInputSkillSheet
              agentId={skillAgentId}
              onAdd={() =>
                menu.closeMenu(() =>
                  router.push({
                    pathname: '/skills',
                    params:
                      target?.kind === 'session'
                        ? { sessionId: target.sessionId, tab: 'skills' }
                        : { agentId: skillAgentId, tab: 'skills' },
                  }),
                )
              }
              onClose={menu.closePanel}
              onClosed={menu.onPanelClosed}
              onSelect={menu.completeSelection}
              open={menu.open}
              returnFocusRef={skillRef}
            />
          ) : null}
          {menu.panel === 'prompts' && promptAgentId ? (
            <ChatInputPromptPanel
              agentId={agentId}
              allowAttachments={!mediaDisabled}
              onClose={menu.closePanel}
              onClosed={menu.onPanelClosed}
              onSelect={menu.completeSelection}
              open={menu.open}
              promptAgentId={promptAgentId}
              returnFocusRef={promptRef}
            />
          ) : null}
          {menu.panel === 'ssh' && onPickSsh ? (
            <ChatInputSshSheet
              canClearDefault={canClearDefaultSsh}
              contextId={sshContextId}
              onClose={menu.closePanel}
              onClosed={menu.onPanelClosed}
              onManage={() => menu.closeMenu(() => router.push('/plugins/ssh/new'))}
              onSelect={menu.completeSelection}
              open={menu.open}
              returnFocusRef={sshRef}
            />
          ) : null}
        </>
      )}
    />
  );
}

function ChatInputWorkspaceRow({
  defaultFolderId,
  onPress,
  rowRef,
  target,
}: {
  defaultFolderId?: string | null;
  onPress: () => void;
  rowRef: RefObject<ViewInstance | null>;
  target: ReadyChatTarget;
}) {
  const { t } = useI18n();
  const workspace = useFileWorkspace({
    defaultFolderId,
    sessionId: target.kind === 'session' ? target.sessionId : undefined,
    workspaceDraftId: target.kind === 'draft' ? target.workspaceDraftId : undefined,
  });

  const folderName = workspace.defaultFolderError ? undefined : workspace.workspace?.name;
  const value = workspace.isDefaultUnavailable
    ? t('workspace.unavailable')
    : workspace.isDefaultFolderLoading
      ? undefined
      : (folderName ?? t('workspace.none'));

  return (
    <ActionList.Row
      icon={<Glyph icon={FolderIcon} size="control" tone="muted" />}
      label={t('library.folders.title')}
      value={value}
      onPress={onPress}
      ref={rowRef}
      testID="chat-file-workspace"
    />
  );
}

function ChatInputMcpPromptRow({
  onPress,
  promptAgentId,
  rowRef,
}: {
  onPress: () => void;
  promptAgentId: string;
  rowRef: RefObject<ViewInstance | null>;
}) {
  const { t } = useI18n();
  const mcpIcon = useMcpIcon();
  const prompts = useChatInputMcpPrompts(promptAgentId);

  if (prompts.length === 0) return null;

  return (
    <ActionList.Row
      icon={<Picker.Artwork size="menu" source={mcpIcon} />}
      label={t('plugins.mcp.title')}
      onPress={onPress}
      ref={rowRef}
      testID="chat-composer-prompts"
    />
  );
}

function ChatInputPluginPanel({
  onClose,
  onClosed,
  onConnect,
  onSelect,
  open,
  returnFocusRef,
}: {
  onClose: () => void;
  onClosed: () => void;
  onConnect: () => void;
  onSelect: () => boolean;
  open: boolean;
  returnFocusRef: RefObject<ViewInstance | null>;
}) {
  const pluginCatalog = usePluginCatalog();
  const pluginConnections = usePluginConnections();
  const connectedPlugins =
    pluginCatalog.isError || pluginConnections.isError
      ? []
      : getConnectedChatInputPlugins(pluginCatalog.data, pluginConnections.data);

  return (
    <ChatInputPluginSheet
      plugins={connectedPlugins}
      onClose={onClose}
      onClosed={onClosed}
      onSelect={onSelect}
      onConnect={onConnect}
      open={open}
      returnFocusRef={returnFocusRef}
    />
  );
}

function ChatInputPromptPanel({
  agentId,
  allowAttachments = true,
  onClose,
  onClosed,
  onSelect,
  open,
  promptAgentId,
  returnFocusRef,
}: {
  agentId?: string;
  allowAttachments?: boolean;
  onClose: () => void;
  onClosed: () => void;
  onSelect: () => void;
  open: boolean;
  promptAgentId: string;
  returnFocusRef: RefObject<ViewInstance | null>;
}) {
  const prompts = useChatInputMcpPrompts(promptAgentId);

  return (
    <ChatInputPromptSheet
      agentId={agentId}
      allowAttachments={allowAttachments}
      prompts={prompts}
      onClose={onClose}
      onClosed={onClosed}
      onSelect={onSelect}
      open={open}
      returnFocusRef={returnFocusRef}
    />
  );
}
