import {
  builtInToolsWithPromptRole,
  isDelegatableBuiltInCapability,
} from '@/shared/data/builtInTools/catalog';
import type { AgentMode, AgentToolApprovalMode } from '@/shared/data/types/agent';
import { applyToolApprovalMode } from '@/shared/utils/agentToolApproval';

import type { RuntimeCapabilities, RuntimeModelPreflight, RuntimeWebTools } from '../runtime';
import { ASK_USER_QUESTION_TOOL_NAME } from '../tools/askUserQuestion';
import { RUN_JS_TOOL_NAME } from '../tools/runJs';
import type { TurnPlan, TurnScope } from './turnPreparation';

type ToolScope = Pick<TurnScope, 'delegated' | 'readOnlyTools'>;
type ToolCatalog = Pick<TurnPlan, 'tools' | 'pluginGuides' | 'mcpNamespaces'>;

export function resolveTurnToolPolicy(
  mode: AgentMode,
  capabilities: RuntimeCapabilities,
  model: RuntimeModelPreflight,
  scope: ToolScope,
) {
  const supportsTools = capabilities.tools && model.supportsTools;
  const canUseStandardTools = mode === 'standard' && supportsTools;
  return {
    canUseStandardTools,
    canUseMinimalWebTools: mode === 'minimal' && supportsTools,
    canUseSkills: canUseStandardTools && (!scope.readOnlyTools || scope.delegated === true),
    canUseSubagents: canUseStandardTools && !scope.readOnlyTools && !scope.delegated,
  };
}

export function selectTurnTools(
  { tools: candidates, pluginGuides, mcpNamespaces }: ToolCatalog,
  mode: AgentToolApprovalMode,
  scope: ToolScope,
): ToolCatalog {
  // Apply approval before filtering reads. In auto mode the model asks in its reply.
  let tools = candidates.flatMap((tool) => {
    const { ref } = tool;
    if (
      mode === 'auto' &&
      ref.source === 'builtin' &&
      ref.capabilityId === ASK_USER_QUESTION_TOOL_NAME
    ) {
      return [];
    }
    const approval = applyToolApprovalMode(tool.approval, mode, tool.autoApprovalEligible);
    return [approval === tool.approval ? tool : { ...tool, approval }];
  });
  if (scope.delegated) {
    tools = tools.filter(
      (tool) =>
        tool.ref.source !== 'builtin' || isDelegatableBuiltInCapability(tool.ref.capabilityId),
    );
  }
  if (scope.readOnlyTools && scope.delegated) {
    // Delegates keep pure computation and guides for the servers they can still read.
    tools = tools.filter(
      (tool) =>
        tool.effect === 'read' ||
        (tool.ref.source === 'builtin' && tool.ref.capabilityId === RUN_JS_TOOL_NAME),
    );
    const survivingMcpServers = new Set(
      tools.flatMap((tool) => (tool.ref.source === 'mcp' ? [tool.ref.serverId] : [])),
    );
    pluginGuides = pluginGuides.filter((guide) => survivingMcpServers.has(guide.serverId));
    mcpNamespaces = mcpNamespaces.filter((namespace) =>
      survivingMcpServers.has(namespace.serverId),
    );
  } else if (scope.readOnlyTools) {
    // Parallel answers keep connected reads with their approval mode. Built-in reads
    // requiring consent (e.g. location) and single-model SSH tools stay out.
    tools = tools.filter(
      (tool) =>
        tool.effect === 'read' &&
        (tool.ref.source !== 'builtin' ||
          (tool.approval === 'auto' &&
            !tool.ref.capabilityId.startsWith('ssh_') &&
            tool.ref.capabilityId !== 'session_list' &&
            tool.ref.capabilityId !== 'workspace_get')),
    );
  }
  return { tools, pluginGuides, mcpNamespaces };
}

const resourceTools = new Set([
  ...builtInToolsWithPromptRole('managedFile'),
  'read_file',
  'search_file_content',
  'transcribe_audio',
  'mini_app_read',
  'list_skill_files',
  'read_skill_file',
  RUN_JS_TOOL_NAME,
]);

// Discovery changes presentation only. Explicit grants and direct tools that
// collect a user's input are independent of the resource context.
export function deferResourceTools(tools: ToolCatalog['tools']) {
  return tools.map((tool) =>
    tool.ref.source === 'builtin' &&
    tool.deferred === undefined &&
    tool.approval !== 'deny' &&
    resourceTools.has(tool.ref.capabilityId)
      ? { ...tool, deferred: true }
      : tool,
  );
}

// Model-native web access is independent of function calling.
export function resolveTurnWebTools(mode: AgentMode, webTools: RuntimeWebTools | undefined) {
  if (!webTools || mode !== 'pure') return webTools;
  return {
    modelTools: webTools.modelTools,
    clientSearchAvailable: false,
    clientFetchAvailable: false,
  };
}
