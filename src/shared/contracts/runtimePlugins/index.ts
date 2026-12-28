/** Never remember explicit file imports or Cherry publication access. */
export function canRememberWorkspaceApproval(input: unknown): input is {
  action: 'run' | 'npm' | 'pip';
  args: string[];
  workspace?: 'read' | 'private';
} {
  if (
    !input ||
    typeof input !== 'object' ||
    !('action' in input) ||
    !('args' in input) ||
    !Array.isArray(input.args) ||
    !input.args.length ||
    !input.args.every((arg) => typeof arg === 'string') ||
    'output' in input ||
    ('workspace' in input &&
      (input.action !== 'run' || (input.workspace !== 'read' && input.workspace !== 'private'))) ||
    ('inputs' in input && (!Array.isArray(input.inputs) || input.inputs.length))
  )
    return false;
  const { action } = input;
  return action === 'run' || action === 'npm' || action === 'pip';
}

export type RuntimePluginPin = { id: string; version: string };
export type RuntimeSelection = { catalog: string; plugins: readonly RuntimePluginPin[] };

export type RuntimeCatalogEntry = RuntimePluginPin & {
  publisher: string;
  license: string;
  conflicts: readonly string[];
} & (
    | { kind: 'linux'; architecture: string; libc: string; kernelAbi: number }
    | { kind: 'tool'; requires: readonly RuntimePluginPin[] }
  );

export type RuntimeInstallProgress =
  | { status: 'preparing' | 'probing' | 'verifying' }
  | { status: 'downloading'; receivedBytes: number; totalBytes: number };

export type RuntimePreview = {
  key: string;
  releases: readonly RuntimePluginPin[];
  status: 'absent' | 'ready' | 'repair';
  downloadBytes: number;
  reusedBytes: number;
  extraDiskBytes: number | null;
};

export class RuntimePluginError extends Error {
  constructor(
    readonly code:
      | 'unavailable'
      | 'busy'
      | 'untrusted-catalog'
      | 'conflict'
      | 'incompatible'
      | 'missing'
      | 'invalid'
      | 'disk-space'
      | 'download'
      | 'verification'
      | 'probe'
      | 'not-ready'
      | 'failed',
  ) {
    super(code);
    this.name = 'RuntimePluginError';
  }
}

/** Catalog digests and exact builds are the only user-selectable installation inputs. */
export interface RuntimePluginsModule {
  availability():
    | { status: 'unavailable' }
    | { status: 'supported'; catalogs: readonly string[]; sharedLinux?: boolean };
  readCatalog(catalog: string, signal: AbortSignal): Promise<readonly RuntimeCatalogEntry[]>;
  selected(signal: AbortSignal): Promise<RuntimeSelection | null>;
  preview(selection: RuntimeSelection, signal: AbortSignal): Promise<RuntimePreview>;
  install(
    selection: RuntimeSelection,
    signal: AbortSignal,
    progress?: (event: RuntimeInstallProgress) => void,
  ): Promise<string>;
}
