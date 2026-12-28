import path from 'node:path';

import { REACT_COMPILER_HOT_PATHS } from '../checks/reactCompiler/hotPaths';
import {
  checkReactCompilerConfig,
  checkReactCompilerHotPaths,
  inspectReactCompilerSource,
} from '../checks/reactCompiler/index';

const REPO_ROOT = path.resolve(__dirname, '../..');

describe('React Compiler hot-path contract', () => {
  it('verifies app.json enables React Compiler and every hot-path file matches its function-level ratchet', () => {
    const { reports, violations } = checkReactCompilerHotPaths(REPO_ROOT);
    expect(reports).toHaveLength(REACT_COMPILER_HOT_PATHS.length);
    expect(violations).toEqual([]);
  });

  it('rejects disabled app.json compiler config', () => {
    expect(checkReactCompilerConfig({ expo: { experiments: { reactCompiler: false } } })).toEqual([
      expect.stringContaining('expo.experiments.reactCompiler'),
    ]);
  });

  it('detects file-level opt-out directives, function-level skips, and exact failing function names', () => {
    const fileOptOut = inspectReactCompilerSource(
      'probe/FileOptOut.tsx',
      `'use no memo';
       export function FileOptOut() { return <div />; }`,
    );
    expect(fileOptOut.optOutDirectives).toEqual(['use no memo@L1']);

    const fnOptOut = inspectReactCompilerSource(
      'probe/FnOptOut.tsx',
      `export function FnOptOut() { 'use no memo'; return <div />; }`,
    );
    expect(fnOptOut.optOutDirectives).toEqual(['use no memo@L1']);
    expect(fnOptOut.skips).toHaveLength(1);

    const errored = inspectReactCompilerSource(
      'probe/Errored.tsx',
      `import { useRef } from 'react';
       export function ErroredWidget() {
         const ref = useRef(0);
         return <div>{ref.current}</div>;
       }`,
    );
    expect(errored.failedFunctions).toEqual(['ErroredWidget']);
  });
});
