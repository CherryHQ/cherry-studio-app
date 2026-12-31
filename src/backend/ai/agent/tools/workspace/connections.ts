import { z } from 'zod';

import type { GithubGitAccess, PluginGuideSnapshot } from '@/backend/services/builtInMcp';
import type { WorkspaceConnection } from '@/backend/services/runtimePlugins';
import { normalizeAiErrorSource } from '@/backend/utils/normalizeAiError';
import { safeParseJson } from '@/shared/utils/safeParseJson';

import type { RuntimeTool, RuntimeToolCall, RuntimeToolResult } from '../../runtime';

export type GithubConnection = (
  serverId: string,
  binding: string,
  repository: string,
  access: GithubGitAccess,
) => WorkspaceConnection;

export const connectionSchema = z.strictObject({
  name: z
    .string()
    .min(1)
    .describe(
      'Only with run. Use one enabled built-in plugin tool as plugin_id:tool_name, e.g. github:get_me. For GitHub Git commands use git:owner/repo (clone/fetch) or push:owner/repo (push).',
    ),
  input: z
    .string()
    .optional()
    .describe(
      'For a plugin tool, pass JSON object arguments as a string. Read its JSON result once with wget -qO- "$CHERRY_URL". Omit for Git. Never include credentials.',
    ),
});

type ConnectionInput = z.infer<typeof connectionSchema>;
const toolInput = z.record(z.string(), z.json());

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
  if (!workspace) return;
  const plugins = new Map(guides.map((guide) => [guide.serverId, guide.pluginId]));
  for (const tool of tools) {
    const { ref } = tool;
    if (
      ref.source !== 'mcp' ||
      tool.approval === 'deny' ||
      (workspace.approval === 'auto' && tool.approval !== 'auto') ||
      tool.requiresApproval ||
      tool.checkTurnAccess ||
      !tool.executionSettingsKey
    )
      continue;
    const id = plugins.get(ref.serverId);
    if (!id) continue;
    targets.set(id + ':' + ref.rawToolName, tool);
  }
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

export type PluginOutput = Pick<RuntimeToolResult, 'artifacts' | 'failure'>;

export function connectWorkspace(
  connection: ConnectionInput,
  targets: ReadonlyMap<string, RuntimeTool>,
  call: RuntimeToolCall,
  github: GithubConnection | undefined,
  output: PluginOutput,
): WorkspaceConnection | undefined {
  const target = findWorkspaceTarget(targets, connection.name);
  if (target?.ref.source !== 'mcp' || !target.executionSettingsKey) return;
  const git = gitTarget(connection.name);
  if (git) {
    if (connection.input !== undefined) return;
    const read = targets.get('github:get_file_contents');
    return github?.(target.ref.serverId, target.executionSettingsKey, git.repository, {
      push: git.push,
      read:
        read?.ref.source === 'mcp' &&
        read.ref.serverId === target.ref.serverId &&
        read.executionSettingsKey === target.executionSettingsKey,
    });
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
      let result;
      try {
        result = await target.execute({
          input: args.data,
          turnId: call.turnId,
          toolCallId: call.toolCallId,
          signal,
        });
      } catch (cause) {
        signal.throwIfAborted();
        // A script can ignore the HTTP failure. Keep the outcome with the app's tool result.
        const { code, retryable } = normalizeAiErrorSource(cause);
        const message =
          code === 'mcp_tool_write_outcome_unknown'
            ? 'The plugin write outcome is unknown. Check the service before retrying.'
            : 'The plugin call failed. Check the operation and connection in Cherry.';
        output.failure = { scope: 'call', error: { code, retryable, message, origin: 'tool' } };
        throw cause;
      }
      output.artifacts.push(...result.artifacts);
      signal.throwIfAborted();
      return {
        status: 200,
        type: 'application/json',
        body: new TextEncoder().encode(JSON.stringify(result.value)),
      };
    },
  };
}
