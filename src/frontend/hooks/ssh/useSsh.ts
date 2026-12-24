import { useToast } from '@cherrystudio/ui/components';
import { useFocusEffect } from 'expo-router';
import { useCallback, useSyncExternalStore } from 'react';

import { useBackendModule, useQuery } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useI18n, type Translate } from '@/frontend/i18n';
import { SshError, type SshErrorCode, type SshProfile } from '@/shared/data/types/ssh';

const errorKeys = {
  'ai-permission': 'ssh.error.aiPermission',
  disabled: 'ssh.error.disabled',
  unavailable: 'ssh.error.unavailable',
  'invalid-input': 'ssh.error.invalidInput',
  busy: 'ssh.error.busy',
  cancelled: 'ssh.error.cancelled',
  timeout: 'ssh.error.timeout',
  resolve: 'ssh.error.resolve',
  connection: 'ssh.error.connection',
  handshake: 'ssh.error.handshake',
  'host-key': 'ssh.error.hostKey',
  authentication: 'ssh.error.authentication',
  channel: 'ssh.error.command',
  command: 'ssh.error.command',
  changed: 'ssh.error.changed',
  credential: 'ssh.error.credential',
  storage: 'ssh.error.storage',
  sftp: 'ssh.error.sftp',
  'not-found': 'ssh.error.notFound',
  permission: 'ssh.error.permission',
  'file-exists': 'ssh.error.fileExists',
  'file-too-large': 'ssh.error.fileTooLarge',
  'binary-file': 'ssh.error.binaryFile',
  path: 'ssh.error.path',
  'local-file': 'ssh.error.localFile',
  'authentication-required': 'ssh.error.authenticationRequired',
} as const satisfies Record<SshErrorCode, string>;

export function sshErrorLabel(error: unknown, t: Translate): string {
  return t(errorKeys[error instanceof SshError ? error.code : 'connection']);
}
export function formatSshTarget(profile: SshProfile, t: Translate): string {
  const directory =
    profile.remoteDirectory === '.' ? t('ssh.accountDirectory') : profile.remoteDirectory;
  return `${profile.username}@${profile.host}:${profile.port} · ${directory}`;
}

export function useSshProfiles(enabled = true) {
  return useQuery('/ssh-profiles', { enabled });
}

export function useSshAuthentication() {
  const ssh = useBackendModule('ssh');
  return useSyncExternalStore(ssh.subscribeAuthentication, ssh.getAuthenticationRequests);
}

/** React adapter for the host-owned, ephemeral target selection. */
export function useSshTarget(contextId: string | undefined) {
  const ssh = useBackendModule('ssh');
  return useSyncExternalStore(ssh.subscribeTargets, () =>
    contextId ? ssh.getTarget(contextId) : null,
  );
}

export function useSshTargetCleared(contextId: string | undefined) {
  const ssh = useBackendModule('ssh');
  return useSyncExternalStore(ssh.subscribeTargets, () =>
    contextId ? ssh.isTargetCleared(contextId) : false,
  );
}

/** One owner for an in-place action, its cancellation and user-facing failures. */
export function useSshAction() {
  const { t } = useI18n();
  const { toast } = useToast();
  const {
    isRunning: busy,
    run: runAction,
    abort,
    activate,
    deactivate,
  } = useAsyncAction({ autoActivate: false });

  useFocusEffect(
    useCallback(() => {
      activate();
      return () => {
        deactivate({ release: 'settled' });
      };
    }, [activate, deactivate]),
  );

  const cancel = useCallback(() => {
    abort();
  }, [abort]);

  async function run<T>(action: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
    const outcome = await runAction(({ signal }) => action(signal));
    if (outcome.status === 'completed') return outcome.value;
    if (outcome.status === 'failed') {
      toast.show({ label: sshErrorLabel(outcome.error, t), variant: 'danger' });
    }
    return undefined;
  }

  return { busy, run, cancel };
}
