import { expandSpawnNames } from './mentions';
import type { SwarmContextMode, SwarmTemplateId } from './types';

export type SwarmTemplateWorkerPlan = {
  readonly baseName: string;
  readonly roleLabelKey: string;
  readonly briefTemplate: string;
  readonly contextMode: SwarmContextMode;
  readonly n?: number;
  readonly tasks?: readonly string[];
};

export type SwarmTemplate = {
  readonly id: SwarmTemplateId;
  readonly titleKey: string;
  readonly descriptionKey: string;
  readonly badgeKey: string;
  readonly workers: readonly SwarmTemplateWorkerPlan[];
};

export const SWARM_TEMPLATES: readonly SwarmTemplate[] = [
  {
    id: 'deep-research-synthesis',
    titleKey: 'chat.swarm.template.deepResearch.title',
    descriptionKey: 'chat.swarm.template.deepResearch.description',
    badgeKey: 'chat.swarm.template.deepResearch.badge',
    workers: [
      {
        baseName: 'researcher',
        roleLabelKey: 'chat.swarm.role.researcher',
        briefTemplate:
          'Investigate your assigned angle thoroughly using available tools, cite concrete evidence, and post findings to @coordinator with [done].',
        contextMode: 'fresh',
        tasks: ['Primary sources & facts', 'Counterarguments & risks', 'Practical examples'],
      },
      {
        baseName: 'synthesizer',
        roleLabelKey: 'chat.swarm.role.synthesizer',
        briefTemplate:
          'Review board findings from @researcher, resolve contradictions, and deliver a structured executive synthesis to @coordinator with [done].',
        contextMode: 'fresh',
      },
    ],
  },
  {
    id: 'red-blue-review',
    titleKey: 'chat.swarm.template.redBlue.title',
    descriptionKey: 'chat.swarm.template.redBlue.description',
    badgeKey: 'chat.swarm.template.redBlue.badge',
    workers: [
      {
        baseName: 'builder',
        roleLabelKey: 'chat.swarm.role.builder',
        briefTemplate:
          'Draft the complete, actionable solution or artifact for the goal, then hand off to @reviewer and @coordinator with [done].',
        contextMode: 'fork',
      },
      {
        baseName: 'reviewer',
        roleLabelKey: 'chat.swarm.role.reviewer',
        briefTemplate:
          'Adversarially critique the proposal from @builder for defects, blind spots, and edge cases, then report high-confidence findings to @coordinator with [done].',
        contextMode: 'fresh',
      },
    ],
  },
  {
    id: 'parallel-blind-opinions',
    titleKey: 'chat.swarm.template.blindOpinions.title',
    descriptionKey: 'chat.swarm.template.blindOpinions.description',
    badgeKey: 'chat.swarm.template.blindOpinions.badge',
    workers: [
      {
        baseName: 'analyst',
        roleLabelKey: 'chat.swarm.role.analyst',
        briefTemplate:
          'Form an independent assessment from scratch without reading peers first, state key tradeoffs and confidence, and post to @coordinator with [done].',
        contextMode: 'fresh',
        n: 3,
      },
    ],
  },
] as const;

export function getSwarmTemplate(templateId: SwarmTemplateId): SwarmTemplate {
  const template = SWARM_TEMPLATES.find((item) => item.id === templateId);
  if (!template) {
    throw new Error(`Unknown swarm template: ${templateId}`);
  }
  return template;
}

export type SwarmLaunchPreviewWorker = {
  readonly name: string;
  readonly roleLabelKey: string;
  readonly contextMode: SwarmContextMode;
  readonly sliceTarget?: string;
  readonly brief: string;
};

export type SwarmLaunchDraft = {
  readonly templateId: SwarmTemplateId;
  readonly goal: string;
  readonly workers: readonly SwarmLaunchPreviewWorker[];
};

export function buildSwarmLaunchDraft(templateId: SwarmTemplateId, goal: string): SwarmLaunchDraft {
  const template = getSwarmTemplate(templateId);
  const trimmedGoal = goal.trim();
  const workers: SwarmLaunchPreviewWorker[] = [];

  for (const plan of template.workers) {
    const expanded = expandSpawnNames(plan.baseName, { n: plan.n, tasks: plan.tasks });
    for (const item of expanded) {
      workers.push({
        name: item.name,
        roleLabelKey: plan.roleLabelKey,
        contextMode: plan.contextMode,
        ...(item.sliceTarget ? { sliceTarget: item.sliceTarget } : {}),
        brief: plan.briefTemplate,
      });
    }
  }

  return {
    templateId,
    goal: trimmedGoal,
    workers,
  };
}

/**
 * Formats a concise, structured prompt that instructs the Coordinator Agent to initialize
 * the chosen Swarm template via `swarm_create` and `swarm_spawn`, then synthesize the result.
 */
export function buildSwarmCoordinatorPrompt(draft: SwarmLaunchDraft): string {
  const rosterLines = draft.workers.map((worker) => {
    const slice = worker.sliceTarget ? ` — slice: ${worker.sliceTarget}` : '';
    return `- @${worker.name} (${worker.contextMode})${slice}: ${worker.brief}`;
  });

  return [
    `[Agent Swarm Request — template: ${draft.templateId}]`,
    `Goal: ${draft.goal}`,
    '',
    'Orchestrate this request as the Swarm Coordinator using your Swarm tools:',
    `1. Call \`swarm_create\` with a short title, the goal above, and templateId "${draft.templateId}".`,
    '2. Spawn the planned workers in parallel with `swarm_spawn`:',
    ...rosterLines,
    '3. Monitor findings via `swarm_status` / `swarm_post`, follow up by `@mention` if needed, then call `swarm_complete` with your final synthesis and present the complete answer to the user.',
  ].join('\n');
}

/**
 * Formats a follow-up continuation prompt when a conversation already has a persistent Swarm
 * and the user runs `/swarm <follow-up>` instead of creating a duplicate Swarm.
 */
export function buildSwarmContinuationPrompt(
  swarm: { readonly id: string; readonly title: string },
  followUpGoal: string,
): string {
  return [
    `[Agent Swarm Follow-Up — swarmId: ${swarm.id} (${swarm.title})]`,
    followUpGoal.trim(),
    '',
    `Continue this work inside the existing conversation Swarm \`${swarm.id}\` (do not create a second Swarm). Reuse waiting/done workers via \`swarm_post\` (\`@name\`) where helpful, or \`swarm_spawn\` new worker names for new work.`,
  ].join('\n');
}
