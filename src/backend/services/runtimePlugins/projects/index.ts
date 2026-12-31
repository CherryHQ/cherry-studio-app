import * as FileSystem from 'expo-file-system/legacy';
import { z } from 'zod';

import { RuntimePluginError, type RuntimeSelection } from '@/shared/contracts/runtimePlugins';
import { safeParseJson } from '@/shared/utils/safeParseJson';

import { RuntimePluginPinSchema } from '../catalog';

const Selection = z.strictObject({
  catalog: z.string().regex(/^[0-9a-f]{64}$/),
  plugins: RuntimePluginPinSchema.array().min(1),
});

// The app offers registry package names with optional versions. Source URLs, local paths and
// installer options are not dependency names. Only a separate approved install can use the network.
const npmPackage = /^(?:@[\w.-]+\/)?[\w][\w.-]*(?:@[~^<>=*\w.+| -]+)?$/;
const pipPackage =
  /^[a-z\d][\w.-]*(?:\[[\w.,-]+\])?(?:(?:===|==|!=|~=|<=|>=|<|>)[\w.*!+-]+(?:,(?:===|==|!=|~=|<=|>=|<|>)[\w.*!+-]+)*)?$/i;
export const ProjectJob = z.discriminatedUnion('kind', [
  z
    .strictObject({
      kind: z.literal('run'),
      workspace: z.enum(['read', 'write']).optional(),
      root: z.boolean().optional(),
      argv: z
        .array(z.string().refine((value) => !value.includes('\0')))
        .min(1)
        .refine((args) => !!args[0]),
      files: z.array(z.strictObject({ name: z.string().min(1), text: z.string() })),
    })
    .refine((job) => (job.workspace ? !job.files.length : !job.root)),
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
  supportsProjectMount?(): boolean;
  available(signal: AbortSignal): Promise<boolean>;
  execute(folderId: string, job: ProjectJob, signal: AbortSignal): Promise<ProjectResult>;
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
  const current = async () =>
    (await read(active)) ?? (await read(backup)) ?? Selection.parse(builtIn);
  async function write(to: string, selection: RuntimeSelection, signal: AbortSignal) {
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
    async resolve(project: string) {
      const pinned = await read(`${root}/projects/${project}/selection.json`);
      const selection = pinned ?? (await current());
      return { selection, pinned: !!pinned };
    },
    // The base pin must never be replaced. This receipt records only additions already
    // committed in the project journal. A lost receipt can repeat offline apk add, not a user job.
    tools: (project: string) => read(`${root}/projects/${project}/tools.json`),
    recordTools: (project: string, selection: RuntimeSelection, signal: AbortSignal) =>
      write(`${root}/projects/${project}/tools.json`, selection, signal),
    async bind(project: string, selection: RuntimeSelection, signal: AbortSignal) {
      const directory = `${root}/projects/${project}`;
      await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
      await write(directory + '/selection.json', selection, signal);
    },
  };
}
