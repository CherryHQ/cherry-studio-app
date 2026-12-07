import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { ConfigContext } from 'expo/config';

import configureApp from '../../app.config';
import appConfig from '../../app.json';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- Expo config plugins are CommonJS.
const withAndroidBaselineProfile = require('../withAndroidBaselineProfile');

jest.mock('tsx/cjs', () => ({}));

jest.mock('expo/config-plugins', () => ({
  withDangerousMod: (
    config: unknown,
    [platform, action]: [string, (value: unknown) => Promise<unknown>],
  ) => {
    expect(platform).toBe('android');
    return action(config);
  },
}));

const sourcePath = path.join(__dirname, '../android/baseline-prof.txt');

test.each([
  ['development', false],
  ['preview', true],
  ['production', true],
])('registers the Android Baseline Profile for %s when enabled', (profile, enabled) => {
  const env = jest.replaceProperty(process, 'env', {
    ...process.env,
    PROFILE: profile,
    APK_UPDATES_ENABLED: 'false',
    DOMESTIC_STORES_ENABLED: 'false',
  });
  try {
    const config = configureApp({ config: appConfig.expo } as unknown as ConfigContext);
    expect(config.plugins?.includes('./plugins/withAndroidBaselineProfile')).toBe(enabled);
  } finally {
    env.restore();
  }
});

test('copies the Android Baseline Profile to the app source set on repeatable prebuilds', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'cherry-baseline-profile-'));
  try {
    const config = {
      modRequest: { platformProjectRoot: directory, projectRoot: path.join(__dirname, '../..') },
    };
    const destination = path.join(directory, 'app/src/main/baseline-prof.txt');
    const rules = await readFile(sourcePath, 'utf8');

    await withAndroidBaselineProfile(config);
    expect(await readFile(destination, 'utf8')).toBe(rules);
    await withAndroidBaselineProfile(config);
    expect(await readFile(destination, 'utf8')).toBe(rules);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('defines unique ART class and method wildcard rules', async () => {
  const rules = (await readFile(sourcePath, 'utf8'))
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  const wildcardRule =
    /^(?:L(?:[\w$]+\/)+\*\*;|(?=[HSP])H?S?P?L(?:[\w$]+\/)+\*\*;->\*\*\(\*\*\)\*\*)$/;

  expect(rules.length).toBeGreaterThan(0);
  expect(new Set(rules).size).toBe(rules.length);
  for (const rule of rules) expect(rule).toMatch(wildcardRule);
});
