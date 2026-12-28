import { fileLibraryService } from '@/backend/data/services/fileLibrary';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { filenameExtension } from '@/shared/data/types/file';
import { imageMediaTypeFromExtension, isImageFileExtension } from '@/shared/utils/imageFileTypes';
import { generatedTextMediaType } from '@/shared/utils/textFileTypes';

import { deleteInternalFile, managedFileForEntry, writeInternalFile } from '../storage';

type StagedFile = { path: string; uri: string; size: number };

/** Snapshot metadata only. No stat, base64 or content read for untouched project files. */
export async function openWorkspaceFiles(folderId: string, signal: AbortSignal) {
  const tree = await fileLibraryService.workspaceTree(folderId, signal);
  const entries: ({ path: string } | { path: string; size: number; revision: number })[] = [];
  const sources: string[] = [];
  for (const path of [...tree.folders.keys()].sort((a, b) => a.length - b.length)) {
    if (!path) continue;
    entries.push({ path });
    sources.push('');
  }
  for (const [path, entry] of tree.files) {
    entries.push({ path, size: entry.size, revision: entry.updatedAt });
    sources.push(managedFileForEntry(entry).uri);
  }

  async function publish(directories: string[], files: StagedFile[]) {
    const writes: { path: string; entry: Awaited<ReturnType<typeof writeInternalFile>> }[] = [];
    try {
      for (const { path, size, uri } of files) {
        signal.throwIfAborted();
        const name = path.split('/').at(-1)!;
        const ext = filenameExtension(name);
        const mediaType =
          tree.files.get(path)?.mediaType ??
          (isImageFileExtension(ext)
            ? imageMediaTypeFromExtension(ext)
            : generatedTextMediaType(name));
        const entry = await writeInternalFile(
          { source: 'workspace', uri, name, mediaType, provenance: 'generated' },
          signal,
        );
        writes.push({ path, entry });
        if (entry.size !== size) throw new Error('Incomplete project write');
      }
      return await fileLibraryService.publishWorkspace(tree, directories, writes, signal);
    } catch (error) {
      for (const { entry } of writes) {
        try {
          deleteInternalFile(entry);
        } catch {
          loggerService
            .withContext('WorkspaceFiles')
            .warn('Could not discard an unpublished project file', { id: entry.id });
        }
      }
      throw error;
    }
  }
  return { entries, sources, publish };
}
