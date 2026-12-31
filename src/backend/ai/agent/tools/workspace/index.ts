import { z } from 'zod';

import { decodeManagedUtf8 } from '@/backend/services/file/text';
import type { ProjectRunner } from '@/backend/services/runtimePlugins';
import {
  RuntimePluginError,
  canRememberWorkspaceApproval,
} from '@/shared/contracts/runtimePlugins';
import { FileEntryIdSchema, SafeNameSchema } from '@/shared/data/types/file';
import { MAX_TEXT_ATTACHMENT_BYTES } from '@/shared/utils/fileAttachmentPolicy';

import type { ManagedFileResolver } from '../../resources/managedFileResolver';
import type { RuntimeTool, RuntimeToolResult } from '../../runtime';
import { toRuntimeInputSchema } from '../runtimeToolSchema';
import type { WorkspaceFileAccess } from '../workspaceFileAccess';

const schema = z.strictObject({
  action: z.enum(['run', 'npm', 'pip']),
  args: z
    .array(z.string())
    .min(1)
    .describe(
      'Program and literal arguments for run, or registry package names with optional versions for npm or pip.',
    ),
  inputs: z
    .array(
      z.strictObject({
        name: SafeNameSchema.describe('Single filename in /workspace.'),
        file_entry_id: FileEntryIdSchema,
        revision: z.int().nonnegative(),
      }),
    )
    .optional(),
  output: z
    .strictObject({
      filename: z.string().min(1),
      base_file_entry_id: FileEntryIdSchema.optional(),
      base_revision: z.int().nonnegative().optional(),
    })
    .optional()
    .describe(
      'Save successful stdout to this workspace path. To replace a file include both base fields from read_file.',
    ),
});

const standaloneSchema = schema.pick({ action: true, args: true });
const projectSchema = schema.extend({
  workspace: z
    .enum(['read', 'write', 'private'])
    .optional()
    .describe(
      'run defaults to read. The working directory is /data/project. Read the linked folder at /workspace. Use write to work in /workspace and publish on success. Use private to omit the mount.',
    ),
  inputs: schema.shape.inputs.describe(
    'Optional individual UTF-8 imports instead of the linked project. Omit for project files. Only for run without workspace.',
  ),
});

// Only exact argv probes are recognized. Run the bundled applet directly, never through a shell or PATH.
function isSystemProbe(input: unknown) {
  if (!canRememberWorkspaceApproval(input) || input.action !== 'run') return false;
  const { args } = input;
  const [name, flag] = args;
  if (args.length === 1)
    return name === 'pwd' || name === 'id' || name === 'uname' || name === 'ls';
  if (args.length !== 2) return false;
  return (
    (name === 'uname' && (flag === '-a' || flag === '-m' || flag === '-r')) ||
    (name === 'ls' && (flag === '-l' || flag === '-a' || flag === '-la'))
  );
}

function error(code: string): RuntimeToolResult {
  return { value: { status: 'error', code }, artifacts: [] };
}

export function createWorkspaceTool(
  projects: ProjectRunner,
  access: Pick<WorkspaceFileAccess, 'folderId' | 'resolveRead'> & {
    library: Pick<WorkspaceFileAccess['library'], 'folder'>;
  },
  files: Pick<ManagedFileResolver, 'resolveAvailable' | 'readAsBytes'>,
  writer: Pick<RuntimeTool, 'execute'>,
  agentId?: string,
): RuntimeTool {
  const shared = projects.sharedLinux?.() === true;
  const projectAccess = shared && !!access.folderId;
  // Once the guest can replace system binaries, argv alone cannot establish a trusted probe.
  const trustedProbe = (input: unknown) => !shared && isSystemProbe(input);
  return {
    ref: { source: 'builtin', capabilityId: 'run_workspace' },
    providerName: 'run_workspace',
    deferred: true,
    executionSettingsKey: shared
      ? JSON.stringify([access.folderId, 'shared-linux-v1'])
      : (access.folderId ?? undefined),
    displayName: 'Run in workspace',
    description: shared
      ? 'Run as root inside Linux with network access through the phone. Downloads, system changes and installed packages persist across chats and folders. npm and pip can run package scripts. ' +
        (projectAccess
          ? 'Read project files directly at /workspace. Use workspace=write for changes. Existing Cherry files cannot be deleted or moved.'
          : 'No Cherry folder is mounted.')
      : 'Run an offline Linux program as a regular user in /data/project. This private folder and installed packages persist across turns. Only the listed UTF-8 files are visible from Cherry, read-only at /workspace/<name>. Use npm or pip for a separate online package installation that can execute package scripts. Never retry interrupted operations automatically.',
    inputSchema: toRuntimeInputSchema(
      projectAccess ? projectSchema : shared ? standaloneSchema : schema,
    ),
    effect: 'write',
    approval: 'ask',
    checkTurnAccess: (input) => (trustedProbe(input) ? 'granted' : undefined),
    sessionApproval(input) {
      if (!canRememberWorkspaceApproval(input) || (!shared && !access.folderId)) return undefined;
      const { action } = input;
      const readsProject = projectAccess && action === 'run' && input.workspace !== 'private';
      return { key: JSON.stringify([agentId, action, readsProject]), explicit: action !== 'run' };
    },
    requiresApproval: (input) => !canRememberWorkspaceApproval(input),
    async execute(call): Promise<RuntimeToolResult> {
      const { signal } = call;
      const parsed = projectSchema.safeParse(call.input);
      if (!parsed.success || (!access.folderId && !shared)) return error('invalid_input');
      const { action, args, inputs = [], output, workspace } = parsed.data;
      if (
        (!access.folderId && (inputs.length || output)) ||
        (!projectAccess && workspace) ||
        (action !== 'run' && (workspace || inputs.length || output)) ||
        (inputs.length && workspace) ||
        (workspace === 'write' && output)
      )
        return error('invalid_input');
      const mount =
        projectAccess && !inputs.length && workspace !== 'private'
          ? (workspace ?? 'read')
          : undefined;
      if (
        output &&
        (output.base_revision === undefined) !== (output.base_file_entry_id === undefined)
      )
        return error('invalid_output');
      if (new Set(inputs.map((x) => x.name)).size !== inputs.length)
        return error('duplicate_input');
      const mounted: { name: string; text: string }[] = [];
      let remaining = MAX_TEXT_ATTACHMENT_BYTES;
      for (const input of inputs) {
        signal.throwIfAborted();
        const id = await access.resolveRead({ file_entry_id: input.file_entry_id });
        const file = (await files.resolveAvailable([id])).get(id);
        if (!file || file.revision !== input.revision) return error('read_current_version');
        if (file.size > remaining) return error('input_too_large');
        const bytes = await files.readAsBytes(file, signal);
        if (!bytes || bytes.length > remaining) return error('input_unavailable');
        remaining -= bytes.length;
        const decoded = decodeManagedUtf8(bytes, MAX_TEXT_ATTACHMENT_BYTES);
        mounted.push({ name: input.name, text: (decoded.hasBom ? '\uFEFF' : '') + decoded.text });
      }
      if (access.folderId) {
        const folder = await access.library.folder(access.folderId);
        if (!folder || folder.deletedAt !== null) return error('workspace_unavailable');
      }
      let result;
      try {
        result = await projects.execute(
          access.folderId,
          action === 'run'
            ? {
                kind: 'run',
                ...(mount ? { workspace: mount } : {}),
                argv: trustedProbe(call.input) ? ['/bin/busybox', ...args] : args,
                files: mounted,
              }
            : { kind: 'install', manager: action, packages: args },
          signal,
        );
      } catch (cause) {
        signal.throwIfAborted();
        if (cause instanceof RuntimePluginError) {
          if (cause.code === 'conflict' && mount === 'write')
            return {
              value: {
                status: 'error',
                code: 'conflict',
                message:
                  'The project changed. No Cherry files were published. Inspect current files before deciding how to proceed. Do not replay the command automatically.',
              },
              artifacts: [],
            };
          return error(cause.code);
        }
        throw cause;
      }
      signal.throwIfAborted();
      if (!output || result.exitCode !== 0)
        return {
          value: { ...result },
          artifacts:
            result.published?.files.map(({ fileEntryId, mediaType, path }) => ({
              ref: { kind: 'managed-file', fileEntryId },
              mediaType,
              name: path.split('/').at(-1)!,
              kind: 'created',
            })) ?? [],
        };
      // Reuse write_file so destination authorization, version conflicts, provenance, draft
      // tracking and artifact receipts are identical to an explicit workspace write.
      const saved = await writer.execute({
        ...call,
        input: {
          ...output,
          exact_filename: true,
          mode: output.base_file_entry_id ? 'overwrite' : 'create',
          content: result.stdout,
        },
      });
      return { ...saved, value: { exitCode: 0, stderr: result.stderr, output: saved.value } };
    },
  };
}
