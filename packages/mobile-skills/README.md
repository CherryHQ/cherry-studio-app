# Cherry Mobile Skills

This private workspace package contains the offline Skills that Cherry Mobile ships to users.
Each directory is a complete Skill with its own entry, references, templates where applicable,
and license.

| Skill | Entry | Use |
| --- | --- | --- |
| Cherry Office | [SKILL.md](skills/cherry-office/SKILL.md) | Editable presentations, documents and spreadsheets |
| Cherry HTML | [SKILL.md](skills/cherry-html/SKILL.md) | Explicit requests for standalone HTML files |
| Cherry Social Research | [SKILL.md](skills/cherry-social-research/SKILL.md) | Cross-platform social opinion research and semi-auto draft publishing |

## Public entries

- `@cherrystudio/mobile-skills` exposes the stable installation names and titles from the
  [catalog](src/catalog.ts). Listing and searching Skills can use it without importing any guides.
- `@cherrystudio/mobile-skills/files` exposes `getBuiltInSkillFiles(name)`. It returns the selected
  tree as package-relative paths and UTF-8 bytes. The [app service](../../src/backend/services/skill/createSkillsModule.ts)
  validates the files, compares revisions and publishes them to the active library. Agent access
  and user consent stay with the [mobile runtime](../../docs/references/agent/agent-skills.md).

[Plugin guides](../../src/backend/services/builtInMcp/README.md#plugin-guides) stay with their
connections because the available sections depend on granted tools. The repository's
[development Skills](../../.agents/skills/README.md) are for contributors.

## Maintaining a Skill

Edit the original Markdown or license file in `skills/<name>/`. Keep the folder name and the
`name` in `SKILL.md` identical. Preserve the upstream attribution and describe mobile adaptations
in the affected guide. Adding or removing a file also requires updating its static path in
[files.ts](src/files.ts). The file test checks every path and byte against the directory.

Metro watches explicit Markdown and text imports. The package-specific Babel rule reads each as a
string module, so a text edit changes that module's cache key. The same rule runs in Jest.
No generated copy or separate package build is needed.

For a new Skill, add its installation name and title to the catalog. The app owns localized
descriptions and any optional recommendation. Review tool eligibility and consent there before
offering a new Skill in chat. Adding a package alone grants no tools or permissions.

Run the focused content and example checks from the repository root.

```sh
pnpm exec jest --runInBand --runTestsByPath \
  packages/mobile-skills/src/__tests__/files.test.ts \
  src/backend/ai/agent/tools/skill/__tests__/skillTools.test.ts \
  src/backend/services/office/__tests__/cherryOffice.test.ts \
  src/backend/services/skill/__tests__/cherryHtml.test.ts
```
