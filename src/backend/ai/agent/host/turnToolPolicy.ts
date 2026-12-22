import type { AgentInputPart } from '@/shared/contracts/agent';
import type { AgentMode, AgentToolApprovalMode } from '@/shared/data/types/agent';
import { isDelegatableBuiltInCapability } from '@/shared/data/types/builtInTool';
import { applyToolApprovalMode } from '@/shared/utils/agentToolApproval';

import type { RuntimeCapabilities, RuntimeModelPreflight, RuntimeWebTools } from '../runtime';
import { ASK_USER_QUESTION_TOOL_NAME } from '../tools/askUserQuestionTool';
import { RUN_JS_TOOL_NAME } from '../tools/runJsTool';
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
          (tool.approval === 'auto' && !tool.ref.capabilityId.startsWith('ssh_'))),
    );
  }
  return { tools, pluginGuides, mcpNamespaces };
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

// Explicit browser requests can use the existing on-demand catalog in reverse:
// offer the browser immediately and discover unrelated tools only if needed.
export function prioritizeBrowserTools(
  tools: ToolCatalog['tools'],
  parts: readonly AgentInputPart[],
) {
  if (
    !tools.some(
      ({ ref, approval }) =>
        ref.source === 'builtin' && ref.capabilityId === 'browser_open' && approval !== 'deny',
    )
  )
    return tools;
  if (!parts.every((part) => part.type === 'text')) return tools;
  const requested = parts.some((part) =>
    /\bbrowser_(?:open|use|capture)\b/.test(
      part.text.replace(/```[\s\S]*?(?:```|$)|https?:\/\/\S+/gi, ' '),
    ),
  );
  if (!requested) return tools;
  return tools.map((tool) => {
    if (tool.ref.source !== 'builtin' || tool.approval === 'deny') return tool;
    const name = tool.ref.capabilityId;
    if (name === ASK_USER_QUESTION_TOOL_NAME || name === RUN_JS_TOOL_NAME) return tool;
    const deferred =
      name !== 'browser_open' && name !== 'browser_use' && name !== 'browser_capture';
    return tool.deferred === deferred ? tool : { ...tool, deferred };
  });
}
