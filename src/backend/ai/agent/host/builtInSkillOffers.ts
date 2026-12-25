import { BUILT_IN_SKILLS, type BuiltInSkillName } from '@cherrystudio/mobile-skills';

import type { BuiltInSkillOffer } from '@/backend/services/skills';
import type { AgentInputPart } from '@/shared/contracts/agent';
import { OFFICE_AUTHORING_TOOL_NAMES } from '@/shared/data/builtInTools/names';

import type { RuntimeTool } from '../runtime';
import { WRITE_FILE_TOOL_NAME } from '../tools/file/write';
import { MINI_APP_PACK_TOOL_NAME } from '../tools/miniApp/pack';

type BuiltInRuntimeTool = RuntimeTool & {
  readonly ref: Extract<RuntimeTool['ref'], { source: 'builtin' }>;
};

function isEnabledBuiltInTool(tool: RuntimeTool): tool is BuiltInRuntimeTool {
  return tool.ref.source === 'builtin' && tool.approval !== 'deny';
}

type BuiltInSkillOfferRule = {
  readonly suggestOn: (tool: BuiltInRuntimeTool) => boolean;
  readonly matchesInput?: (parts: readonly AgentInputPart[]) => boolean;
  readonly purpose: string;
};

const STANDALONE_HTML_ENGLISH_PATTERN = /(?:^|[^a-z0-9</])html5?(?![a-z0-9])|\.htm(?![a-z0-9])/i;
const STANDALONE_HTML_ZH_PATTERN =
  /(?:(?:创建|生成|制作|编写|(?:保存|导出|做|写)(?:为|成)|保存|导出)|(?:写|做)一?[个份页张])(?:(?!(?:从|把|将|(?:(?:这|那|该|此)[个份页张]?|原|当前|上述|关于|针对)(?:独立网页|单页网页|单文件网页|离线网页|网页文件)))[^。！？!?\n]){0,16}(?:独立网页|单页网页|单文件网页|离线网页|网页文件)(?!\s*(?:的|里|中|内|上|转[成为换]|[成为]\s*(?:(?:pdf|docx?|pptx?|xlsx?|csv|tsv|txt|json|jsonl|md|markdown|png|jpe?g|webp|svg|zip|mp3|wav|mp4)(?![a-z0-9])|图片|表格|文档|幻灯片|文本|压缩包|纯文本)|(?:使用|操作|功能)?(?:说明|指南|手册|教程|文档)|摘要|总结|分析|截图))/i;

// write_file is always visible. A format mention in this request only makes an
// optional suggestion discoverable. The model still has to check the deliverable.
function mentionsHtml(parts: readonly AgentInputPart[]) {
  return parts.some((part) => {
    if (part.type !== 'text') return false;
    const text = part.text.replace(/```[\s\S]*?(?:```|$)|https?:\/\/\S+/gi, ' ');
    return STANDALONE_HTML_ENGLISH_PATTERN.test(text) || STANDALONE_HTML_ZH_PATTERN.test(text);
  });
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
    suggestOn: (tool) =>
      Boolean(tool.deferred && tool.ref.capabilityId === MINI_APP_PACK_TOOL_NAME),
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
  return tools.map((tool) =>
    isEnabledBuiltInTool(tool) && rule.suggestOn(tool)
      ? { ...tool, description: `${tool.description} ${guidance}` }
      : tool,
  );
}
