import * as FileSystem from 'expo-file-system/legacy';
import { z } from 'zod';

import { createOrderedUuid } from '@/backend/data/db/schemas';
import { fileEntryService } from '@/backend/data/services/fileEntry';
import { fileLibraryService, type WorkspaceEdit } from '@/backend/data/services/fileLibrary';
import type { FileAttachmentFact } from '@/shared/contracts/fileAttachment';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import { FileEntryIdSchema, SafeNameSchema, filenameExtension } from '@/shared/data/types/file';
import { imageMediaTypeFromExtension, isImageFileExtension } from '@/shared/utils/imageFileTypes';
import { safeParseJson } from '@/shared/utils/safeParseJson';
import { generatedTextMediaType } from '@/shared/utils/textFileTypes';

import { deleteInternalFile, managedFileForEntry, writeInternalFile } from '../storage';

export type { WorkspaceEdit };

// Only the current message's validated attachments, never the entire conversation history.
export async function openWorkspaceAttachments(inputs: readonly FileAttachmentFact[]) {
  const rows = await fileEntryService.findAvailableByIds(
    inputs.map(({ fileEntryId }) => fileEntryId),
  );
  const files = new Map(rows.map((file) => [file.id, file]));
  const sources: string[] = [];
  const names = new Set<string>();
  const entries = inputs.map(({ fileEntryId, revision }) => {
    const row = files.get(fileEntryId);
    if (!row || row.updatedAt !== revision)
      throw DataApiErrorFactory.conflict('Attachment changed.');
    let path = row.filename;
    for (let i = 2; names.has(path); i++) path = i + '-' + row.filename;
    names.add(path);
    sources.push(managedFileForEntry(row).uri);
    return { path, size: row.size, revision: row.updatedAt };
  });
  return { entries, sources };
}

const FileReceipt = z.strictObject({
  token: z.uuid(),
  compact: z.boolean().optional(),
  length: z.int().positive(),
  files: z.array(z.strictObject({ id: FileEntryIdSchema, filename: SafeNameSchema })),
});

const DiskReceipt = z.strictObject({ compact: z.literal(true), length: z.int().positive() });
const Receipt = z.union([FileReceipt, DiskReceipt]);

async function saveReceipt(directory: string, receipt: z.input<typeof Receipt>) {
  const to = directory + '/publication.json';
  await FileSystem.writeAsStringAsync(to + '.part', JSON.stringify(Receipt.parse(receipt)));
  await FileSystem.moveAsync({ from: to + '.part', to });
}

// Native has synced compact.img. For a disk-only commit this receipt itself is
// the durable decision. No Cherry rows or database token are involved.
export async function publishWorkspaceCompaction(directory: string, length: number) {
  await saveReceipt(directory, { compact: true, length });
  await confirm(directory, length, true);
}

async function confirm(directory: string, length: number, compact?: boolean) {
  if (compact) {
    const from = directory + '/compact.img';
    const to = directory + '/project.img';
    // A kill between the image rename and the cursor update leaves just the latter to do.
    const staged = await FileSystem.getInfoAsync(from);
    if (staged.exists) {
      if (staged.isDirectory || staged.size !== length)
        throw new Error('Incomplete Linux checkpoint');
      await FileSystem.moveAsync({ from, to });
    }
    const info = await FileSystem.getInfoAsync(to);
    if (!info.exists || info.size !== length) throw new Error('Incomplete Linux checkpoint');
  }
  const marker = directory + '/committed';
  const from = marker + '.part';
  await FileSystem.writeAsStringAsync(from, String(length));
  // Expo may remove the destination before moving. The receipt stays until both steps finish.
  await FileSystem.moveAsync({ from, to: marker });
  await FileSystem.deleteAsync(directory + '/publication.json', { idempotent: true });
}

/** Under the same writer, before opening the disk even for an unlinked run or tool extension. */
export async function recoverWorkspacePublication(directory: string) {
  const uri = directory + '/publication.json';
  if (!(await FileSystem.getInfoAsync(uri)).exists) return;
  const parsed = safeParseJson(await FileSystem.readAsStringAsync(uri));
  const receipt = Receipt.parse(parsed.ok ? parsed.value : null);
  if (!('token' in receipt) || (await fileLibraryService.hasWorkspacePublication(receipt.token))) {
    await confirm(directory, receipt.length, receipt.compact);
  } else {
    if (receipt.compact)
      await FileSystem.deleteAsync(directory + '/compact.img', { idempotent: true });
    const rows = await fileEntryService.findAvailableByIds(receipt.files.map((file) => file.id));
    const retained = new Set(rows.map((row) => row.id));
    for (const file of receipt.files) if (!retained.has(file.id)) deleteInternalFile(file);
    await FileSystem.deleteAsync(uri, { idempotent: true });
  }
}

type StagedFile = { path: string; uri: string; size: number };

/** Snapshot metadata only. No stat, base64 or content read for untouched project files. */
export async function openWorkspaceFiles(folderId: string, signal: AbortSignal) {
  const tree = await fileLibraryService.workspaceTree(folderId, signal);
  const entries: {
    path: string;
    size?: number;
    revision?: number;
    mode?: number;
    target?: string;
  }[] = [];
  const sources: string[] = [];
  for (const path of [...tree.folders.keys()].sort((a, b) => a.length - b.length)) {
    if (!path) continue;
    entries.push({ path, ...tree.attributes.get(path) });
    sources.push('');
  }
  for (const [path, entry] of tree.files) {
    entries.push({
      path,
      ...tree.attributes.get(path),
      size: entry.size,
      revision: entry.updatedAt,
    });
    sources.push(managedFileForEntry(entry).uri);
  }

  async function publish(
    directories: string[],
    files: StagedFile[],
    batch?: { edits: WorkspaceEdit[]; directory: string; length: number; compactSlot?: number },
  ) {
    const token = batch ? createOrderedUuid() : undefined;
    const candidates = files.map(({ path }) => ({
      id: createOrderedUuid(),
      filename: path.split('/').at(-1)!,
    }));
    const compact = batch?.compactSlot !== undefined;
    if (batch) {
      await saveReceipt(batch.directory, {
        token: token!,
        length: batch.length,
        files: candidates,
        compact,
      });
      if (compact)
        await FileSystem.moveAsync({
          from: batch.directory + '/exchange/' + batch.compactSlot,
          to: batch.directory + '/compact.img',
        });
    }
    let saved;

    const writes: { path: string; entry: Awaited<ReturnType<typeof writeInternalFile>> }[] = [];
    try {
      for (const [index, { path, size, uri }] of files.entries()) {
        signal.throwIfAborted();
        const { id, filename: name } = candidates[index]!;
        const ext = filenameExtension(name);
        const mediaType =
          tree.files.get(path)?.mediaType ??
          (isImageFileExtension(ext)
            ? imageMediaTypeFromExtension(ext)
            : generatedTextMediaType(name));
        const entry = await writeInternalFile(
          { source: 'workspace', id, uri, name, mediaType, provenance: 'generated' },
          signal,
        );
        writes.push({ path, entry });
        if (entry.size !== size) throw new Error('Incomplete project write');
      }
      saved = await fileLibraryService.publishWorkspace(
        tree,
        directories,
        writes,
        signal,
        batch?.edits,
        token,
      );
    } catch (error) {
      // A rejection alone cannot distinguish a failed transaction from a lost acknowledgement.
      // Recover coupled writes from the durable token before the next command.
      if (batch) throw error;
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
    if (batch) await confirm(batch.directory, batch.length, compact);
    return saved;
  }
  return { entries, sources, publish };
}
