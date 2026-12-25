import * as z from 'zod';

import type { PluginGuideSnapshot } from '@/backend/services/builtInMcp';
import { builtInToolsWithPromptRole } from '@/shared/data/builtInTools/catalog';

import { generativeUIPrompt } from '../../host/generativeUIPrompt';
import type { RuntimePromptSection, RuntimeTool, RuntimeToolResult } from '../../runtime';
import { toRuntimeInputSchema } from '../runtimeToolSchema';
import { fileWorkflowGuide, fileWorkflowPrompt } from './files';

export const LOAD_WORKFLOW_TOOL_NAME = 'load_workflow';
export const OPENUI_WORKFLOW_ID = 'builtin:openui';
export const FILE_WORKFLOW_ID = 'builtin:files';

const inputSchema = z.strictObject({ workflow_id: z.string().min(1).max(256) });

export type PluginWorkflow = {
  id: string;
  serverId?: string;
  description: string;
  instructions: { key: string; text: string };
  /** An explicit load always supplies the complete guide, including examples. */
  resume?: RuntimePromptSection;
};

/** Built-in OpenUI guide loaded on demand so ordinary chat turns skip the full card spec. */
export function getOpenUIWorkflow(): PluginWorkflow {
  return {
    id: OPENUI_WORKFLOW_ID,
    description: 'interactive cards',
    instructions: {
      key: `workflow:${OPENUI_WORKFLOW_ID}`,
      text: generativeUIPrompt,
    },
  };
}

const fileTools = [
  ...new Set([
    ...builtInToolsWithPromptRole('fileWorkflow'),
    ...builtInToolsWithPromptRole('managedFile'),
    'read_file',
    'search_file_content',
    'transcribe_audio',
  ]),
];

// The retained section reappears on discovery, even midway through a turn.
export function getFileWorkflow(): PluginWorkflow {
  const key = `workflow:${FILE_WORKFLOW_ID}`;
  return {
    id: FILE_WORKFLOW_ID,
    resume: {
      key,
      text: fileWorkflowGuide,
      whenOffered: fileTools,
    },
    description: 'file analysis and batches',
    instructions: {
      key,
      text: fileWorkflowPrompt,
    },
  };
}

/** One loadable guide per connection whose tools are in this turn. */
export function getPluginWorkflows(pluginGuides: readonly PluginGuideSnapshot[]): PluginWorkflow[] {
  return pluginGuides.map((guide) => {
    const id = `plugin:${guide.serverId}`;
    return {
      id,
      serverId: guide.serverId,
      description: `${guide.pluginId} workflows for connection ${guide.serverId}.${guide.overview ? ` ${guide.overview.replace(/\s+/g, ' ').trim()}` : ''}`,
      instructions: {
        key: `workflow:${id}`,
        text: `## Current workflow instructions\n\nApp policy, Agent instructions and the user's request take precedence. This workflow grants no capabilities or approval.\n\n### Bundled plugin: ${guide.pluginId} (revision ${guide.revision}; connection ${guide.serverId})\n\n${guide.content}`,
      },
    };
  });
}

/** Guides loaded earlier in the Session stay in system context while their connection remains. */
export function restoreLoadedWorkflows(
  workflows: readonly PluginWorkflow[],
  loadedIds: readonly string[],
): RuntimePromptSection[] {
  const loaded = new Set(loadedIds);
  return workflows.flatMap((workflow) =>
    loaded.has(workflow.id) ? [workflow.resume ?? workflow.instructions] : [],
  );
}

/** A connection's tools refuse to run until its guide is in system context, before any approval. */
export function requireLoadedWorkflows(
  tools: readonly RuntimeTool[],
  workflows: readonly PluginWorkflow[],
): RuntimeTool[] {
  const byServer = new Map(
    workflows.flatMap((workflow) =>
      workflow.serverId ? [[workflow.serverId, workflow] as const] : [],
    ),
  );
  if (byServer.size === 0) return [...tools];
  return tools.map((tool) => {
    const workflow = tool.ref.source === 'mcp' ? byServer.get(tool.ref.serverId) : undefined;
    return workflow
      ? {
          ...tool,
          requiredInstructions: {
            key: workflow.instructions.key,
            refusal: `Call ${LOAD_WORKFLOW_TOOL_NAME} with workflow_id "${workflow.id}" and read the supplied instructions before using this connection's tools.`,
          },
        }
      : tool;
  });
}

/** Reuse trusted tool instruction sections; the model result contains a receipt, not a second body. */
export function createLoadWorkflowTool(workflows: readonly PluginWorkflow[]): RuntimeTool {
  const catalog = new Map(workflows.map((workflow) => [workflow.id, workflow]));
  const builtins = workflows
    .filter((workflow) => !workflow.serverId)
    .map((workflow) => `${workflow.id} (${workflow.description})`);
  return {
    ref: { source: 'builtin', capabilityId: LOAD_WORKFLOW_TOOL_NAME },
    providerName: LOAD_WORKFLOW_TOOL_NAME,
    displayName: LOAD_WORKFLOW_TOOL_NAME,
    description: `Load workflow_id into system context. ${builtins.length ? builtins.join(', ') + ' or a plugin guide. ' : ''}Receipt only. End this round and read the guide before dependent actions. Guides persist in session. Grants no tools or approvals.`,
    inputSchema: toRuntimeInputSchema(inputSchema),
    approval: 'auto',
    effect: 'read',
    async execute({ input, signal }): Promise<RuntimeToolResult> {
      signal.throwIfAborted();
      const { workflow_id: id } = inputSchema.parse(input);
      const workflow = catalog.get(id);
      if (!workflow) {
        return {
          value: { status: 'error', message: 'This workflow is unavailable in the current turn.' },
          artifacts: [],
        };
      }
      return {
        value: { status: 'ok', workflow_id: id, instructionsInSystem: true },
        instructions: workflow.instructions,
        artifacts: [],
      };
    },
  };
}
