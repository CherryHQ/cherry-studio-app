import { z } from 'zod';

import type { ProjectRunner } from '@/backend/services/runtimePlugins';
import { RuntimePluginError } from '@/shared/contracts/runtimePlugins';

import type { ManagedFileFact } from '../../resources/managedFileResolver';
import type { RuntimeTool, RuntimeToolResult } from '../../runtime';
import { toRuntimeInputSchema } from '../runtimeToolSchema';
import type { WorkspaceFileAccess } from '../workspaceFileAccess';
import {
  connectWorkspace,
  connectionSchema,
  findWorkspaceTarget,
  type GithubConnection,
} from './connections';

const schema = z.strictObject({
  action: z.enum(['run', 'npm', 'pip']),
  args: z
    .array(z.string())
    .min(1)
    .describe(
      'For run, the program and literal arguments. For npm or pip, batch all known compatible dependencies for that manager in one call, one package spec per item (e.g. ["is-number@7", "yocto-queue"]).',
    ),
});

const connectedSchema = schema.extend({ connection: connectionSchema.optional() });

function error(code: string): RuntimeToolResult {
  return { value: { status: 'error', code }, artifacts: [] };
}

export function createWorkspaceTool(
  projects: ProjectRunner,
  access: Pick<WorkspaceFileAccess, 'folderId'> & {
    library: Pick<WorkspaceFileAccess['library'], 'folder'>;
  },
  agentId?: string,
  workspaceName?: string,
  inputFiles?: ReadonlyMap<string, ManagedFileFact>,
  targets?: ReadonlyMap<string, RuntimeTool>,
  github?: GithubConnection,
): RuntimeTool {
  const { folderId } = access;
  const shared = projects.sharedLinux?.() === true;
  const connections = shared && targets && projects.connections?.() ? targets : undefined;
  function parse(input: unknown): ReturnType<typeof connectedSchema.safeParse> {
    if (!connections) return schema.safeParse(input);
    return connectedSchema.safeParse(input);
  }
  const mounted = shared && !!folderId;
  const projectFiles = shared && projects.projectFiles?.() === true;
  const cwd = mounted ? '/workspace' : '/data/project';
  const attachments = projectFiles && inputFiles ? [...inputFiles.values()] : [];
  return {
    ref: { source: 'builtin', capabilityId: 'run_workspace' },
    providerName: 'run_workspace',
    executionContext: {
      location: 'local',
      scope: mounted ? 'project' : shared ? 'shared' : 'isolated',
      workingDirectory: cwd,
    },
    deferred: !mounted,
    // An approval from a read-only or explicitly imported mount cannot authorize this contract.
    executionSettingsKey: JSON.stringify([
      folderId,
      shared,
      projectFiles ? 'linked-project' : 'direct-project',
    ]),
    displayName: 'Run in workspace',
    description: shared
      ? `On-device Alpine Linux with root and network access. Commands start in ${cwd}. Use relative paths and sh -c for scripts. System changes persist across chats and folders. Group dependencies into one npm or pip call per manager instead of installing packages one by one. ` +
        (connections
          ? 'Use connection for an enabled Cherry plugin, GitHub Git or the selected SSH server. Load the plugin workflow first. Keep credentials in Cherry and avoid separate CLI logins. '
          : '') +
        (attachments.length
          ? 'Read this message’s files from /attachments (read-only). List it to see exact names. '
          : '') +
        (mounted && projectFiles
          ? 'Run node or python3 here without cd or venv activation. npm and pip actions install named packages for this project. For package.json, lockfiles or existing node_modules, run npm install or npm ci here. '
          : 'npm and pip actions install in /data/project. ') +
        (mounted
          ? 'Read and write the linked Cherry folder directly, including nested and binary files. Exit 0 saves changes together. ' +
            (projectFiles
              ? 'Moves keep file history. Deletions go to Trash. '
              : 'Existing Cherry files cannot be deleted or moved. ') +
            'Use published.files[].fileEntryId for file tools or mini_app_pack.'
          : 'No Cherry folder is mounted. Downloads persist across chats. Ask to link a folder only for tasks that need project files.')
      : 'Run offline in the persistent /data/project of this older Linux environment. This version cannot mount Cherry files. Only npm and pip actions go online.',
    inputSchema: toRuntimeInputSchema(connections ? connectedSchema : schema),
    ...(connections
      ? {
          connectionTarget(input) {
            const parsed = connectedSchema.safeParse(input);
            if (parsed.success && parsed.data.connection)
              return findWorkspaceTarget(connections, parsed.data.connection.name);
          },
        }
      : {}),
    effect: 'write',
    approval: 'ask',
    sessionApproval(input) {
      const parsed = parse(input);
      if (!parsed.success || parsed.data.connection) return;
      return JSON.stringify([agentId, parsed.data.action]);
    },
    approvalInput(input) {
      const parsed = parse(input);
      if (!parsed.success) return input;
      const run = parsed.data.action === 'run';
      const connection = parsed.data.connection;
      const target = connection && connections && findWorkspaceTarget(connections, connection.name);
      return {
        ...parsed.data,
        ...(target ? { destination: target.displayName } : {}),
        ...(mounted && run ? { projectMounted: true } : {}),
        ...(mounted && workspaceName && (run || projectFiles)
          ? { projectName: workspaceName }
          : {}),
        ...(run && attachments.length ? { attachments: attachments.map(({ name }) => name) } : {}),
      };
    },
    async execute(call): Promise<RuntimeToolResult> {
      const { input, signal } = call;
      const parsed = parse(input);
      if (!parsed.success || (!folderId && !shared)) return error('invalid_input');
      const { action, args } = parsed.data;
      signal.throwIfAborted();
      if (folderId) {
        const folder = await access.library.folder(folderId);
        if (!folder || folder.deletedAt !== null) return error('workspace_unavailable');
      }
      const artifacts: RuntimeToolResult['artifacts'] = [];
      const request = parsed.data.connection;
      const target = request && connections && findWorkspaceTarget(connections, request.name);
      const connection =
        action === 'run' && target && request
          ? connectWorkspace(request, target, call, github, artifacts)
          : undefined;
      if (request && !connection)
        return {
          value: {
            status: 'error',
            code: 'connection_unavailable',
            message:
              'No command ran. Check the selected SSH server or connected plugin, its enabled tools and the requested arguments in Cherry. Never ask for credentials or run a separate login.',
          },
          artifacts: [],
        };
      let result;
      const job =
        action === 'run'
          ? { kind: 'run' as const, argv: args }
          : { kind: 'install' as const, manager: action, packages: [...new Set(args)] };
      try {
        result = connection
          ? await projects.execute(folderId, job, signal, attachments, connection)
          : await projects.execute(
              folderId,
              job,
              signal,
              ...(action === 'run' && attachments.length ? ([attachments] as const) : []),
            );
      } catch (cause) {
        signal.throwIfAborted();
        if (!(cause instanceof RuntimePluginError)) throw cause;
        if (cause.code === 'project-dependencies' && mounted && action === 'npm')
          return {
            value: {
              status: 'error',
              code: cause.code,
              message:
                'The linked project already owns node_modules. No packages were installed. Use the run action with npm install in /workspace to update the project directly. Do not retry the npm shortcut.',
            },
            artifacts: [],
          };
        if (cause.code === 'conflict' && mounted && action === 'run')
          return {
            value: {
              status: 'error',
              code: 'conflict',
              message:
                'The project changed. No Cherry files were published. Inspect current files before deciding how to proceed. Do not replay the command automatically.',
            },
            artifacts: [],
          };
        if (cause.code === 'failed')
          return {
            value: {
              status: 'error',
              code: cause.code,
              message:
                'The phone could not complete the Linux operation. Check the environment and current files before retrying. Do not replay automatically.',
            },
            artifacts: [],
          };
        return error(cause.code);
      }
      signal.throwIfAborted();
      return {
        value: {
          ...result,
          ...(mounted && projectFiles && action !== 'run' && result.exitCode === 0
            ? { nextRun: { cwd, program: action === 'npm' ? 'node' : 'python3' } }
            : {}),
        },
        artifacts: [
          ...artifacts,
          ...(result.published?.files
            .filter(({ path }) => !path.split('/').includes('.git'))
            .map<RuntimeToolResult['artifacts'][number]>(({ fileEntryId, mediaType, path }) => ({
              ref: { kind: 'managed-file', fileEntryId },
              mediaType,
              name: path.split('/').at(-1)!,
              kind: 'created',
            })) ?? []),
        ],
      };
    },
  };
}
