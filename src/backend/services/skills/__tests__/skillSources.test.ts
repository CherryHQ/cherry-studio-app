import { HttpError, type HttpClient } from '@/backend/services/http';

import { SKILL_FILE_MAX_BYTES } from '../skillPackage';
import { createGithubSkillSource } from '../skillSources';

jest.mock('@/backend/services/http', () => ({
  createHttpClient: jest.fn(),
  ...jest.requireActual('@/backend/services/http'),
}));

const SHA = 'a'.repeat(40);
const URL = 'https://github.com/owner/repo/blob/main/skills/notes/SKILL.md';

function serving(entry: string) {
  const client = {
    request: async ({ path }: { path: string }) => ({
      data: path.includes('/commits/') ? { sha: SHA } : new TextEncoder().encode(entry).buffer,
    }),
  } as unknown as HttpClient;
  return createGithubSkillSource({ api: client, raw: client });
}

describe('GitHub Skill source', () => {
  it('reads candidate metadata from the YAML frontmatter', async () => {
    const source = serving('---\nname: "notes"\ndescription: >-\n  Take\n  notes\n---\nname: body');
    await expect(source.resolveUrl(URL)).resolves.toMatchObject({
      name: 'notes',
      description: 'Take notes',
      source: { registry: 'github', locator: 'github:owner/repo/skills/notes', revision: SHA },
    });
  });

  it('still lists a package whose frontmatter is invalid, named after its directory', async () => {
    const source = serving('---\nname: [other\n---\nBody');
    await expect(source.resolveUrl(URL)).resolves.toMatchObject({
      name: 'notes',
      description: 'Skill from owner/repo',
    });
  });
  it('preserves the file path and configured byte limit when GitHub stops a download', async () => {
    const api = { request: async () => ({ data: { sha: SHA } }) } as unknown as HttpClient;
    const raw = {
      request: jest.fn().mockRejectedValue(
        new HttpError('Response too large', {
          kind: 'invalid_response',
          code: 'RESPONSE_TOO_LARGE',
        }),
      ),
    };
    const source = createGithubSkillSource({ api, raw: raw as unknown as HttpClient });
    await expect(source.resolveUrl(URL)).rejects.toMatchObject({
      code: 'package-too-large',
      details: { subject: 'skills/notes/SKILL.md', limit: SKILL_FILE_MAX_BYTES, unit: 'bytes' },
    });
    expect(raw.request).toHaveBeenCalledWith(
      expect.objectContaining({
        maxResponseBytes: SKILL_FILE_MAX_BYTES,
      }),
    );
  });
});
