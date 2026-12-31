import * as FileSystem from 'expo-file-system/legacy';
import { z } from 'zod';

import type { WorkspaceEdit } from '@/backend/services/file/workspace';
import type { FileAttachmentFact } from '@/shared/contracts/fileAttachment';
import { RuntimePluginError, type RuntimeSelection } from '@/shared/contracts/runtimePlugins';
import { safeParseJson } from '@/shared/utils/safeParseJson';
import { sha256HexOfText } from '@/shared/utils/sha256';

import { RuntimePluginPinSchema } from '../catalog';
import type { WorkspaceConnection } from '../device';

const Selection = z.strictObject({
  catalog: z.string().regex(/^[0-9a-f]{64}$/),
  plugins: RuntimePluginPinSchema.array().min(1),
});

// The npm and pip shortcuts take registry package names. Use a Linux command for other sources.
const npmPackage = /^(?:@[\w.-]+\/)?[\w][\w.-]*(?:@[~^<>=*\w.+| -]+)?$/;
const pipPackage =
  /^[a-z\d][\w.-]*(?:\[[\w.,-]+\])?(?:(?:===|==|!=|~=|<=|>=|<|>)[\w.*!+-]+(?:,(?:===|==|!=|~=|<=|>=|<|>)[\w.*!+-]+)*)?$/i;
export const ProjectJob = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('run'),
    argv: z
      .array(z.string().refine((value) => !value.includes('\0')))
      .min(1)
      .refine((args) => !!args[0]),
  }),
  z
    .strictObject({
      kind: z.literal('install'),
      manager: z.enum(['npm', 'pip']),
      packages: z.array(z.string()).min(1),
    })
    .refine(({ manager, packages }) =>
      packages.every((name) => (manager === 'npm' ? npmPackage : pipPackage).test(name)),
    ),
]);

export type ProjectJob = z.infer<typeof ProjectJob>;
export type ProjectResult = {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  published?: {
    directories: string[];
    edits?: WorkspaceEdit[];
    files: {
      path: string;
      fileEntryId: string;
      revision: number;
      size: number;
      mediaType: string;
    }[];
  };
};
export interface ProjectRunner {
  /** Device support only. Does not read a project or start Linux. */
  supported?(): boolean;
  sharedLinux?(): boolean;
  projectFiles?(): boolean;
  connections?(): boolean;
  available(signal: AbortSignal): Promise<boolean>;
  execute(
    folderId: string | null,
    job: ProjectJob,
    signal: AbortSignal,
    attachments?: readonly FileAttachmentFact[],
    connection?: WorkspaceConnection,
  ): Promise<ProjectResult>;
}

async function read(uri: string) {
  if (!(await FileSystem.getInfoAsync(uri)).exists) return null;
  const parsed = safeParseJson(await FileSystem.readAsStringAsync(uri));
  const selection = parsed.ok && Selection.safeParse(parsed.value);
  if (!selection || !selection.success) throw new RuntimePluginError('invalid');
  return selection.data;
}

/** Called under the installer's single writer. Expo move removes its destination before renaming. */
export function createProjectBindings(root: string, builtIn: RuntimeSelection) {
  const active = root + '/active.json';
  const backup = root + '/previous.json';
  const environment = root + '/environment.json';
  const projects = root + '/projects';
  const keyPattern = /^[a-f0-9]{64}$/;
  const selectionPath = (project: string) => `${projects}/${project}/selection.json`;

  // Adopt the selected folder's original Linux disk, or the only old disk, without moving
  // user data. Independent ext4 journals cannot be concatenated or safely merged.
  async function firstDisk(folderKey: string | null) {
    if (folderKey && (await FileSystem.getInfoAsync(selectionPath(folderKey))).exists)
      return folderKey;
    if ((await FileSystem.getInfoAsync(projects)).exists) {
      const existing = (await FileSystem.readDirectoryAsync(projects)).filter((key) =>
        keyPattern.test(key),
      );
      if (
        existing.length === 1 &&
        (await FileSystem.getInfoAsync(selectionPath(existing[0]!))).exists
      )
        return existing[0]!;
    }
    return sha256HexOfText('cherry.shared-linux');
  }

  async function resolve(folderId: string | null, shared: boolean) {
    const folderKey = folderId ? sha256HexOfText(folderId) : null;
    let project = folderKey;
    let attach = false;
    if (shared) {
      if ((await FileSystem.getInfoAsync(environment)).exists) {
        const key = safeParseJson(await FileSystem.readAsStringAsync(environment));
        if (!key.ok || typeof key.value !== 'string' || !keyPattern.test(key.value))
          throw new RuntimePluginError('invalid');
        project = key.value;
      } else {
        project = await firstDisk(folderKey);
        attach = true;
      }
    }
    if (!project) throw new RuntimePluginError('invalid');
    const pinned = await read(selectionPath(project));
    if (shared && !attach && !pinned) throw new RuntimePluginError('not-ready');
    return { project, selection: pinned ?? (await current()), pinned: !!pinned, attach };
  }
  const current = async () =>
    (await read(active)) ?? (await read(backup)) ?? Selection.parse(builtIn);
  async function write(to: string, selection: RuntimeSelection | string, signal: AbortSignal) {
    const from = to + '.part';
    await FileSystem.writeAsStringAsync(from, JSON.stringify(selection));
    signal.throwIfAborted();
    await FileSystem.moveAsync({ from, to });
  }

  return {
    current,
    async select(selection: RuntimeSelection, signal: AbortSignal) {
      const prior = await read(active);
      if (prior) await write(backup, prior, signal);
      await write(active, selection, signal);
    },
    resolve,
    // The base pin must never be replaced. This receipt records only additions already
    // committed in the project journal. A lost receipt can repeat offline apk add, not a user job.
    tools: (project: string) => read(`${root}/projects/${project}/tools.json`),
    recordTools: (project: string, selection: RuntimeSelection, signal: AbortSignal) =>
      write(`${root}/projects/${project}/tools.json`, selection, signal),
    async bind(
      { project, pinned, selection, attach }: Awaited<ReturnType<typeof resolve>>,
      signal: AbortSignal,
    ) {
      if (!pinned) {
        await FileSystem.makeDirectoryAsync(`${projects}/${project}`, { intermediates: true });
        await write(selectionPath(project), selection, signal);
      }
      if (attach) await write(environment, project, signal);
    },
  };
}
