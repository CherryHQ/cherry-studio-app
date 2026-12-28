import { createHash } from 'node:crypto';

import { SKILL_INSTRUCTIONS_MAX_CHARACTERS } from '@/shared/data/types/skill';

import {
  computeContentHash,
  parseSkillEntry,
  SKILL_FILE_MAX_BYTES,
  SKILL_PACKAGE_MAX_BYTES,
  validateSkillPackage,
} from '../skillPackage';

const encoder = new TextEncoder();

function files(entries: Record<string, string>) {
  return new Map(Object.entries(entries).map(([path, text]) => [path, encoder.encode(text)]));
}

const ENTRY = `---
name: daily-brief
description: "Summarize today's agenda. Use when the user asks for a daily brief."
license: MIT
metadata:
  author: cherry
  version: "1.2"
  tags: agenda, calendar
disable-model-invocation: true
---

# Daily brief

Read \`references/format.md\` first.
`;

describe('validateSkillPackage', () => {
  it('accepts a conforming package and binds digests to every file', async () => {
    const result = await validateSkillPackage(
      files({ 'SKILL.md': ENTRY, 'references/format.md': '# Format\n' }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.package).toMatchObject({
      name: 'daily-brief',
      description: "Summarize today's agenda. Use when the user asks for a daily brief.",
      license: 'MIT',
      author: 'cherry',
      version: '1.2',
      tags: ['agenda', 'calendar'],
      invocation: { modelInvocable: false, userInvocable: true },
    });
    expect(result.package.instructions.startsWith('# Daily brief')).toBe(true);
    expect(result.package.manifest.map((entry) => entry.path)).toEqual([
      'SKILL.md',
      'references/format.md',
    ]);
    expect(result.package.manifest[0]!.digest).toBe(
      createHash('sha256').update(ENTRY).digest('hex'),
    );

    const changedReference = await validateSkillPackage(
      files({ 'SKILL.md': ENTRY, 'references/format.md': '# Format v2\n' }),
    );
    expect(changedReference.ok && changedReference.package.contentHash).not.toBe(
      result.package.contentHash,
    );
  });

  it('matches the desktop directory content hash byte for byte', async () => {
    // Reference value from desktop SkillInstaller.computeDirectoryHash over the same tree on disk.
    const encoder = new TextEncoder();
    const tree = new Map(
      Object.entries({
        'Z.md': 'z',
        'SKILL.md': '---\nname: pkg\ndescription: d\n---\nUse references/a.md.\n',
        'references/deep/\u00fc.md': '\u00e9 \u4e2d\u6587\n',
        'assets/empty.txt': '',
        'references/a.md': '# A\n',
      }).map(([path, text]) => [path, encoder.encode(text)]),
    );
    expect(await computeContentHash(tree)).toBe(
      'directory-sha256:47aa140032743ebb242a0432f60f4e94a506fd92abca25d954bfe0ac0b516c30',
    );
  });

  it('reports distinct validation issues', async () => {
    expect(await validateSkillPackage(files({ 'README.md': 'x' }))).toEqual({
      ok: false,
      issues: [{ code: 'entry-missing', subject: 'SKILL.md' }],
    });
    expect(await validateSkillPackage(files({ 'SKILL.md': '# no frontmatter' }))).toEqual({
      ok: false,
      issues: [{ code: 'frontmatter-missing', subject: null }],
    });
    const invalid = await validateSkillPackage(
      files({
        'SKILL.md': '---\nname: Bad_Name\ndescription:\nhooks:\n  PreToolUse: x\n---\nRun !`ls`',
        '../escape.md': 'x',
        'a/../b.md': 'x',
        'Refs/A.md': 'x',
        'refs/a.md': 'x',
        templates: 'file',
        'templates/note.md': 'x',
      }),
    );
    expect(invalid.ok).toBe(false);
    if (invalid.ok) return;
    expect(invalid.issues).toEqual(
      expect.arrayContaining([
        { code: 'path-unsafe', subject: '../escape.md' },
        { code: 'path-unsafe', subject: 'a/../b.md' },
        { code: 'path-collision', subject: 'refs/a.md' },
        { code: 'path-collision', subject: 'templates/note.md' },
        { code: 'name-invalid', subject: 'Bad_Name' },
        { code: 'description-invalid', subject: null },
        { code: 'unsupported-semantics', subject: 'hooks' },
        { code: 'unsupported-semantics', subject: 'shell-interpolation' },
      ]),
    );
    // Spreadsheet error values end inline code with `!`; that is text, not `!`command``.
    expect(
      (
        await validateSkillPackage(
          files({
            'SKILL.md': `${ENTRY}\nNever ship \`#REF!\` or \`#DIV/0!\`.\n\nKeep \`$#,##0\` formats.`,
          }),
        )
      ).ok,
    ).toBe(true);
    expect(
      (
        await validateSkillPackage(
          files({ 'SKILL.md': `${ENTRY}\nSee \`#N/A\`, then run !\`date\`` }),
        )
      ).ok,
    ).toBe(false);
    const mismatch = await validateSkillPackage(files({ 'SKILL.md': ENTRY }), {
      expectedName: 'other',
    });
    expect(mismatch).toEqual({
      ok: false,
      issues: [{ code: 'name-mismatch', subject: 'other' }],
    });
  });

  it('parses block scalars and quoted values', () => {
    const parsed = parseSkillEntry(
      "---\nname: x\ndescription: >\n  First line\n  second line\ncompatibility: 'needs ''python'''\n---\nbody",
    );
    expect(parsed).toEqual({
      frontmatter: {
        name: 'x',
        description: 'First line second line\n',
        compatibility: "needs 'python'",
      },
      body: 'body',
    });
    expect(parseSkillEntry('---\nname: x\n')).toEqual({ error: 'unterminated' });
  });

  it('accepts standard YAML collections and keeps scripts and arbitrary metadata', async () => {
    const result = await validateSkillPackage(
      files({
        'SKILL.md': `---
name: pdf-notes
description: >-
  Read a document
  and write notes.
compatibility: Requires Python for extraction
metadata:
  author: example
  tags: [pdf, notes]
  custom:
    outputs:
      - markdown
allowed-tools: Read Bash(python:*)
---
Run scripts/extract.py and follow references/format.md.
`,
        'scripts/extract.py': 'print("extracted")',
        'references/format.md': '# Format',
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.package).toMatchObject({
      description: 'Read a document and write notes.',
      compatibility: 'Requires Python for extraction',
      tags: ['pdf', 'notes'],
      frontmatter: { metadata: { custom: { outputs: ['markdown'] } } },
      manifest: [
        { path: 'SKILL.md' },
        { path: 'references/format.md' },
        { path: 'scripts/extract.py' },
      ],
    });
  });

  it.each([
    'name: first\nname: duplicate\ndescription: d',
    'name: "unterminated\ndescription: d',
    '- name\n- description',
  ])('rejects invalid frontmatter instead of guessing its values', async (yaml) => {
    expect(
      await validateSkillPackage(files({ 'SKILL.md': `---\n${yaml}\n---\nBody` })),
    ).toMatchObject({
      ok: false,
      issues: [{ code: 'frontmatter-invalid' }],
    });
  });

  it('attaches measured size and limit metadata to file-too-large and package-too-large issues', async () => {
    const oversizedFileBytes = SKILL_FILE_MAX_BYTES + 512;
    const fileTooLarge = await validateSkillPackage(
      new Map([
        ['SKILL.md', encoder.encode(ENTRY)],
        ['assets/large.bin', new Uint8Array(oversizedFileBytes)],
      ]),
    );
    expect(fileTooLarge).toEqual({
      ok: false,
      issues: [
        {
          code: 'file-too-large',
          subject: 'assets/large.bin',
          size: { actual: oversizedFileBytes, limit: SKILL_FILE_MAX_BYTES, unit: 'bytes' },
        },
      ],
    });

    const longBody = 'x'.repeat(SKILL_INSTRUCTIONS_MAX_CHARACTERS + 25);
    const entryTooLong = await validateSkillPackage(
      files({
        'SKILL.md': `---\nname: daily-brief\ndescription: Desc\n---\n${longBody}`,
      }),
    );
    expect(entryTooLong).toEqual({
      ok: false,
      issues: [
        {
          code: 'file-too-large',
          subject: 'SKILL.md',
          size: {
            actual: SKILL_INSTRUCTIONS_MAX_CHARACTERS + 25,
            limit: SKILL_INSTRUCTIONS_MAX_CHARACTERS,
            unit: 'chars',
          },
        },
      ],
    });

    const chunk = new Uint8Array(2 * 1024 * 1024);
    const entryBytes = encoder.encode(ENTRY);
    const packageTooLarge = await validateSkillPackage(
      new Map([
        ['SKILL.md', entryBytes],
        ['assets/part-1.bin', chunk],
        ['assets/part-2.bin', chunk],
        ['assets/part-3.bin', chunk],
        ['assets/part-4.bin', chunk],
      ]),
    );
    expect(packageTooLarge).toEqual({
      ok: false,
      issues: [
        {
          code: 'package-too-large',
          subject: null,
          size: {
            actual: entryBytes.byteLength + 4 * chunk.byteLength,
            limit: SKILL_PACKAGE_MAX_BYTES,
            unit: 'bytes',
          },
        },
      ],
    });
  });
});
