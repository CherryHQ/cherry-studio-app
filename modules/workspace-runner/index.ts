import { requireOptionalNativeModule } from 'expo';

type NativeObject = {
  sha256: string;
  bytes: number;
};

/** The native owner resolves objects and the candidate from opaque keys under its private root. */
export type WorkspaceInstallation = {
  scope: string;
  key: string;
  /** Transient headroom for commands and package installs. Only Android reports physical RAM. */
  memory?: { availableMiB: number; totalMiB?: number; footprintMiB?: number };
  /** Opaque hot block fingerprints for a fresh VM. Never part of the disk identity. */
  hotspots?: string;
  systemDigest?: string;
  host: NativeObject;
  kernel: NativeObject;
  rootfs: NativeObject;
  packages: (NativeObject & { name: string })[];
  checks: string[][];
};

/** Only native code sees sources. The guest can address immutable inputs by entry index. */
export type WorkspaceMount = {
  entries: { path: string; size?: number; revision?: number; mode?: number; target?: string }[];
  sources: string[];
  /** Read-only attachments follow project entries in the same native handle table. */
  attachmentStart?: number;
  detached?: boolean;
  deferCommit?: boolean;
  volumes?: ('node_modules' | '.venv')[];
};

export type WorkspaceOperation = {
  project: string;
  folderKey?: string;
  /** The caller can finish a disk-only checkpoint without a file-library transaction. */
  compact?: true;
} & (
  | {
      kind: 'run';
      argv: string[];
      /** The app retains the handler and credentials. Only the transport mode enters Linux. */
      connection?: 'git' | 'tool';
      mount?: WorkspaceMount;
    }
  | { kind: 'extend' }
  | { kind: 'snapshot'; manager?: 'npm' | 'pip' }
  | { kind: 'install'; manager: 'pip' | 'npm'; packages: string[]; registry: string }
);

export interface NativeWorkspaceRunner {
  /** Local build and channel metadata only. No engine load, network or storage mutation. */
  configuration(): unknown;
  addListener?(
    event: 'onWorkspaceRequest',
    listener: (event: { id: string; key: string; request: string }) => void,
  ): { remove(): void };
  /** Configure the waiting native HTTP stream. No credentials cross into the Linux host. */
  startGit?(key: string, url: string, headers: Record<string, string>, length: number): boolean;
  reply?(key: string, response: string): void;
  memoryInfo?(): NonNullable<WorkspaceInstallation['memory']> | null;
  /** Android exposes a seekable copy of a signed app asset at its digest. */
  restoreBundledAsset?(sha256: string): Promise<void>;
  prepare(id: string, installation: WorkspaceInstallation): Promise<void>;
  probe(id: string, installation: WorkspaceInstallation): Promise<readonly number[]>;
  execute(
    id: string,
    installation: WorkspaceInstallation,
    operation: WorkspaceOperation & { environmentVersion?: 1 },
  ): Promise<{
    hotspots?: string;
    lifecycle?: {
      kernel: 'started' | 'resumed' | 'restored';
      needsSnapshot?: boolean;
      restoreMs?: number;
      saveMs?: number;
      snapshotBytes?: number;
      saveFailed?: boolean;
      restart?: 'checkpoint' | 'memory' | 'explicit';
      release?: 'exit' | 'baseline' | 'probe' | 'processes';
      installer?: 'started' | 'reused' | 'cli';
      readyMs?: number;
    };
    pendingLength?: number;
    compaction?: { slot: number; length: number };
    exitCode: number | null;
    stdout: string;
    stderr: string;
    changes?: (
      | { path: string }
      | { path: string; slot: number; size: number }
      | { op: 'move'; from: string; path: string }
      | { op: 'trash'; path: string }
      | { op: 'attributes'; path: string; mode: number; target?: string }
    )[];
  }>;
  /** Must interrupt both pending and running work independently of the engine thread. */
  cancel(id: string): void;
  /** Older clients always tear down after each call. */
  releaseWorkspace?(): void;
}

export function getWorkspaceRunner(): NativeWorkspaceRunner | null {
  const native = requireOptionalNativeModule<NativeWorkspaceRunner>('WorkspaceRunner');
  return native &&
    typeof native.configuration === 'function' &&
    typeof native.prepare === 'function' &&
    typeof native.probe === 'function' &&
    typeof native.execute === 'function' &&
    typeof native.cancel === 'function'
    ? native
    : null;
}
