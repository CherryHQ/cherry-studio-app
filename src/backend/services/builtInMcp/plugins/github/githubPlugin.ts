import * as z from 'zod';

import { PluginError } from '@/shared/contracts/plugins';

import type { PluginAuthorizationDefinition, PluginDefinition } from '../../pluginDefinition';
import { createOfficialMcpClient } from '../../transport/createOfficialMcpClient';
import { GithubAuthorizationRuntime } from './GithubAuthorizationRuntime';
import { GithubTokenCredentialSchema, GithubUserCredentialSchema } from './githubCredentials';
import { getGithubApplication } from './githubOauth';
import { githubGuide } from './guide';

const githubUserMethod: PluginAuthorizationDefinition = {
  id: 'github_user',
  kind: 'interactive',
  interaction: 'callback',
  stages: ['user', 'account'],
  createRuntime: (store, diagnostics) => new GithubAuthorizationRuntime(store, diagnostics),
  createRequestAuthorization: (tools) => ({
    apply(credential, { headers }) {
      const parsed = GithubUserCredentialSchema.safeParse(credential);
      if (!parsed.success || parsed.data.rejected)
        throw new PluginError('authorization', 'The GitHub authorization is unavailable.');
      headers.set('Authorization', `Bearer ${parsed.data.tokens.accessToken}`);
      headers.set('X-MCP-Tools', Object.keys(tools).join(','));
    },
  }),
};

export const githubPlugin: PluginDefinition = {
  serverName: 'GitHub',
  guide: githubGuide,
  catalog: {
    id: 'github',
    icon: 'github',
    links: {
      // Pre-fills the fine-grained token form: name, expiry and the permissions the tools use.
      credentials:
        'https://github.com/settings/personal-access-tokens/new?name=Cherry%20Studio&description=Cherry%20Studio%20plugin&expires_in=366&contents=write&issues=write&pull_requests=write&actions=read',
      website: 'https://github.com',
      authorizationManagement: 'https://github.com/settings/applications',
      privacy:
        'https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement',
    },
  },
  tools: {
    get_me: 'read',
    search_repositories: 'read',
    search_code: 'read',
    search_issues: 'read',
    search_pull_requests: 'read',
    get_file_contents: 'read',
    list_branches: 'read',
    list_commits: 'read',
    get_commit: 'read',
    list_tags: 'read',
    get_tag: 'read',
    list_releases: 'read',
    get_latest_release: 'read',
    get_release_by_tag: 'read',
    actions_list: 'read',
    actions_get: 'read',
    get_job_logs: 'read',
    list_pull_requests: 'read',
    issue_read: 'read',
    pull_request_read: 'read',
    issue_write: 'write',
    add_issue_comment: 'write',
    create_pull_request: 'write',
    create_branch: 'write',
    create_repository: 'write',
    push_files: 'write',
    update_pull_request: 'write',
    update_pull_request_branch: 'write',
    merge_pull_request: 'write',
    pull_request_review_write: 'write',
    add_comment_to_pending_review: 'write',
  },
  authMethods: [
    ...(getGithubApplication() ? [githubUserMethod] : []),
    {
      id: 'personal_token',
      kind: 'credentials',
      requiresDisconnect: true,
      fields: [{ id: 'token', secret: true, maxLength: 4096, pattern: '^\\S+$' }],
      encodeCredentials: (fields) => ({ version: 1, token: fields.token }),
      createRequestAuthorization: (tools) => ({
        apply(credential, { headers }) {
          const parsed = GithubTokenCredentialSchema.safeParse(credential);
          if (!parsed.success)
            throw new PluginError('authorization', 'The GitHub credential is invalid.');
          const { token } = parsed.data;
          headers.set('Authorization', `Bearer ${token}`);
          headers.set('X-MCP-Tools', Object.keys(tools).join(','));
        },
      }),
    },
  ],
  createClient(context) {
    return createOfficialMcpClient(context, {
      url: 'https://api.githubcopilot.com/mcp/',
    });
  },
  validation: {
    tool: 'get_me',
    args: {},
    accountLabel: (result) => z.object({ login: z.string().min(1).max(100) }).parse(result).login,
  },
};
