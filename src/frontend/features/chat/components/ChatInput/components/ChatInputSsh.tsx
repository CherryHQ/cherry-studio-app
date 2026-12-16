import CheckIcon from '@cherrystudio/app-icons/icons/check';
import TerminalIcon from '@cherrystudio/app-icons/icons/terminal';
import { BottomSheet, Button } from '@cherrystudio/ui/components';
import { useFocusEffect } from 'expo-router';
import { type RefObject, useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, Text, View, type ViewInstance } from 'react-native';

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
  const initialFocusRef = useRef<ViewInstance>(null);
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
    <ScrollView
      className="min-h-0 flex-1"
      contentContainerClassName="gap-1 px-5 py-2"
      keyboardDismissMode="none"
      keyboardShouldPersistTaps="always"
    >
      {(target || canClearDefault) && !isTargetCleared ? (
        <Button disabled={action.busy} variant="ghost" onPress={() => void select(null)}>
          {t('ssh.clearTarget')}
        </Button>
      ) : null}
      {profiles.isLoading || profiles.error || profiles.data?.length === 0 ? (
        <View className="gap-2 px-3 py-2">
          <Text className="text-sm text-muted-foreground">
            {t(
              profiles.isLoading ? 'ssh.loading' : profiles.error ? 'ssh.loadFailed' : 'ssh.empty',
            )}
          </Text>
          {profiles.error ? (
            <Button size="sm" variant="ghost" onPress={() => void profiles.refetch()}>
              {t('common.retry')}
            </Button>
          ) : !profiles.isLoading && onManage ? (
            <Button size="sm" variant="tonal" onPress={onManage} testID="chat-ssh-manage">
              {t('ssh.add')}
            </Button>
          ) : null}
        </View>
      ) : null}
      {profiles.data?.length ? (
        <Text className="px-3 py-2 text-sm text-muted-foreground">
          {t('ssh.permissions.chatNotice')}
        </Text>
      ) : null}
      {profiles.data?.map((profile, index) => {
        const selected = target?.profile.id === profile.id;
        const endpoint = formatSshTarget(profile, t);
        const disabled = action.busy || !profile.isEnabled || !profile.fingerprint;
        return (
          <Pressable
            key={profile.id}
            ref={index === 0 ? initialFocusRef : undefined}
            accessibilityRole="button"
            accessibilityLabel={`${profile.name} · ${endpoint}`}
            accessibilityState={{ selected, disabled }}
            disabled={disabled}
            className="min-h-12 flex-row items-center gap-3 rounded-xl px-3 py-2 active:bg-secondary-active disabled:opacity-50"
            onPress={() => void select(profile)}
            testID={`chat-ssh-${profile.id}`}
          >
            <PluginIcon glyph={TerminalIcon} size="small" />
            <View className="min-w-0 flex-1">
              <Text className="text-base text-foreground" numberOfLines={2}>
                {profile.name}
              </Text>
              <Text className="text-sm text-muted-foreground">
                {!profile.isEnabled
                  ? t('ssh.disabled')
                  : !profile.fingerprint
                    ? t('ssh.untrusted')
                    : endpoint}
              </Text>
            </View>
            {selected ? <CheckIcon className="size-5 text-primary" /> : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
  return (
    <BottomSheet
      initialFocusRef={initialFocusRef}
      onClose={close}
      onClosed={onClosed}
      open={open}
      presentation="overlay"
      returnFocusRef={shouldRestoreFocus ? returnFocusRef : undefined}
      sizes={['large', 'full']}
      testID="chat-ssh-sheet"
      title={t('ssh.selectTarget')}
    >
      {content}
    </BottomSheet>
  );
}
