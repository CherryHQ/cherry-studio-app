import { requireOptionalNativeModule } from 'expo';

export interface BackupStorageModule {
  processId(): string;
  restartAfterRestore?(): Promise<void>;
  readControl(documentUri: string): string | null;
  writeControl(documentUri: string, value: string): void;
  sealDirectory(uri: string): Promise<void>;
  saveToDownloads?(sourceUri: string, filename: string): Promise<string>;
}

export function getBackupStorage(): BackupStorageModule | null {
  return requireOptionalNativeModule<BackupStorageModule>('BackupStorage');
}
