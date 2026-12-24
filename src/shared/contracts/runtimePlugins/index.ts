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
  | { status: 'preparing' | 'probing' }
  | ({ name: string } & (
      | { status: 'downloading'; receivedBytes: number; totalBytes: number | null }
      | { status: 'verifying' }
    ));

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
      | 'missing-catalog'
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
  availability(): { status: 'unavailable' } | { status: 'supported'; catalogs: readonly string[] };
  readCatalog(
    catalog: string,
    mode: 'offline' | 'download',
    signal: AbortSignal,
  ): Promise<readonly RuntimeCatalogEntry[]>;
  selected(signal: AbortSignal): Promise<RuntimeSelection | null>;
  preview(selection: RuntimeSelection, signal: AbortSignal): Promise<RuntimePreview>;
  install(
    selection: RuntimeSelection,
    signal: AbortSignal,
    progress?: (event: RuntimeInstallProgress) => void,
  ): Promise<string>;
}
