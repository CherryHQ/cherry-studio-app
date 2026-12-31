import { z } from 'zod';

import type { PluginGuideSnapshot } from '@/backend/services/builtInMcp';
import type { WorkspaceConnection } from '@/backend/services/runtimePlugins';
import { safeParseJson } from '@/shared/utils/safeParseJson';

import type { RuntimeTool, RuntimeToolCall, RuntimeToolResult } from '../../runtime';

export type GithubConnection = (
  serverId: string,
  binding: string,
  repository: string,
  push: boolean,
) => WorkspaceConnection;

export const connectionSchema = z.strictObject({
  name: z
    .string()
    .min(1)
    .describe(
      'Only with run. For GitHub Git commands use git:owner/repo (clone/fetch) or push:owner/repo (push). Otherwise use one available built-in plugin_id:tool_name or selected ssh_* tool, e.g. github:get_me or ssh_execute.',
    ),
  input: z
    .string()
    .optional()
    .describe(
      'For a plugin or SSH tool, JSON object arguments as a string. Read its JSON result once with wget -qO- "$CHERRY_URL". Omit for Git. Never include credentials.',
    ),
});

type ConnectionInput = z.infer<typeof connectionSchema>;
const toolInput = z.record(z.string(), z.json());
const ssh = new Set([
  'ssh_execute',
  'ssh_read_file',
  'ssh_write_file',
  'ssh_list_files',
  'ssh_download_file',
  'ssh_upload_file',
]);

// Populate only after turn policy and required workflows have been applied. The map belongs
// to this turn, not to the resident VM or the system capability service.
export function bindWorkspaceTargets(
  targets: Map<string, RuntimeTool>,
  tools: readonly RuntimeTool[],
  guides: readonly PluginGuideSnapshot[],
) {
  const workspace = tools.find(
    (tool) =>
      tool.ref.source === 'builtin' &&
      tool.ref.capabilityId === 'run_workspace' &&
      tool.connectionTarget,
  );
  if (!workspace) return tools;
  const plugins = new Map(guides.map((guide) => [guide.serverId, guide.pluginId]));
  const settings = new Set<string>();
  for (const tool of tools) {
    if (
      tool.approval === 'deny' ||
      (workspace.approval === 'auto' && tool.approval !== 'auto') ||
      tool.requiresApproval ||
      tool.checkTurnAccess ||
      !tool.executionSettingsKey
    )
      continue;
    const { ref } = tool;
    if (ref.source === 'mcp') {
      const id = plugins.get(ref.serverId);
      if (!id) continue;
      targets.set(id + ':' + ref.rawToolName, tool);
      settings.add(JSON.stringify([id, ref.serverId, tool.executionSettingsKey]));
    } else if (ssh.has(ref.capabilityId) && tool.approval === 'auto') {
      targets.set(ref.capabilityId, tool);
      settings.add(tool.executionSettingsKey);
    }
  }
  if (!settings.size) return tools;
  return tools.map((tool) =>
    tool === workspace
      ? {
          ...tool,
          executionSettingsKey: JSON.stringify([
            tool.executionSettingsKey,
            ...Array.from(settings).sort(),
          ]),
        }
      : tool,
  );
}

function gitTarget(name: string) {
  const match = /^(git|push):([a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+)$/.exec(name);
  if (!match || /\/\.{1,2}$/.test(name)) return;
  return { repository: match[2], push: match[1] === 'push' };
}

export function findWorkspaceTarget(targets: ReadonlyMap<string, RuntimeTool>, name: string) {
  const git = gitTarget(name);
  return targets.get(git ? (git.push ? 'github:push_files' : 'github:get_file_contents') : name);
}

export function connectWorkspace(
  connection: ConnectionInput,
  target: RuntimeTool,
  call: RuntimeToolCall,
  github: GithubConnection | undefined,
  artifacts: RuntimeToolResult['artifacts'],
): WorkspaceConnection | undefined {
  const git = gitTarget(connection.name);
  if (git) {
    if (
      connection.input !== undefined ||
      target.ref.source !== 'mcp' ||
      !target.executionSettingsKey
    )
      return;
    return github?.(target.ref.serverId, target.executionSettingsKey, git.repository, git.push);
  }
  const json = safeParseJson(connection.input ?? '{}');
  if (!json.ok) return;
  const args = toolInput.safeParse(json.value);
  if (!args.success) return;
  let used = false;
  return {
    mode: 'tool',
    async request(method, path, body, signal) {
      // Never execute arguments supplied by the root guest. The exact request was visible
      // at the normal workspace approval, and cannot be replayed by a subprocess.
      if (used || method !== 'GET' || path !== '/call' || body.length)
        return { status: 403, type: 'text/plain', body: new Uint8Array() };
      used = true;
      signal.throwIfAborted();
      const result = await target.execute({
        input: args.data,
        turnId: call.turnId,
        toolCallId: call.toolCallId,
        signal,
      });
      artifacts.push(...result.artifacts);
      signal.throwIfAborted();
      return {
        status: 200,
        type: 'application/json',
        body: new TextEncoder().encode(JSON.stringify(result.value)),
      };
    },
  };
}
