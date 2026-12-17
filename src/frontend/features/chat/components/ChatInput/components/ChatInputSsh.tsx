import TerminalIcon from '@cherrystudio/app-icons/icons/terminal';
import {
  BottomSheet,
  Button,
  Typography,
  Picker,
  useOverlayPickerSheet,
} from '@cherrystudio/ui/components';
import { useFocusEffect } from 'expo-router';
import { type RefObject, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type ViewInstance } from 'react-native';

import {
  useComposerActions,
  useComposerMeta,
  useComposerPickerSession,
} from '@/frontend/components/Composer';
import { PluginIcon } from '@/frontend/components/PluginIcon';
import { useBackendModule } from '@/frontend/data';
import {
  formatSshTarget,
  useSshAction,
  useSshProfiles,
  useSshTarget,
  useSshTargetCleared,
} from '@/frontend/hooks/ssh';
import type { SshProfile } from '@/shared/data/types/ssh';

import {
  createSshMention,
  createSshMentionUrl,
  readSshMentions,
  removeSshMentions,
} from '../utils/sshMentions';

export function ChatInputSshSheet({
  canClearDefault,
  contextId,
  onClose,
  onClosed,
  onManage,
  onSelect,
  open,
  returnFocusRef,
}: {
  canClearDefault?: boolean;
  contextId?: string;
  onClose: () => void;
  onClosed?: () => void;
  onManage?: () => void;
  onSelect: () => void;
  open: boolean;
  returnFocusRef?: RefObject<ViewInstance | null>;
}) {
  const { t } = useTranslation();
  const ssh = useBackendModule('ssh');
  const { inputRef } = useComposerMeta();
  const { setDraft } = useComposerActions();
  const profiles = useSshProfiles();
  const target = useSshTarget(contextId);
  const isTargetCleared = useSshTargetCleared(contextId);
  const action = useSshAction();
  const { admit, close: closeSession } = useComposerPickerSession({ open, scope: contextId });
  const [shouldRestoreFocus, setShouldRestoreFocus] = useState(true);
  useFocusEffect(
    useCallback(
      () => () => {
        closeSession();
        setShouldRestoreFocus(false);
        onClose();
      },
      [closeSession, onClose],
    ),
  );

  function close() {
    closeSession();
    setShouldRestoreFocus(true);
    onClose();
  }
  async function select(profile: SshProfile | null) {
    if (!contextId || action.busy) return;
    const selection = admit();
    if (!selection) return;
    const { isCurrent } = selection;
    const selected = await action.run(async (signal) => {
      const editor = inputRef.current;
      const draft = await editor?.getMarkdown();
      if (draft === undefined || !editor || inputRef.current !== editor || !isCurrent())
        return false;
      signal.throwIfAborted();
      const current = ssh.getTarget(contextId);
      if (
        !profile ||
        current?.defaultAgentId ||
        current?.profile.id !== profile.id ||
        current.profile.revision !== profile.revision
      )
        await ssh.selectTarget(contextId, profile);
      signal.throwIfAborted();
      if (!isCurrent() || inputRef.current !== editor) return false;
      const selectedTarget = ssh.getTarget(contextId);
      if (!profile) {
        if (selectedTarget) return false;
        setDraft(removeSshMentions);
        return true;
      }
      if (
        selectedTarget?.profile.id !== profile.id ||
        selectedTarget.profile.revision !== profile.revision
      )
        return false;
      const label = `SSH · ${profile.name.replace(/\s+/g, ' ')}`;
      if (readSshMentions(draft).references.length) {
        // Replace the single selected connection without discarding ordinary draft text.
        setDraft((currentDraft) =>
          `${removeSshMentions(currentDraft).trimEnd()} ${createSshMention(label, profile)} `.trimStart(),
        );
      } else {
        editor.insertLink(label, createSshMentionUrl(profile));
        editor.insertText(' ');
      }
      return true;
    });
    selection.release();
    if (!selected || !isCurrent()) return;
    setShouldRestoreFocus(true);
    closeSession();
    onSelect();
  }
  const content = (
    <>
      {(target || canClearDefault) && !isTargetCleared ? (
        <Button disabled={action.busy} variant="ghost" onPress={() => void select(null)}>
          {t('ssh.clearTarget')}
        </Button>
      ) : null}
      {profiles.isLoading || profiles.error || profiles.data?.length === 0 ? (
        <Picker.Feedback>
          <Typography.Description>
            {t(
              profiles.isLoading ? 'ssh.loading' : profiles.error ? 'ssh.loadFailed' : 'ssh.empty',
            )}
          </Typography.Description>
          {profiles.error ? (
            <Button size="sm" variant="ghost" onPress={() => void profiles.refetch()}>
              {t('common.retry')}
            </Button>
          ) : !profiles.isLoading && onManage ? (
            <Button size="sm" variant="secondary" onPress={onManage} testID="chat-ssh-manage">
              {t('ssh.add')}
            </Button>
          ) : null}
        </Picker.Feedback>
      ) : null}
      {profiles.data?.length ? <Picker.Help>{t('ssh.permissions.chatNotice')}</Picker.Help> : null}
      {profiles.data?.map((profile, index) => {
        const selected = target?.profile.id === profile.id;
        const endpoint = formatSshTarget(profile, t);
        const disabled = action.busy || !profile.isEnabled || !profile.fingerprint;
        return (
          <Picker.Option
            key={profile.id}
            layout="compact"
            index={index}
            label={profile.name}
            accessibilityLabel={`${profile.name} · ${endpoint}`}
            accessibilityState={{ selected, disabled }}
            numberOfLines={2}
            description={
              !profile.isEnabled
                ? t('ssh.disabled')
                : !profile.fingerprint
                  ? t('ssh.untrusted')
                  : endpoint
            }
            icon={<PluginIcon glyph={TerminalIcon} size="small" />}
            onPress={() => void select(profile)}
            testID={`chat-ssh-${profile.id}`}
          />
        );
      })}
    </>
  );
  const sheet = useOverlayPickerSheet({
    children: content,
    onClose: close,
    onClosed,
    open,
    returnFocusRef: shouldRestoreFocus ? returnFocusRef : undefined,
    testID: 'chat-ssh-sheet',
    title: t('ssh.selectTarget'),
  });
  return <BottomSheet {...sheet} />;
}
