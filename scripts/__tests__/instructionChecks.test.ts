import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { buildAgentsSkillsGitignore, buildClaudeSkillsGitignore } from '../skillsCommon';

const temporaryRoots: string[] = [];
const tsx = require.resolve('tsx');

function writeFiles(root: string, files: Record<string, string>) {
  for (const [relativePath, content] of Object.entries(files)) {
    const file = join(root, relativePath);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
}

function createFixture(files: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'instruction-checks-'));
  temporaryRoots.push(root);
  writeFiles(root, {
    '.agents/skills/public-skills.txt': 'example\n',
    '.agents/skills/.gitignore': buildAgentsSkillsGitignore(['example']),
    '.claude/skills/.gitignore': buildClaudeSkillsGitignore(['example']),
    '.agents/skills/example/SKILL.md': '---\nname: example\ndescription: A fixture\n---\n',
    ...files,
  });
  symlinkSync('../../.agents/skills/example', join(root, '.claude/skills/example'));
  mkdirSync(join(root, 'scripts'));
  for (const file of ['skillsCommon.ts', 'skillsCheck.ts', 'checkDocLinks.ts']) {
    copyFileSync(join(__dirname, '..', file), join(root, 'scripts', file));
  }
  execFileSync('git', ['init', '--quiet', root]);
  execFileSync('git', ['add', '.'], { cwd: root });
  return root;
}

function runCheck(root: string, script: string) {
  const result = spawnSync(process.execPath, ['--import', tsx, join(root, 'scripts', script)], {
    cwd: root,
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  return { status: result.status, output: result.stdout + result.stderr };
}

afterAll(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('public skill entry points', () => {
  test('accepts an installed public skill with its generated symlink', () => {
    const root = createFixture();
    expect(runCheck(root, 'skillsCheck.ts')).toMatchObject({ status: 0 });
  });

  test('rejects a skill directory whose entry point was removed', () => {
    const root = createFixture();
    rmSync(join(root, '.agents/skills/example/SKILL.md'));
    expect(runCheck(root, 'skillsCheck.ts')).toEqual({
      status: 1,
      output: expect.stringContaining('example/SKILL.md is missing or not a file'),
    });
  });

  test('rejects an empty entry point', () => {
    const root = createFixture({ '.agents/skills/example/SKILL.md': ' \n' });
    expect(runCheck(root, 'skillsCheck.ts')).toEqual({
      status: 1,
      output: expect.stringContaining('example/SKILL.md is empty'),
    });
  });
});

describe('app source references', () => {
  test('reports the missing app file alongside a valid path on the same line', () => {
    const root = createFixture({
      'src/shared/current.ts': '',
      'docs/references/agent.md':
        '# Agent\nSee `src/shared/current.ts` and `src/backend/retired.ts`.\n',
    });
    const result = runCheck(root, 'checkDocLinks.ts');
    expect(result.status).toBe(1);
    expect(result.output).toContain('docs/references/agent.md:2');
    expect(result.output).toContain('src/backend/retired.ts');
    expect(result.output).not.toContain('src/shared/current.ts');
  });

  test('resolves app routes from the root and leaves examples outside the app alone', () => {
    const root = createFixture({
      'src/app/(tabs)/[id].tsx': '',
      'src/app/+native-intent.ts': '',
      'AGENTS.md': 'Use `src/app/(tabs)/[id].tsx`.\nSee `src/app/+native-intent.ts`.\n',
      'docs/guide.md':
        'Desktop uses `src/renderer/main.ts`. Inside the package see `src/types/aiSdk.ts`. Example `src/frontend/<page>.tsx`.\n',
      '.agents/skills/example/SKILL.md': 'Example: `src/backend/example.ts`.\n',
    });
    expect(runCheck(root, 'checkDocLinks.ts').status).toBe(0);
    rmSync(join(root, 'src/app/(tabs)/[id].tsx'));
    rmSync(join(root, 'src/app/+native-intent.ts'));
    const result = runCheck(root, 'checkDocLinks.ts');
    expect(result.status).toBe(1);
    expect(result.output).toContain('AGENTS.md:1');
    expect(result.output).toContain('AGENTS.md:2');
    expect(result.output).toContain('src/app/+native-intent.ts');
  });
});

describe('public skill reference links', () => {
  test('reports a required dependency missing from project skill usage rules', () => {
    const root = createFixture({
      '.agents/skills/README.md': '[Required diagnosis](diagnose/SKILL.md)\n',
    });
    expect(runCheck(root, 'checkDocLinks.ts')).toEqual({
      status: 1,
      output: expect.stringContaining('.agents/skills/README.md:1'),
    });
  });

  test.each([
    {
      name: 'allows the exact optional upstream reference',
      file: 'native-platform-setup.md',
      target: '../../upgrading-react-native/references/upgrading-react-native.md',
      status: 0,
    },
    {
      name: 'rejects another missing reference in the same upstream file',
      file: 'native-platform-setup.md',
      target: './missing.md',
      status: 1,
    },
    {
      name: 'rejects the optional target when referenced from another file',
      file: 'another-guide.md',
      target: '../../upgrading-react-native/references/upgrading-react-native.md',
      status: 1,
    },
  ])('$name', ({ file, target, status }) => {
    const root = createFixture({
      '.agents/skills/public-skills.txt': 'example\nreact-native-best-practices\n',
      [`.agents/skills/react-native-best-practices/references/${file}`]: `[Reference](${target})\n`,
    });
    const result = runCheck(root, 'checkDocLinks.ts');
    expect(result.status).toBe(status);
    if (status !== 0) {
      expect(result.output).toContain(
        `.agents/skills/react-native-best-practices/references/${file}:1`,
      );
    }
  });

  test('reports a missing linked dependency inside a public skill reference', () => {
    const root = createFixture({
      '.agents/skills/example/references/workflow.md': '[Required skill](../../missing/SKILL.md)\n',
    });
    expect(runCheck(root, 'checkDocLinks.ts')).toEqual({
      status: 1,
      output: expect.stringContaining('.agents/skills/example/references/workflow.md:1'),
    });
  });

  test('reports a required skill missing from a project guide', () => {
    const root = createFixture({
      'docs/guides/workflow.md': '[Required skill](../../.agents/skills/missing/SKILL.md)\n',
    });
    expect(runCheck(root, 'checkDocLinks.ts')).toEqual({
      status: 1,
      output: expect.stringContaining('docs/guides/workflow.md:1'),
    });
  });

  test('accepts existing relative links without scanning unlisted personal skills', () => {
    const root = createFixture({
      '.agents/skills/example/references/workflow.md': '[Entry](../SKILL.md)\n',
      '.agents/skills/personal/SKILL.md': '[Private reference](missing.md)\n',
    });
    expect(runCheck(root, 'checkDocLinks.ts')).toMatchObject({ status: 0 });
  });
});
