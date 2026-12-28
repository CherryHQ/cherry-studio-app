import fs from 'node:fs';
import path from 'node:path';

import {
  cherryUiKeyboardLayoutPrimitives,
  cherryUiLayoutClipPrimitives,
} from '../motionExemptions';
import { runOxlintBatch } from '../testHarness';

const repoRoot = path.resolve(__dirname, '../../..');
const motionPluginPath = path.join(repoRoot, 'scripts/oxlint/plugins/cherry-motion.cjs');

function readSources(files: readonly string[]): Record<string, string> {
  return Object.fromEntries(
    files.map((file) => [file, fs.readFileSync(path.join(repoRoot, file), 'utf8')]),
  );
}

describe('motion exemption staleness guard', () => {
  it('requires every layout-clip exemption to trigger cherry-motion/no-layout-animated-style', () => {
    const results = runOxlintBatch(readSources(cherryUiLayoutClipPrimitives), {
      singleRule: {
        pluginName: 'cherry-motion',
        pluginPath: motionPluginPath,
        ruleName: 'no-layout-animated-style',
      },
    });
    const stale = cherryUiLayoutClipPrimitives.filter(
      (file) =>
        !(results.get(file) ?? []).some(
          ({ ruleId }) => ruleId === 'cherry-motion/no-layout-animated-style',
        ),
    );
    expect(stale).toEqual([]);
  });

  it('requires every keyboard-layout exemption to trigger cherry-motion/no-keyboard-layout-animated-style', () => {
    const results = runOxlintBatch(readSources(cherryUiKeyboardLayoutPrimitives), {
      singleRule: {
        pluginName: 'cherry-motion',
        pluginPath: motionPluginPath,
        ruleName: 'no-keyboard-layout-animated-style',
      },
    });
    const stale = cherryUiKeyboardLayoutPrimitives.filter(
      (file) =>
        !(results.get(file) ?? []).some(
          ({ ruleId }) => ruleId === 'cherry-motion/no-keyboard-layout-animated-style',
        ),
    );
    expect(stale).toEqual([]);
  });
});
