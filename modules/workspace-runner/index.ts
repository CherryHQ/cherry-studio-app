import { requireOptionalNativeModule } from 'expo';

type NativeObject = {
  sha256: string;
  bytes: number;
};

/** The native owner resolves objects and the candidate from opaque keys under its private root. */
export type WorkspaceInstallation = {
  scope: string;
  key: string;
  systemDigest?: string;
  host: NativeObject;
  kernel: NativeObject;
  rootfs: NativeObject;
  packages: (NativeObject & { name: string })[];
  checks: string[][];
};

/** Only native code sees sources. The guest can address immutable inputs by entry index. */
export type WorkspaceMount = {
  entries: ({ path: string; size: number; revision: number } | { path: string })[];
  sources: string[];
  writable: boolean;
};

export type WorkspaceOperation = {
  project: string;
} & (
  | {
      kind: 'run';
      argv: string[];
      files: { name: string; text: string }[];
      mount?: WorkspaceMount;
    }
  | { kind: 'extend' }
  | { kind: 'install'; manager: 'pip' | 'npm'; packages: string[]; registry: string }
);

export interface NativeWorkspaceRunner {
  /** Local build and channel metadata only. No engine load, network or storage mutation. */
  configuration(): unknown;
  /** Android exposes a seekable copy of a signed app asset at its digest. */
  restoreBundledAsset?(sha256: string): Promise<void>;
  prepare(id: string, installation: WorkspaceInstallation): Promise<void>;
  probe(id: string, installation: WorkspaceInstallation): Promise<readonly number[]>;
  execute(
    id: string,
    installation: WorkspaceInstallation,
    operation: WorkspaceOperation & { environmentVersion?: 1 },
  ): Promise<{
    exitCode: number | null;
    stdout: string;
    stderr: string;
    changes?: ({ path: string } | { path: string; slot: number; size: number })[];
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
