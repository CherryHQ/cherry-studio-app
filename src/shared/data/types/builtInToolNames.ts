// Names shared by the tool catalog, the runtime and message renderers.
export const AVATAR_PACK_TOOL_NAME = 'avatar_pack';
export const GENERATE_IMAGE_TOOL_NAME = 'generate_image';
export const WEB_FETCH_TOOL_NAME = 'web_fetch';
export const WEB_SEARCH_TOOL_NAME = 'web_search';
export const OFFICE_AUTHORING_TOOL_NAMES: ReadonlySet<string> = new Set([
  'create_document',
  'create_workbook',
  'create_presentation',
  'run_office_script',
]);
