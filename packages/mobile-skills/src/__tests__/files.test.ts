import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { BUILT_IN_SKILL_NAMES } from '../catalog';
import { getBuiltInSkillFiles } from '../files';

const root = join(__dirname, '../../skills');

it('registers exactly the shipped Skill directories', () => {
  const directories = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  expect(directories.sort()).toEqual([...BUILT_IN_SKILL_NAMES].sort());
});

it.each(BUILT_IN_SKILL_NAMES)('ships every file of %s with its original path and bytes', (name) => {
  const directory = join(root, name);
  const files = getBuiltInSkillFiles(name);
  const paths = readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)).split(sep).join('/'));
  expect([...files.keys()].sort()).toEqual(paths.sort());
  const different = [...files]
    .filter(([path, bytes]) => !readFileSync(join(directory, path)).equals(bytes))
    .map(([path]) => path);
  expect(different).toEqual([]);
});
