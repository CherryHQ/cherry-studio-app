import path from 'node:path';

import { REACT_COMPILER_HOT_PATHS } from '../checks/reactCompiler/hotPaths';
import {
  checkReactCompilerHotPaths,
  inspectReactCompilerSource,
} from '../checks/reactCompiler/index';

const REPO_ROOT = path.resolve(__dirname, '../..');

describe('React Compiler hot-path contract', () => {
  it('compiles every tracked hot-path component within its exact bailout ratchet', () => {
    const { reports, violations } = checkReactCompilerHotPaths(REPO_ROOT);
    expect(reports).toHaveLength(REACT_COMPILER_HOT_PATHS.length);
    expect(violations).toEqual([]);
  });

  it('detects both CompileError and explicit CompileSkip regressions', () => {
    const skipped = inspectReactCompilerSource(
      'probe/Skipped.tsx',
      `export function Skipped() { 'use no memo'; return <div />; }`,
    );
    expect(skipped.skips).toHaveLength(1);

    const errored = inspectReactCompilerSource(
      'probe/Errored.tsx',
      `import { useRef } from 'react';
       export function Errored() {
         const ref = useRef(0);
         return <div>{ref.current}</div>;
       }`,
    );
    expect(errored.errors).toHaveLength(1);
  });
});
