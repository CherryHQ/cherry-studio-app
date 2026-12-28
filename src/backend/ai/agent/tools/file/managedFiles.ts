import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';

import { fileContent } from '@/backend/services/file';
import { getInternalFileUri } from '@/backend/services/file/storage';
import { loggerService } from '@/shared/core/logger/LoggerService';

import { type ManagedFileFact, managedFileResolver } from '../../resources/managedFileResolver';

const logger = loggerService.withContext('managedFiles');

export const managedFiles = {
  resolveAvailable: managedFileResolver.resolveAvailable,
  localUri(file: ManagedFileFact) {
    return getInternalFileUri({ filename: file.name, id: file.fileEntryId });
  },
  size(uri: string) {
    const file = new File(uri);
    return file.exists ? file.size : undefined;
  },
  temporaryUri(extension: string) {
    // Keep the storage manifest's existing cleanup leases for active jobs.
    const directory = new Directory(Paths.cache, 'OfficeJobs');
    directory.create({ idempotent: true, intermediates: true });
    return new File(directory, `${randomUUID()}.${extension}`).uri;
  },
  discard(uri: string) {
    try {
      const file = new File(uri);
      if (file.exists) file.delete();
    } catch (error) {
      logger.warn('Failed to discard a temporary file', error as Error);
    }
  },
  createFileEntry(input: Parameters<typeof fileContent.createFileEntry>[0], signal: AbortSignal) {
    return fileContent.createFileEntry(input, signal);
  },
};
