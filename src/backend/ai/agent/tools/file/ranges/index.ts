import { File, FileMode } from 'expo-file-system';
import * as z from 'zod';

import { archiveDirectory, extractMember, readArchive } from '@/backend/services/file/archive';
import { FileOperationError } from '@/backend/services/file/errors';
import { scanLines } from '@/backend/services/file/ranges';
import { FileEntryIdSchema, filenameExtension } from '@/shared/data/types/file';
import { imageMediaTypeFromExtension, isImageFileExtension } from '@/shared/utils/imageFileTypes';

import { type FileAccess, fileOperation, publishFile, withBytes } from '../operation';

const selection = {
  file_entry_id: FileEntryIdSchema,
  start_line: z.int().positive().optional(),
  query: z.string().min(1).max(256).optional(),
  limit: z.int().min(1).max(50).optional(),
};
const member = z.string().min(1).max(512);

const scanSchema = z.strictObject({ ...selection, tail: z.boolean().optional() });
const archiveSchema = z.strictObject({
  ...selection,
  path: member.optional(),
  prefix: member.optional(),
  offset: z.int().nonnegative().optional(),
});
const extractSchema = z.strictObject({ file_entry_id: FileEntryIdSchema, path: member });

// Offsets only. Read authority and the managed revision are resolved afresh on every call.
const indexes = new Map<string, { line: number; offset: number }[]>();

export function createFileRangeTools(access: FileAccess) {
  return [
    fileOperation(
      'scan_text',
      'Scan text',
      'Read large UTF-8 files by 1-based line or tail, or count matching lines from start_line using a literal query. Tail searches only the last limit lines and numbers them relative to that window. Returns byte offsets, clipped snippets and nextLine. Max 1 MiB per line.',
      scanSchema,
      async (input, signal) =>
        withBytes(access, input.file_entry_id, async (source, file) => {
          const key = `${file.fileEntryId}:${file.revision}:${file.size}`;
          const index = file.revision === undefined ? [] : (indexes.get(key) ?? []);
          const result = await scanLines(source, input, signal, index);
          if (file.revision !== undefined && index.length) {
            indexes.delete(key);
            indexes.set(key, index);
            if (indexes.size > 4) indexes.delete(indexes.keys().next().value!);
          }
          return { value: { status: 'read', ...result }, artifacts: [] };
        }),
    ),
    fileOperation(
      'read_archive',
      'Read archive',
      'List a ZIP directory, optionally by prefix. Supply an exact path for a text preview or a literal query for matching line counts and samples. Follow nextOffset for remaining members. Report skipped files. For members above 5 MiB use extract_archive then scan_text.',
      archiveSchema,
      async (input, signal) =>
        withBytes(access, input.file_entry_id, async (source) => {
          if ((input.path && (input.offset || input.prefix)) || (!input.path && input.start_line))
            throw new FileOperationError(
              'Use start_line within a path, offset and prefix across members.',
            );
          const result = await readArchive(source, input, signal);
          return { value: { status: 'read', ...result }, artifacts: [] };
        }),
      ({ path, query }) => !path && !query,
    ),
    fileOperation(
      'extract_archive',
      'Extract archive member',
      'Copy one exact ZIP member to a new managed file after integrity verification. Use read_archive first. Never executes files or creates directories.',
      extractSchema,
      async (input, signal) => {
        const name = input.path.split('/').at(-1)!;
        const ext = filenameExtension(name);
        const type = isImageFileExtension(ext)
          ? imageMediaTypeFromExtension(ext)
          : 'application/octet-stream';
        return publishFile(
          access,
          name,
          type,
          signal,
          (uri) =>
            withBytes(access, input.file_entry_id, async (source) => {
              const directory = archiveDirectory(source);
              const entry = directory.entries.find((e) => e.name === input.path);
              if (!entry) throw new FileOperationError('Member not found.');
              const out = new File(uri);
              out.create();
              const handle = out.open(FileMode.WriteOnly);
              try {
                await extractMember(source, directory, entry, signal, (chunk) =>
                  handle.writeBytesSync(chunk),
                );
              } finally {
                handle.close();
              }
              if (out.size !== entry.size) throw new FileOperationError('Incomplete extraction.');
            }),
          'imported',
        );
      },
    ),
  ];
}
