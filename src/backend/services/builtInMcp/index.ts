export { createGithubGitConnection } from './transport/githubGit';
export { createBuiltInMcpClient } from './transport/createBuiltInMcpClient';
export { createPluginsModule } from './createPluginsModule';
export {
  getBuiltInPluginCatalog,
  getBuiltInMcpToolEffect,
  isBuiltInMcpToolAllowed,
  resolveBuiltInPluginGuides,
} from './registry';
export type { PluginGuideSnapshot } from './pluginGuide';
export { PluginAuthorizationManager } from './authorization/PluginAuthorizationManager';
export type { PluginClient, PluginToolCatalog } from './pluginDefinition';
