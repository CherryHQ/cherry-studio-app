import type { FileEntryId } from '@/shared/data/types/file';
import type {
  SaveSshProfile,
  SshCommandResult,
  SshCommandInput,
  SshFileRequest,
  SshFileResult,
  SshAuthenticationRequest,
  SshTransferProgress,
  SshOutput,
  SshProfile,
  SshReference,
  SshTarget,
} from '@/shared/data/types/ssh';

import type { ResolvedFile, TemporaryFilePreview } from '../file';

export type SshHostProbe = { token: string; fingerprint: string };
export type DefaultSshFailure = 'missing' | 'disabled' | 'host-key';
export type DefaultSshNotice = { id: string; reason: DefaultSshFailure };
export interface SshModule {
  isAvailable(): boolean;
  save(input: SaveSshProfile): Promise<SshProfile>;
  remove(reference: SshReference): Promise<void>;
  probe(reference: SshReference, signal: AbortSignal): Promise<SshHostProbe>;
  trust(token: string): Promise<SshProfile>;
  execute(
    reference: SshReference,
    input: SshCommandInput,
    signal: AbortSignal,
    onOutput?: (output: SshOutput) => void,
  ): Promise<SshCommandResult>;
  files(
    reference: SshReference,
    input: SshFileRequest,
    signal: AbortSignal,
  ): Promise<SshFileResult>;
  download(
    reference: SshReference,
    path: string,
    signal: AbortSignal,
    onProgress?: (progress: SshTransferProgress) => void,
  ): Promise<ResolvedFile>;
  /** Downloads only to cache; the caller must release the preview after use. */
  preview(
    reference: SshReference,
    path: string,
    signal: AbortSignal,
    onProgress?: (progress: SshTransferProgress) => void,
  ): Promise<TemporaryFilePreview>;
  upload(
    reference: SshReference,
    input: { path: string; fileEntryId: FileEntryId; overwrite: boolean },
    signal: AbortSignal,
    onProgress?: (progress: SshTransferProgress) => void,
  ): Promise<SshFileResult>;
  getAuthenticationRequests(): readonly SshAuthenticationRequest[];
  subscribeAuthentication(listener: () => void): () => void;
  respondAuthentication(id: string, responses: readonly string[] | null): void;
  selectTarget(sessionId: string, reference: SshReference | null): Promise<void>;
  prepareDefaultDraftTarget(draftId: string, agentId: string, signal: AbortSignal): Promise<void>;
  releaseDraftTarget(draftId: string): Promise<void>;
  getDefaultTargetNotices(): readonly DefaultSshNotice[];
  subscribeDefaultTargetNotices(listener: () => void): () => void;
  takeDefaultTargetNotice(id: string): DefaultSshNotice | undefined;
  /** Copies the live draft binding to the session allocated by its first send. */
  attachDraftTarget(draftId: string, sessionId: string): Promise<void>;
  getTarget(sessionId: string): SshTarget | null;
  isTargetCleared(sessionId: string): boolean;
  /** Returns the previous selection only when it is still valid and needs confirmation. */
  getRememberedTarget(sessionId: string): Promise<SshProfile | null>;
  decideRememberedTarget(
    sessionId: string,
    reference: SshReference,
    decision: 'restore' | 'forget',
  ): Promise<void>;
  subscribeTargets(listener: () => void): () => void;
}
