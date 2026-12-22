import { BUILT_IN_SKILLS, type BuiltInSkillName } from '@cherrystudio/mobile-skills';

import type { BuiltInSkillOffer } from '@/backend/services/skill';
import type { AgentInputPart } from '@/shared/contracts/agent';
import { OFFICE_AUTHORING_TOOL_NAMES } from '@/shared/data/types/builtInToolNames';

import type { RuntimeTool } from '../runtime';
import { MINI_APP_PACK_TOOL_NAME } from '../tools/miniAppPackTool';
import { WRITE_FILE_TOOL_NAME } from '../tools/writeFileTool';

type BuiltInRuntimeTool = RuntimeTool & {
  readonly ref: Extract<RuntimeTool['ref'], { source: 'builtin' }>;
};

function isEnabledBuiltInTool(tool: RuntimeTool): tool is BuiltInRuntimeTool {
  return tool.ref.source === 'builtin' && tool.approval !== 'deny';
}

type BuiltInSkillOfferRule = {
  readonly suggestOn: (tool: BuiltInRuntimeTool) => boolean;
  readonly advertiseOn?: (tool: BuiltInRuntimeTool) => boolean;
  readonly matchesInput?: (parts: readonly AgentInputPart[]) => boolean;
  readonly purpose: string;
};

// write_file is always visible. A format mention in this request only makes an
// optional suggestion discoverable. The model still has to check the deliverable.
function mentionsHtml(parts: readonly AgentInputPart[]) {
  return parts.some(
    (part) =>
      part.type === 'text' &&
      /(?:^|[^a-z0-9</])html5?(?![a-z0-9])|\.htm(?![a-z0-9])/i.test(
        part.text.replace(/```[\s\S]*?(?:```|$)|https?:\/\/\S+/gi, ' '),
      ),
  );
}

const BUILT_IN_SKILL_OFFERS = {
  'cherry-office': {
    suggestOn: (tool) =>
      Boolean(tool.deferred && OFFICE_AUTHORING_TOOL_NAMES.has(tool.ref.capabilityId)),
    purpose: 'an Office file.',
  },
  'cherry-html': {
    suggestOn: (tool) => tool.ref.capabilityId === WRITE_FILE_TOOL_NAME,
    matchesInput: mentionsHtml,
    purpose:
      'an explicitly requested standalone HTML file. Skip chat cards, code examples and explanations, or HTML used only as input.',
  },
  'cherry-miniapp': {
    suggestOn: (tool) => tool.ref.capabilityId === MINI_APP_PACK_TOOL_NAME,
    advertiseOn: (tool) => tool.ref.capabilityId === WRITE_FILE_TOOL_NAME,
    purpose:
      'an installable Cherry Studio MiniApp (.miniapp) package after the user explicitly asks for or chooses a MiniApp.',
  },
} as const satisfies Record<BuiltInSkillName, BuiltInSkillOfferRule>;

export function canSuggestBuiltInSkill(tool: RuntimeTool, name: BuiltInSkillName): boolean {
  return isEnabledBuiltInTool(tool) && BUILT_IN_SKILL_OFFERS[name].suggestOn(tool);
}

export function matchesBuiltInSkillInput(
  name: BuiltInSkillName,
  parts: readonly AgentInputPart[],
): boolean {
  const rule: BuiltInSkillOfferRule = BUILT_IN_SKILL_OFFERS[name];
  return rule.matchesInput?.(parts) ?? true;
}

export function withBuiltInSkillOffer(
  tools: readonly RuntimeTool[],
  offer: BuiltInSkillOffer,
): RuntimeTool[] {
  const rule: BuiltInSkillOfferRule = BUILT_IN_SKILL_OFFERS[offer.name];
  const personal = offer.checkLibrary
    ? ' Check list_installed_skills with include_descriptions first. Respect manual, disabled and unbound choices.'
    : '';
  const guidance = `Consider the optional ${BUILT_IN_SKILLS[offer.name].title} Skill only when creating or substantially redesigning ${rule.purpose} Prefer matching personal Skills.${personal} Only if none fits, load_skill with skill_id "${offer.id}" can offer it once. Do not ask separately. Skip reads, small edits and declined offers.`;
  return tools.map((tool) => {
    if (!isEnabledBuiltInTool(tool)) return tool;
    const canAdvertise = rule.suggestOn(tool) || (rule.advertiseOn?.(tool) ?? false);
    return canAdvertise ? { ...tool, description: `${tool.description} ${guidance}` } : tool;
  });
}
