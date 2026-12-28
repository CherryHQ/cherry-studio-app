import { checkModuleEntries, checkValueCycles } from '../checks/organization/modules';

const inspect = (files: Record<string, string>) =>
  checkValueCycles(new Set(Object.keys(files)), (path) => files[path]);

describe('module layout checks', () => {
  it('identifies the value cycle through an alias, a re-export and a side effect', () => {
    expect(() =>
      inspect({
        'src/a/index.ts': "import { type P, b } from '@/b';",
        'src/b.tsx': "export { c as b } from './c';",
        'src/c.ts': "import './a';",
      }),
    ).toThrow('src/a/index.ts -> src/b.tsx -> src/c.ts -> src/a/index.ts');
  });

  it('excludes type-only edges and delayed module loads', () => {
    expect(() =>
      inspect({
        'src/index.ts': "import './value';",
        'src/value.ts':
          "import type { A } from '.'; import { type B } from './index'; export type { C } from '.'; const lazy = () => import('.'); const later = () => require('.');",
      }),
    ).not.toThrow();
  });

  it('checks the first file of a service and keeps helpers inside the owner', () => {
    const services = 'src/backend/services';
    expect(() => checkModuleEntries(services, new Set([services + '/example.ts']))).toThrow(
      'directory',
    );
    expect(() => checkModuleEntries(services, new Set([services + '/example/main.ts']))).toThrow(
      'example/index.ts',
    );
    expect(() => checkModuleEntries(services, new Set([services + '/Bad/index.ts']))).toThrow(
      'owner name',
    );
    expect(
      checkModuleEntries(
        services,
        new Set([services + '/example/index.ts', services + '/example/parse.ts']),
      ),
    ).toEqual(['example']);
  });
});
