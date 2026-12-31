import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { parse } from 'yaml';

import {
  buildExecutionCommands,
  collectChangedFiles,
  EXPLICIT_CONTRACT_SOURCE_PATHS,
  EXPLICIT_NON_IMPORT_TEST_PATHS,
  formatGithubOutputs,
  formatGithubStepSummary,
  NON_IMPORT_AI_RUNTIME_RULES,
  NON_IMPORT_APP_RULES,
  parseCliArgs,
  planChangedChecks,
} from '../changedChecks';

const REPO_ROOT = path.resolve(__dirname, '../..');
const tempDirs: string[] = [];

function makeTempRepo(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'changed-checks-'));
  tempDirs.push(dir);
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
  writeFileSync(path.join(dir, 'README.md'), '# init\n');
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir });
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('changedChecks path guardrail', () => {
  it('selects each tracked test as a target when edited on its own', () => {
    const files = execFileSync('git', ['ls-files', '-z', '*.test.*'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    })
      .split('\0')
      .filter((file) => /\.test\.[cm]?[jt]sx?$/.test(file));
    expect(files.length).toBeGreaterThan(0);
    expect(
      files.filter((file) => {
        const { app, aiRuntime } = planChangedChecks([{ path: file, exists: true }]).tests;
        return file.startsWith('packages/ai-runtime/')
          ? !aiRuntime.targets.includes(file)
          : !app.relatedTargets.includes(file);
      }),
    ).toEqual([]);
  });

  it('references only existing explicit test and contract source files', () => {
    expect(EXPLICIT_NON_IMPORT_TEST_PATHS.length).toBeGreaterThan(0);
    expect(EXPLICIT_CONTRACT_SOURCE_PATHS.length).toBeGreaterThan(0);
    const missingTests = EXPLICIT_NON_IMPORT_TEST_PATHS.filter(
      (relPath) => !existsSync(path.join(REPO_ROOT, relPath)),
    );
    const missingSources = EXPLICIT_CONTRACT_SOURCE_PATHS.filter(
      (relPath) => !existsSync(path.join(REPO_ROOT, relPath)),
    );
    expect(missingTests).toEqual([]);
    expect(missingSources).toEqual([]);
  });
});

describe('registered patch coverage', () => {
  const { patchedDependencies } = parse(
    readFileSync(path.join(REPO_ROOT, 'pnpm-workspace.yaml'), 'utf8'),
  ) as { patchedDependencies: Record<string, string> };
  const patches = Object.entries(patchedDependencies).map(([spec, file]) => ({
    name: spec.slice(0, spec.lastIndexOf('@')),
    file,
  }));
  const rules = [...NON_IMPORT_APP_RULES, ...NON_IMPORT_AI_RUNTIME_RULES];

  it('requires a mapping for every registered package and rejects retired mappings', () => {
    expect(new Set(rules.flatMap((rule) => rule.patchPackages ?? []))).toEqual(
      new Set(patches.map(({ name }) => name)),
    );
  });

  it.each(patches)(
    'selects the right runners for $file, deletion and version upgrades',
    ({ name, file }) => {
      const suites = rules
        .filter((rule) => rule.patchPackages?.includes(name))
        .flatMap((rule) => rule.tests)
        .sort();
      expect(suites.length).toBeGreaterThan(0);
      const app = suites.filter((suite) => !suite.startsWith('packages/ai-runtime/'));
      const aiRuntime = suites.filter((suite) => suite.startsWith('packages/ai-runtime/'));
      const { tests } = planChangedChecks([{ path: file, exists: true }]);
      expect(tests.app.explicitTests).toEqual(app);
      expect(tests.aiRuntime.explicitTests).toEqual(aiRuntime);
      expect(tests.app.mode).toBe(app.length ? 'incremental' : 'skip');
      expect(tests.aiRuntime.mode).toBe(aiRuntime.length ? 'incremental' : 'skip');
      expect(planChangedChecks([{ path: file, exists: false }]).tests).toEqual(tests);
      const upgraded = file.replace(/@[^@/]+\.patch$/, '@999.0.0.patch');
      expect(planChangedChecks([{ path: upgraded, exists: true }]).tests).toEqual(tests);
    },
  );

  it.each([
    ['@legendapp__list', 'legendListTailTotalSize.test.tsx'],
    ['@legendapp__list', 'legendListDragCancel.test.tsx'],
    ['multiformats', 'metroPackageExports.test.ts'],
    ['expo-router', 'toolbarSpacerPatch.test.ts'],
    ['react-native-keyboard-controller', 'chatComposerInset.test.ts'],
    ['react-native-keyboard-controller', 'chatKeyboardAndroid.test.ts'],
    ['react-native-quick-crypto', 'nativeDownloadCache.test.ts'],
    ['react-native-reanimated', 'reanimatedFrameCallback.test.ts'],
    ['react-native-webrtc', 'webRtcAndroidPackage.test.ts'],
    ['@google__genai', 'piVertexNative.test.ts'],
    ['@openrouter__ai-sdk-provider', 'openRouterImagePatch.test.ts'],
    ['@react-native-masked-view__masked-view', 'nativePlatformPatches.test.ts'],
    ['expo', 'nativePlatformPatches.test.ts'],
    ['expo-splash-screen', 'nativePlatformPatches.test.ts'],
    ['expo-widgets', 'nativePlatformPatches.test.ts'],
    ['expo-widgets', 'patchReapplication.test.ts'],
    ['expo-modules-core', 'expoIosMainThreadSync.test.ts'],
    ['react-native', 'expoIosMainThreadSync.test.ts'],
  ])('selects the %s regression suite %s', (pkg, suite) => {
    const { app } = planChangedChecks([{ path: `patches/${pkg}@1.0.0.patch`, exists: true }]).tests;
    expect(app.explicitTests.map((file) => path.basename(file))).toContain(suite);
  });

  it.each([
    ['@ai-sdk__openai-compatible', 'src/utils/__tests__/image-request-routing.test.ts'],
    ['ai', 'src/provider/custom/__tests__/dashscopeTransport.test.ts'],
  ])('runs both image consumers once when upgrading %s', (pkg, runtimeSuite) => {
    const plan = planChangedChecks([
      { path: `patches/${pkg}@1.0.0.patch`, exists: false },
      { path: `patches/${pkg}@2.0.0.patch`, exists: true },
    ]);
    expect(
      buildExecutionCommands(plan, { rootDir: REPO_ROOT }).test.map(({ args }) => args),
    ).toEqual([
      ['--filter', '@cherrystudio/ai-runtime', 'exec', 'vitest', 'run', runtimeSuite],
      [
        'exec',
        'jest',
        '--runTestsByPath',
        'src/backend/ai/__tests__/behavior/AiService.generateImage.test.ts',
      ],
    ]);
  });
});

describe('planChangedChecks', () => {
  it.each([
    ['index.ts', 'entry.test.ts'],
    ['metro.config.js', 'entry.test.ts'],
    ['packages/mobile-skills/skills/cherry-office/SKILL.md', 'cherryOffice.test.ts'],
    ['packages/mobile-skills/skills/cherry-html/references/dashboard.md', 'cherryHtml.test.ts'],
    ['packages/mobile-skills/skills/cherry-html/LICENSE.txt', 'files.test.ts'],
    ['.rnstorybook/main.ts', 'entry.test.ts'],
    ['.rnstorybook/storybook.requires.ts', 'entry.test.ts'],
    ['packages/ui/stories/foundations/colors.stories.tsx', 'tokens.test.ts'],
    ['packages/design-tokens/src/styles/native.css', 'composer.test.tsx'],
    ['packages/design-tokens/src/styles/native.css', 'tokens.test.ts'],
    ['src/frontend/styles/global.css', 'typographyVariables.test.ts'],
    ['src/frontend/styles/global.css', 'tokens.test.ts'],
    ['modules/crash-reporting/ios/CrashReportingModule.swift', 'reportingGates.test.ts'],
    ['modules/crash-reporting/android/build.gradle', 'sdkVersions.test.ts'],
    ['modules/system-integration/ios/ContinuedProcessing.swift', 'continuedProcessing.test.ts'],
    ['modules/health-access/ios/HealthAccessModule.swift', 'authorizationPresenter.test.ts'],
    ['plugins/withSystemIntegration/index.js', 'shareExtensionSources.test.ts'],
    [
      'modules/voice-input/android/src/main/java/expo/modules/voiceinput/VoiceInputModule.kt',
      'androidNativeWork.test.ts',
    ],
    [
      'modules/voice-input/android/src/main/res/drawable/ic_voice_play.xml',
      'speechPlaybackNativeContract.test.ts',
    ],
  ])('selects the file reader for %s (%s)', (file, suite) => {
    const { tests } = planChangedChecks([{ path: file, exists: true }]);
    expect(tests.app.explicitTests.map((target) => path.basename(target))).toContain(suite);
  });

  it('selects both billing contracts even when the native source is deleted', () => {
    const file =
      'modules/store-billing/android/src/main/java/expo/modules/storebilling/StoreBillingModule.kt';
    const plan = planChangedChecks([{ path: file, exists: false }]);
    expect(buildExecutionCommands(plan).test[0]?.args).toEqual([
      'exec',
      'jest',
      '--runTestsByPath',
      'modules/store-billing/__tests__/playLifecycleSafety.test.ts',
      'modules/store-billing/__tests__/playOfferSelection.test.ts',
    ]);
  });

  it('targets the Storybook fixture and skips unrelated native files', () => {
    const file = '.rnstorybook/stories/messages/messageFixtures.ts';
    expect(planChangedChecks([{ path: file, exists: true }]).tests.app.relatedTargets).toEqual([
      file,
    ]);
    expect(
      planChangedChecks([{ path: 'modules/voice-input/ios/Other.swift', exists: true }]).tests.app
        .mode,
    ).toBe('skip');
  });

  it('selects suites that use the private CherryUI test aliases when their map changes', () => {
    const change = { path: 'packages/ui/jest-adapters.cjs', exists: true };
    const suites = planChangedChecks([change]).tests.app.explicitTests;
    expect(suites).toContain(
      'src/frontend/appShell/speechPlayback/__tests__/SpeechPlaybackBar.test.tsx',
    );
    expect(suites).toContain(
      'src/frontend/appShell/navigationShell/__tests__/WideNavRail.test.tsx',
    );
    expect(suites).not.toContain('scripts/__tests__/changedChecks.test.ts');
    expect(planChangedChecks([change], { noTests: true }).tests.app.mode).toBe('skip');
  });

  it('runs only docsLinks for documentation-only changes', () => {
    const plan = planChangedChecks([{ path: 'docs/guides/foo.md', exists: true }]);

    expect(plan.outputs).toEqual({
      mode: 'incremental',
      run_test: false,
      run_typecheck: false,
      run_lint: true,
      run_actionlint: false,
      run_node_lint: true,
      changed_count: 1,
    });
    expect(plan.tests.aiRuntime.mode).toBe('skip');
    expect(plan.tests.app.mode).toBe('skip');
    expect(plan.lint.mode).toBe('skip');
    expect(plan.format.mode).toBe('skip');
    expect(plan.specialized).toEqual({
      actionlint: false,
      organization: false,
      registries: false,
      migrations: false,
      i18n: false,
      uiBoundaries: false,
      aiRuntimeBoundaries: false,
      designTokens: false,
      appTheme: false,
      icons: false,
      docsLinks: true,
      features: false,
      skills: false,
    });
  });

  it('runs the registry integrity check for built-in skill catalog changes', () => {
    const plan = planChangedChecks([
      { path: 'packages/mobile-skills/src/catalog.ts', exists: true },
    ]);

    expect(plan.specialized.registries).toBe(true);
    expect(buildExecutionCommands(plan).lint).toContainEqual({
      label: 'Registry integrity check',
      command: 'node',
      args: ['scripts/checks/registries/index.ts'],
    });
  });

  it('runs the registry integrity check when en-us.json changes', () => {
    const plan = planChangedChecks([
      { path: 'src/frontend/i18n/locales/en-us.json', exists: true },
    ]);

    expect(plan.specialized.registries).toBe(true);
  });

  it.each([
    'src/shared/contracts/index.ts',
    'src/shared/contracts/README.md',
    'src/shared/contracts/diagnostics/index.ts',
    'src/shared/data/preference/preferenceNormalizers.ts',
  ])('runs the registry integrity check when contract or cache source %s changes', (filePath) => {
    const plan = planChangedChecks([{ path: filePath, exists: true }]);

    expect(plan.specialized.registries).toBe(true);
  });

  it('runs only actionlint for workflow changes without a contract suite', () => {
    const plan = planChangedChecks([
      { path: '.github/workflows/ci-cancel-closed-pr.yml', exists: true },
    ]);

    expect(plan.outputs).toEqual({
      mode: 'incremental',
      run_test: false,
      run_typecheck: false,
      run_lint: true,
      run_actionlint: true,
      run_node_lint: false,
      changed_count: 1,
    });
    expect(plan.specialized.actionlint).toBe(true);
    const commands = buildExecutionCommands(plan);
    expect(commands.test).toEqual([]);
    expect(commands.typecheck).toEqual([]);
    expect(commands.lint).toEqual([]);
  });

  it.each([
    ['.github/workflows/branch-build.yml', 'distributeBranchTest'],
    ['.github/workflows/test-build.yml', 'distributeBranchTest'],
    ['.github/actions/prepare-workspace/action.yml', 'stageRuntimePlugins'],
    ['scripts/prepareRuntimeBuild.ts', 'stageRuntimePlugins'],
    ['scripts/verifyRuntimePackage.ts', 'stageRuntimePlugins'],
    ['plugins/withWorkspaceRunner/index.js', 'stageRuntimePlugins'],
    ['modules/workspace-runner/android/build.gradle', 'stageRuntimePlugins'],
  ])('runs the native packaging contract when %s changes', (path, suite) => {
    const plan = planChangedChecks([{ path, exists: true }], { contractsOnly: true });
    expect(plan.tests.app.explicitTests).toContain(`scripts/__tests__/${suite}.test.ts`);
  });

  it('maps release.yml changes to actionlint and release workflow tests', () => {
    const plan = planChangedChecks([{ path: '.github/workflows/release.yml', exists: true }]);

    expect(plan.specialized.actionlint).toBe(true);
    expect(plan.tests.aiRuntime.mode).toBe('skip');
    expect(plan.tests.app).toEqual({
      mode: 'incremental',
      relatedTargets: [],
      explicitTests: [
        'scripts/__tests__/releaseLocalBuild.test.ts',
        'scripts/__tests__/verifyIosSymbolPackage.test.ts',
      ],
    });
    expect(buildExecutionCommands(plan).test).toEqual([
      {
        label: 'Explicit app Jest suites (2 suite(s))',
        command: 'pnpm',
        args: [
          'exec',
          'jest',
          '--runTestsByPath',
          'scripts/__tests__/releaseLocalBuild.test.ts',
          'scripts/__tests__/verifyIosSymbolPackage.test.ts',
        ],
      },
    ]);
  });

  it('scopes frontend feature changes to Jest related tests, app typecheck, and UI/i18n checks', () => {
    const plan = planChangedChecks([{ path: 'src/frontend/features/chat/Foo.tsx', exists: true }]);

    expect(plan.tests.aiRuntime.mode).toBe('skip');
    expect(plan.tests.app).toEqual({
      mode: 'incremental',
      relatedTargets: ['src/frontend/features/chat/Foo.tsx'],
      explicitTests: [],
    });
    expect(plan.typecheck).toEqual({
      aiRuntime: false,
      filePreviewWebview: false,
      mermaidWebview: false,
      app: true,
    });
    expect(plan.lint).toEqual({
      mode: 'incremental',
      oxlintFiles: ['src/frontend/features/chat/Foo.tsx'],
    });
    expect(plan.format).toEqual({
      mode: 'incremental',
      files: ['src/frontend/features/chat/Foo.tsx'],
    });
    expect(plan.specialized).toEqual({
      actionlint: false,
      organization: true,
      registries: true,
      migrations: false,
      i18n: true,
      uiBoundaries: true,
      aiRuntimeBoundaries: false,
      designTokens: false,
      appTheme: true,
      icons: false,
      docsLinks: false,
      features: true,
      skills: false,
    });
    expect(buildExecutionCommands(plan).lint.slice(0, 2)).toEqual([
      {
        label: 'Incremental oxlint (1 file(s))',
        command: 'pnpm',
        args: ['exec', 'oxlint', 'src/frontend/features/chat/Foo.tsx'],
      },
      {
        label: 'Incremental mandatory comment check (1 file(s))',
        command: 'node',
        args: ['scripts/oxlint/checkMandatoryComments.mts', 'src/frontend/features/chat/Foo.tsx'],
      },
    ]);
  });

  it('handles packages/ai-runtime/src changes across Vitest, Jest, typecheck, and boundaries', () => {
    const plan = planChangedChecks([
      { path: 'packages/ai-runtime/src/provider/endpoint.ts', exists: true },
    ]);

    expect(plan.tests.aiRuntime).toEqual({
      mode: 'incremental',
      targets: ['packages/ai-runtime/src/provider/endpoint.ts'],
      explicitTests: [],
    });
    expect(plan.tests.app).toEqual({
      mode: 'incremental',
      relatedTargets: ['packages/ai-runtime/src/provider/endpoint.ts'],
      explicitTests: [],
    });
    expect(plan.typecheck).toEqual({
      aiRuntime: true,
      filePreviewWebview: false,
      mermaidWebview: false,
      app: true,
    });
    expect(plan.lint).toEqual({
      mode: 'incremental',
      oxlintFiles: ['packages/ai-runtime/src/provider/endpoint.ts'],
    });
    expect(plan.specialized.aiRuntimeBoundaries).toBe(true);
    expect(plan.specialized.uiBoundaries).toBe(false);
    expect(plan.specialized.i18n).toBe(false);

    expect(buildExecutionCommands(plan).test).toEqual([
      {
        label: 'Incremental @cherrystudio/ai-runtime Vitest (1 target(s))',
        command: 'pnpm',
        args: [
          '--filter',
          '@cherrystudio/ai-runtime',
          'exec',
          'vitest',
          'related',
          '--run',
          '--passWithNoTests',
          'src/provider/endpoint.ts',
        ],
      },
      {
        label: 'Incremental app Jest (1 target(s))',
        command: 'pnpm',
        args: [
          'exec',
          'jest',
          '--findRelatedTests',
          '--passWithNoTests',
          'packages/ai-runtime/src/provider/endpoint.ts',
        ],
      },
    ]);
  });

  it.each([
    { path: 'jest.config.js', exists: true },
    { path: 'tsconfig.json', exists: true },
    { path: 'packages/ui/jest-adapters.cjs', exists: true },
    { path: 'scripts/checks/organization/index.ts', exists: true },
    { path: 'scripts/checks/organization/modules.ts', exists: true },
    { path: 'src/backend/services/voice/index.ts', exists: false },
    { path: 'packages/ui/src/components/button/index.ts', exists: true },
    { path: 'packages/ai-runtime/src/provider/index.ts', exists: true },
    { path: 'packages/universal/src/utils/new.tsx', exists: true },
    { path: 'packages/universal/src/utils/url.ts', exists: false },
  ])('checks repository contracts without Jest for $path (exists: $exists)', (change) => {
    const plan = planChangedChecks([change], { noTests: true });
    expect(plan.outputs.run_node_lint).toBe(true);
    expect(buildExecutionCommands(plan).lint).toContainEqual(
      expect.objectContaining({ command: 'node', args: ['scripts/checks/organization/index.ts'] }),
    );
  });

  it.each([
    'src/shared/data/api/schemas/probe/index.ts',
    'src/backend/data/api/handlers/probe/index.ts',
  ])('checks registration after deleting %s', (path) => {
    const plan = planChangedChecks([{ path, exists: false }], { noTests: true });
    expect(plan.specialized.registries).toBe(true);
  });

  it('excludes universal tests from the production inventory trigger', () => {
    const plan = planChangedChecks([
      { path: 'packages/universal/src/utils/__tests__/url.test.ts', exists: true },
    ]);
    expect(plan.specialized.organization).toBe(false);
  });

  it('fans out packages/universal/src changes to both Vitest and Jest', () => {
    const plan = planChangedChecks([
      { path: 'packages/universal/src/ai/reasoning.ts', exists: true },
    ]);

    expect(plan.tests.aiRuntime).toEqual({
      mode: 'incremental',
      targets: ['packages/universal/src/ai/reasoning.ts'],
      explicitTests: [],
    });
    expect(plan.tests.app).toEqual({
      mode: 'incremental',
      relatedTargets: ['packages/universal/src/ai/reasoning.ts'],
      explicitTests: [],
    });
    expect(plan.typecheck).toEqual({
      aiRuntime: true,
      filePreviewWebview: false,
      mermaidWebview: false,
      app: true,
    });
    expect(plan.lint.oxlintFiles).toEqual(['packages/universal/src/ai/reasoning.ts']);

    expect(buildExecutionCommands(plan).test[0]).toEqual({
      label: 'Incremental @cherrystudio/ai-runtime Vitest (1 target(s))',
      command: 'pnpm',
      args: [
        '--filter',
        '@cherrystudio/ai-runtime',
        'exec',
        'vitest',
        'related',
        '--run',
        '--passWithNoTests',
        '../universal/src/ai/reasoning.ts',
      ],
    });
  });

  it('includes packages/ui/src hand-written files in oxlintFiles while skipping ignored generated icons', () => {
    const plan = planChangedChecks([
      { path: 'packages/ui/src/components/button/index.ts', exists: true },
      { path: 'packages/ui/src/icons-webp/provider-aliases.ts', exists: true },
      { path: 'packages/design-tokens/scripts/theme-contract.ts', exists: true },
      { path: 'packages/ui/src/icons-webp/general/index.ts', exists: true },
    ]);

    expect(plan.lint.mode).toBe('incremental');
    expect(plan.lint.oxlintFiles).toEqual([
      'packages/design-tokens/scripts/theme-contract.ts',
      'packages/ui/src/components/button/index.ts',
      'packages/ui/src/icons-webp/provider-aliases.ts',
    ]);
  });

  it('maps specific patches to their guard suites without triggering full tests', () => {
    const screensPlan = planChangedChecks([
      { path: 'patches/react-native-screens@4.31.0.patch', exists: true },
    ]);
    expect(screensPlan.tests.aiRuntime.mode).toBe('skip');
    expect(screensPlan.tests.app).toEqual({
      mode: 'incremental',
      relatedTargets: [],
      explicitTests: [
        'scripts/__tests__/androidWindowCompatibility.test.ts',
        'src/frontend/appShell/header/__tests__/reactNativeScreensPatch.test.ts',
        'src/frontend/appShell/header/__tests__/toolbarSpacerPatch.test.ts',
      ],
    });
    expect(screensPlan.typecheck.app).toBe(true);

    const openaiPlan = planChangedChecks([
      { path: 'patches/@ai-sdk__openai@3.0.137.patch', exists: true },
    ]);
    expect(openaiPlan.tests.aiRuntime).toEqual({
      mode: 'incremental',
      targets: [],
      explicitTests: ['packages/ai-runtime/src/provider/__tests__/openaiImageUrlPatch.test.ts'],
    });
    expect(openaiPlan.tests.app.mode).toBe('skip');
    expect(openaiPlan.typecheck.app).toBe(true);
    expect(buildExecutionCommands(openaiPlan).test).toEqual([
      {
        label: 'Explicit @cherrystudio/ai-runtime Vitest (1 suite(s))',
        command: 'pnpm',
        args: [
          '--filter',
          '@cherrystudio/ai-runtime',
          'exec',
          'vitest',
          'run',
          'src/provider/__tests__/openaiImageUrlPatch.test.ts',
        ],
      },
    ]);

    const unmappedPatchPlan = planChangedChecks([
      { path: 'patches/foo@1.0.0.patch', exists: true },
      { path: 'patches/@earendil-works__pi-unknown@1.0.0.patch', exists: true },
      { path: 'patches/@cherryinternal__accounts-portal@1.0.0.patch', exists: false },
    ]);
    expect(unmappedPatchPlan.tests.aiRuntime.mode).toBe('skip');
    expect(unmappedPatchPlan.tests.app.mode).toBe('skip');
    expect(unmappedPatchPlan.typecheck.app).toBe(true);
  });

  it.each([
    'migrations/sqlite-drizzle/0000_initial.sql',
    'migrations/sqlite-drizzle/meta/_journal.json',
    'src/backend/data/db/migrations.ts',
    'scripts/checkMigrations.ts',
  ])('protects migration lineage in PRs without tests for %s', (file) => {
    const plan = planChangedChecks([{ path: file, exists: true }], { noTests: true });
    expect(plan.outputs.run_node_lint).toBe(true);
    expect(plan.outputs.run_test).toBe(false);
    expect(buildExecutionCommands(plan).lint).toContainEqual(
      expect.objectContaining({ command: 'node', args: ['scripts/checkMigrations.ts'] }),
    );
  });

  it('maps database migrations to migration suites', () => {
    const plan = planChangedChecks([
      { path: 'migrations/sqlite-drizzle/0012_test.sql', exists: true },
    ]);

    expect(plan.tests.aiRuntime.mode).toBe('skip');
    expect(plan.tests.app.mode).toBe('incremental');
    expect(plan.tests.app.relatedTargets).toEqual([]);
    expect(plan.tests.app.explicitTests).toContain(
      'src/backend/data/db/__tests__/migrations.test.ts',
    );
    expect(plan.tests.app.explicitTests).toContain(
      'src/backend/data/db/__tests__/backupMigrationLineage.test.ts',
    );
    expect(plan.tests.app.explicitTests).toContain(
      'src/backend/data/db/__tests__/schemaSqlEquivalence.test.ts',
    );
  });

  it.each(['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'])(
    'falls back to full tests and all typechecks when %s changes',
    (globalFile) => {
      const plan = planChangedChecks([{ path: globalFile, exists: true }]);

      expect(plan.tests.aiRuntime.mode).toBe('full');
      expect(plan.tests.app.mode).toBe('full');
      expect(plan.typecheck).toEqual({
        aiRuntime: true,
        filePreviewWebview: true,
        mermaidWebview: true,
        app: true,
      });
      expect(plan.fullReasons).toContain(`global dependency config changed: ${globalFile}`);
    },
  );

  it.each(['vitest.config.mts', 'tsconfig.json'])(
    'selects only the AI runtime suite for its %s',
    (file) => {
      const plan = planChangedChecks([{ path: `packages/ai-runtime/${file}`, exists: true }]);

      expect(plan.tests.aiRuntime.mode).toBe('full');
      expect(plan.tests.app.mode).toBe('skip');
      expect(plan.typecheck.aiRuntime).toBe(true);
    },
  );

  it.each(['jest.config.js', 'jest.setup.ts', 'babel.config.js', 'tsconfig.json'])(
    'falls back to full app Jest only when %s changes',
    (configFile) => {
      const plan = planChangedChecks([{ path: configFile, exists: true }]);

      expect(plan.tests.app.mode).toBe('full');
      expect(plan.tests.aiRuntime.mode).toBe('skip');
      expect(plan.fullReasons).toContain(`app Jest config changed: ${configFile}`);
    },
  );

  it('falls back to full lint or format only when their respective configs change', () => {
    const lintPlan = planChangedChecks([{ path: 'oxlint.config.mts', exists: true }]);
    expect(lintPlan.lint.mode).toBe('full');
    expect(lintPlan.format.mode).toBe('incremental');
    expect(lintPlan.tests.app.explicitTests).toEqual([
      'scripts/__tests__/architectureBoundaries.test.ts',
      'scripts/__tests__/cherryUiPlugin.test.ts',
      'scripts/oxlint/__tests__/cherryNavigationPlugin.test.ts',
      'scripts/oxlint/__tests__/cherryUiPlugin.test.ts',
    ]);

    const formatPlan = planChangedChecks([{ path: '.oxfmtrc.json', exists: true }]);
    expect(formatPlan.format.mode).toBe('full');
    expect(formatPlan.lint.mode).toBe('skip');
  });

  it('passes only applicable source files to each specialized check', () => {
    const app = 'src/backend/data/db/backupDatabase.ts';
    const ui = 'packages/ui/src/components/button/button-hit-slop.ts';
    const story = 'packages/ui/stories/components/button.stories.tsx';
    const test = 'src/backend/data/db/__tests__/backupDatabase.test.ts';
    const plan = planChangedChecks([app, ui, story, test].map((path) => ({ path, exists: true })));
    expect(buildExecutionCommands(plan).lint.map((step) => step.args)).toEqual(
      expect.arrayContaining([
        ['i18n:check', app],
        ['ui:check-boundaries', ui, story, test, app],
        ['exec', 'tsx', 'packages/design-tokens/scripts/check-app-theme.ts', ui, story, test, app],
      ]),
    );
  });

  it.each([
    ['src/frontend/i18n/locales/en-US.json', 'i18n:check'],
    ['scripts/i18nCatalog.ts', 'i18n:check'],
    ['packages/ui/src/components/index.ts', 'ui:check-boundaries'],
    ['packages/ui/src/motion-preferences.ts', 'ui:check-boundaries'],
    ['packages/ui/package.json', 'ui:check-boundaries'],
    ['src/frontend/styles/global.css', 'ui:check-boundaries'],
    ['src/frontend/styles/global.css', 'packages/design-tokens/scripts/check-app-theme.ts'],
  ])('keeps the full scan for %s even with a changed source', (input, check) => {
    const plan = planChangedChecks(
      [input, 'src/backend/example.ts'].map((path) => ({ path, exists: true })),
    );
    expect(
      buildExecutionCommands(plan)
        .lint.find(({ args }) => args.includes(check))
        ?.args.at(-1),
    ).toBe(check);
  });

  it('rechecks feature selectors when theme modes change', () => {
    const plan = planChangedChecks([
      { path: 'src/shared/data/preference/preferenceTypes.ts', exists: true },
    ]);
    expect(plan.specialized.features).toBe(true);
  });

  it('runs the UI boundary check for a capabilities reference edit', () => {
    const plan = planChangedChecks([{ path: 'docs/references/ui-capabilities.md', exists: true }]);

    expect(plan.specialized.uiBoundaries).toBe(true);
    expect(buildExecutionCommands(plan).lint).toContainEqual({
      label: 'UI boundary check',
      command: 'pnpm',
      args: ['ui:check-boundaries'],
    });
  });

  it('runs the full lint command for an Oxlint rule change', () => {
    const plan = planChangedChecks([{ path: 'scripts/oxlint/cherryUiPlugin.cjs', exists: true }]);

    expect(plan.lint.mode).toBe('full');
    expect(plan.tests.app.explicitTests).toEqual([
      'scripts/__tests__/architectureBoundaries.test.ts',
      'scripts/__tests__/cherryUiPlugin.test.ts',
      'scripts/oxlint/__tests__/cherryUiPlugin.test.ts',
      'scripts/oxlint/__tests__/motionExemptions.test.ts',
    ]);
    expect(buildExecutionCommands(plan).lint).toContainEqual({
      label: 'Full lint (oxlint)',
      command: 'pnpm',
      args: ['lint'],
    });
  });

  it('handles deleted and ignored files safely', () => {
    const plan = planChangedChecks([
      { path: 'src/frontend/utils/removed.ts', exists: false },
      { path: 'packages/ui/src/icons-webp/general/index.ts', exists: true },
      { path: '.rnstorybook/storybook.requires.ts', exists: true },
      { path: 'packages/universal/src/example.ts', exists: true },
    ]);

    expect(plan.lint.oxlintFiles).toEqual(['packages/universal/src/example.ts']);
    expect(plan.format.files).toEqual(['packages/universal/src/example.ts']);
    const commands = buildExecutionCommands(plan).lint.map((step) => step.args);
    expect(commands).toEqual(
      expect.arrayContaining([
        ['i18n:check'],
        ['ui:check-boundaries'],
        ['exec', 'tsx', 'packages/design-tokens/scripts/check-app-theme.ts'],
      ]),
    );
    expect(plan.specialized.docsLinks).toBe(true);
    expect(plan.typecheck.app).toBe(true);

    const deletedAiRuntimePlan = planChangedChecks([
      { path: 'packages/ai-runtime/src/provider/removed.ts', exists: false },
    ]);
    expect(deletedAiRuntimePlan.tests.aiRuntime.mode).toBe('full');
    expect(deletedAiRuntimePlan.specialized.docsLinks).toBe(true);
    expect(deletedAiRuntimePlan.typecheck.aiRuntime).toBe(true);
    expect(deletedAiRuntimePlan.typecheck.app).toBe(true);
  });

  it('enables every check in --full mode', () => {
    const plan = planChangedChecks([], { full: true });

    expect(plan.mode).toBe('full');
    expect(plan.tests.aiRuntime.mode).toBe('full');
    expect(plan.tests.app.mode).toBe('full');
    expect(plan.typecheck).toEqual({
      aiRuntime: true,
      filePreviewWebview: true,
      mermaidWebview: true,
      app: true,
    });
    expect(plan.lint.mode).toBe('full');
    expect(plan.format.mode).toBe('full');
    expect(Object.values(plan.specialized).every(Boolean)).toBe(true);
    const { test, typecheck, lint } = buildExecutionCommands(plan);
    expect(test.map(({ command, args }) => [command, ...args])).toEqual([['pnpm', 'test']]);
    expect(typecheck.map(({ command, args }) => [command, ...args])).toEqual([
      ['pnpm', 'typecheck'],
    ]);
    expect(lint.map(({ command, args }) => [command, ...args])).toEqual([
      ['pnpm', 'lint'],
      ['pnpm', 'format:check'],
      ['node', 'scripts/checks/organization/index.ts'],
      ['node', 'scripts/checks/registries/index.ts'],
      ['node', 'scripts/checkMigrations.ts'],
      ['pnpm', 'i18n:check'],
      ['pnpm', 'ui:check-boundaries'],
      ['pnpm', '--filter', '@cherrystudio/ai-runtime', 'check:boundaries'],
      ['pnpm', 'design:check'],
      ['pnpm', 'docs:check-links'],
      ['pnpm', 'verify:features'],
      ['pnpm', 'skills:check'],
    ]);
  });

  it('formats GitHub outputs and step summaries accurately', () => {
    const plan = planChangedChecks([{ path: 'docs/guides/foo.md', exists: true }]);
    expect(formatGithubOutputs(plan)).toBe(
      [
        'mode=incremental',
        'run_test=false',
        'run_typecheck=false',
        'run_lint=true',
        'run_actionlint=false',
        'run_node_lint=true',
        'changed_count=1',
        '',
      ].join('\n'),
    );
    expect(formatGithubStepSummary(plan)).toContain('Change-Aware Check Plan (`incremental`)');
    expect(formatGithubStepSummary(plan)).toContain('Specialized checks: `docsLinks`');
  });

  it('omits all test suites and test-only full triggers in --no-tests mode', () => {
    const codePlan = planChangedChecks(
      [
        { path: 'src/frontend/features/chat/Foo.tsx', exists: true },
        { path: 'jest.config.js', exists: true },
        { path: 'package.json', exists: true },
      ],
      { noTests: true },
    );

    expect(codePlan.noTests).toBe(true);
    expect(codePlan.outputs.run_test).toBe(false);
    expect(codePlan.tests.aiRuntime).toEqual({
      mode: 'skip',
      targets: [],
      explicitTests: [],
    });
    expect(codePlan.tests.app).toEqual({
      mode: 'skip',
      relatedTargets: [],
      explicitTests: [],
    });
    expect(codePlan.fullReasons).toEqual(['global dependency config changed: package.json']);
    expect(codePlan.typecheck).toEqual({
      aiRuntime: true,
      filePreviewWebview: true,
      mermaidWebview: true,
      app: true,
    });
    expect(codePlan.lint.mode).toBe('incremental');
    expect(codePlan.format.mode).toBe('incremental');
    expect(codePlan.specialized.uiBoundaries).toBe(true);
    expect(formatGithubStepSummary(codePlan)).toContain('- Tests: _skipped (--no-tests)_');
    expect(buildExecutionCommands(codePlan).test).toEqual([]);
  });

  it('caches only the selected local checks and preserves package typechecks', () => {
    const plan = planChangedChecks([], { full: true, noTests: true });
    const { cache } = parseCliArgs(['all', '--no-tests', '--cache']);
    const commands = buildExecutionCommands(plan, { cache });

    expect(
      commands.typecheck.map(({ args }) => (args[0] === '--filter' ? args[1] : args.at(-1))),
    ).toEqual([
      '@cherrystudio/ai-runtime',
      '@cherrystudio/file-preview-webview',
      '@cherrystudio/mermaid-webview',
      'cached:typecheck:app',
    ]);
    expect(
      commands.lint.filter(({ args }) => args.includes('vp')).map(({ args }) => args.at(-1)),
    ).toEqual(['cached:i18n:check']);
    expect(commands.test).toEqual([]);
  });

  it('parses CLI args including forwarded pnpm -- separator', () => {
    expect(
      parseCliArgs([
        '--',
        'plan',
        '--base=HEAD^1',
        '--head',
        'HEAD',
        '--no-tests',
        '--json',
        '--github-outputs',
      ]),
    ).toEqual({
      command: 'plan',
      base: 'HEAD^1',
      head: 'HEAD',
      full: false,
      cache: false,
      noTests: true,
      contractsOnly: false,
      json: true,
      dryRun: false,
      githubOutputs: true,
    });
  });
});

describe('ordinary PR contract checks', () => {
  const plan = (...paths: string[]) =>
    planChangedChecks(
      paths.map((file) => ({ path: file, exists: true })),
      { contractsOnly: true },
    );

  it('checks the native back gesture when a retained tab or its stack changes', () => {
    const suite =
      'src/frontend/appShell/navigationShell/MainTabsNavigator/__tests__/moduleStackOptions.test.tsx';
    for (const file of [
      'src/frontend/appShell/navigationShell/mainTabsRouter.ts',
      'src/frontend/appShell/navigationShell/MainTabsNavigator/ModuleStackProvider/index.tsx',
      'src/frontend/appShell/navigationShell/MainTabsNavigator/MainTabsNavigator.tsx',
      'src/frontend/appShell/navigationShell/MainTabsNavigator/MainTabsNavigator.ios.tsx',
      'src/app/(drawer)/(content)/(main)/(tabs)/(chat)/_layout.tsx',
      'src/app/(drawer)/(content)/(main)/(tabs)/agents/_layout.tsx',
      suite,
    ]) {
      expect(plan(file).tests.app.explicitTests).toContain(suite);
    }
  });

  it('plans and executes the same bounded suites on a mixed PR without traversing imports', () => {
    const workflow = readFileSync(path.join(REPO_ROOT, '.github/workflows/pr-ci.yml'), 'utf8');
    for (const command of ['plan', 'test']) {
      expect(workflow).toContain(
        `node scripts/changedChecks.ts ${command} --base HEAD^1 --head HEAD --contracts-only`,
      );
      expect(parseCliArgs([command, '--contracts-only']).contractsOnly).toBe(true);
    }
    const mixed = plan(
      'src/frontend/Screen.tsx',
      'scripts/oxlint/plugins/cherry-boundaries.cjs',
      'patches/expo-widgets@58.0.35.patch',
      'scripts/changedChecks.ts',
    );
    expect(mixed.outputs.run_test).toBe(true);
    expect(mixed.tests.aiRuntime.mode).toBe('skip');
    expect(mixed.tests.app.relatedTargets).toEqual([]);
    expect(mixed.tests.app.explicitTests).toEqual([
      'scripts/__tests__/architectureBoundaries.test.ts',
      'scripts/__tests__/changedChecks.test.ts',
      'scripts/__tests__/cherryUiPlugin.test.ts',
      'scripts/__tests__/nativePlatformPatches.test.ts',
      'scripts/__tests__/patchReapplication.test.ts',
      'scripts/oxlint/__tests__/cherryUiPlugin.test.ts',
    ]);
    expect(buildExecutionCommands(mixed).test.map((step) => step.args)).toEqual([
      ['exec', 'jest', '--runTestsByPath', ...mixed.tests.app.explicitTests],
    ]);
  });

  it('runs the chat inset and dismissal regressions on keyboard controller patch changes', () => {
    const tests = plan('patches/react-native-keyboard-controller@1.0.0.patch').tests.app
      .explicitTests;
    expect(tests).toEqual(
      expect.arrayContaining([
        'src/frontend/components/Message/list/__tests__/chatComposerInset.test.ts',
        'src/frontend/components/Message/list/__tests__/chatKeyboardAndroid.test.ts',
      ]),
    );
  });

  it('keeps dependency updates bounded and skips unrelated UI changes', () => {
    const deps = plan('pnpm-lock.yaml', 'pnpm-workspace.yaml', 'package.json');
    expect(deps.tests.app.mode).toBe('incremental');
    expect(deps.tests.app.explicitTests).toContain('scripts/__tests__/changedChecks.test.ts');
    expect(deps.tests.aiRuntime.mode).toBe('skip');
    expect(deps.typecheck.app).toBe(true);
    expect(plan('src/frontend/Screen.tsx', 'docs/features/README.md').outputs.run_test).toBe(false);
  });

  it.each([
    'src/frontend/features/aiUsage/components/AiUsageFilters/index.tsx',
    'src/frontend/components/ProviderPicker/ProviderPickerDrawer/index.tsx',
    'src/frontend/data/hooks/useDataApi.ts',
    'packages/ui/src/components/picker/index.tsx',
    'src/frontend/features/aiUsage/components/__tests__/AiUsageFilters.test.tsx',
    'src/frontend/data/hooks/__tests__/useDataApi.test.tsx',
    'packages/ui/src/components/picker/__tests__/picker-result.test.tsx',
  ])('requires the usage filter continuity checks for %s', (file) => {
    for (const exists of [true, false]) {
      const { app } = planChangedChecks([{ path: file, exists }], { contractsOnly: true }).tests;
      expect(app.explicitTests).toEqual(
        expect.arrayContaining([
          'src/frontend/features/aiUsage/components/__tests__/AiUsageFilters.test.tsx',
          'src/frontend/data/hooks/__tests__/useDataApi.test.tsx',
          'packages/ui/src/components/picker/__tests__/picker-result.test.tsx',
        ]),
      );
    }
  });

  it.each(['pnpm-lock.yaml', 'babel.config.js', 'metro.config.js'])(
    'checks Worklets module publication when %s changes',
    (file) => {
      expect(plan(file).tests.app.explicitTests).toContain(
        'scripts/__tests__/workletPublication.test.ts',
      );
    },
  );

  it('checks chat row measurements when the latest answer changes', () => {
    const footer = 'packages/ui/src/components/message-row/__tests__/footer.test.tsx';
    const list = 'src/frontend/components/Message/list/__tests__/MessageList.test.tsx';
    for (const file of [
      'packages/ui/src/components/transcript-list/index.tsx',
      'packages/ui/src/components/message-row/footer/index.tsx',
      'src/frontend/features/chat/components/ChatWorkspace/index.tsx',
      'src/frontend/features/chat/components/ChatWorkspace/context/ChatMessageRowContext/index.tsx',
      footer,
      list,
    ]) {
      expect(plan(file).tests.app.explicitTests).toEqual(expect.arrayContaining([footer, list]));
    }
  });

  it('selects contracts on direct edits, source changes and newly added or removed patches', () => {
    const runtime = 'src/backend/ai/agent/runtime/__tests__/runtimeContracts.test.ts';
    expect(plan(runtime).tests.app.explicitTests).toEqual([runtime]);
    expect(plan('src/backend/ai/agent/runtime/toolResults.ts').tests.app.explicitTests).toEqual([
      runtime,
    ]);
    for (const exists of [true, false]) {
      const patch = planChangedChecks([{ path: 'patches/unmapped@1.patch', exists }], {
        contractsOnly: true,
      });
      expect(patch.tests.app.explicitTests).toEqual([
        'scripts/__tests__/changedChecks.test.ts',
        'scripts/__tests__/patchReapplication.test.ts',
      ]);
    }
  });

  it('keeps Metro resolution checks in the ordinary PR test command', () => {
    const suites = [
      'scripts/__tests__/metroResolution.test.ts',
      'scripts/__tests__/metroPackageExports.test.ts',
    ];
    for (const file of ['metro.config.js', ...suites]) {
      const selection = plan(file);
      expect(selection.tests.app.explicitTests).toEqual(expect.arrayContaining(suites));
      const commands = buildExecutionCommands(selection).test;
      expect(commands.flatMap((step) => step.args)).toEqual(expect.arrayContaining(suites));
    }
  });

  it.each([
    'migrations/sqlite-drizzle/0000_initial.sql',
    'migrations/sqlite-drizzle/meta/_journal.json',
    'src/backend/data/db/migrations.ts',
    'src/backend/data/db/schemas/agent.ts',
  ])('compares the migrated database with the schema when editing or removing %s', (file) => {
    for (const exists of [true, false]) {
      const { app } = planChangedChecks([{ path: file, exists }], { contractsOnly: true }).tests;
      expect(app.explicitTests).toEqual([
        'src/backend/data/db/__tests__/schemaSqlEquivalence.test.ts',
      ]);
    }
  });

  it('checks focus when a retained input or its tests change', () => {
    const suite = 'packages/ui/src/components/input/__tests__/use-auto-focus.test.tsx';
    for (const file of [
      'packages/ui/src/components/input/use-auto-focus.ts',
      'packages/ui/src/components/input/control/index.tsx',
      suite,
    ]) {
      expect(plan(file).tests.app.explicitTests).toContain(suite);
    }
  });

  it('checks editor focus after changes to the input, provider sheet or its regression suite', () => {
    const suite =
      'src/frontend/components/ProviderConfiguration/__tests__/ProviderEditorFocus.test.tsx';
    for (const file of [
      'packages/ui/src/components/input/use-auto-focus.ts',
      'src/frontend/components/ProviderConfiguration/components/ProviderApiKeySheet/index.tsx',
      'src/frontend/components/ProviderConfiguration/components/ProviderValueSheet/index.tsx',
      suite,
    ]) {
      expect(plan(file).tests.app.explicitTests).toContain(suite);
    }
  });

  it('checks the list regressions once on a version change', () => {
    const { app } = planChangedChecks(
      [
        { path: 'patches/@legendapp__list@1.0.0.patch', exists: false },
        { path: 'patches/@legendapp__list@2.0.0.patch', exists: true },
      ],
      { contractsOnly: true },
    ).tests;
    expect(app.explicitTests).toEqual([
      'scripts/__tests__/changedChecks.test.ts',
      'scripts/__tests__/patchReapplication.test.ts',
      'src/frontend/components/Message/list/__tests__/legendListDragCancel.test.tsx',
      'src/frontend/components/Message/list/__tests__/legendListTailTotalSize.test.tsx',
    ]);
  });

  it('keeps the search loading contract on data, layout and list changes', () => {
    const suite = 'src/frontend/features/search/__tests__/AppSearchPanel.test.tsx';
    for (const file of [
      'packages/ui/src/components/search-panel/index.tsx',
      'src/frontend/features/search/AppSearchPanel/index.tsx',
      'src/frontend/appShell/search/useAppSearchResults.ts',
      suite,
    ]) {
      expect(plan(file).tests.app.explicitTests).toContain(suite);
    }
  });

  it.each([
    'modules/system-integration/android/src/main/AndroidManifest.xml',
    'modules/system-integration/android/src/main/java/expo/modules/systemintegration/BackgroundTaskActions.kt',
    'modules/system-integration/android/src/main/java/expo/modules/systemintegration/BackgroundExecution.kt',
    'src/backend/services/backgroundActivity/AndroidBackgroundActivityRuntime.ts',
    'patches/react-native-background-actions@4.1.0.patch',
  ])('checks Android background notifications locally and on PRs for %s', (file) => {
    const suite =
      'src/backend/services/backgroundActivity/__tests__/androidBackgroundNativePatch.test.ts';
    for (const contractsOnly of [false, true]) {
      for (const exists of [true, false]) {
        const { app } = planChangedChecks([{ path: file, exists }], { contractsOnly }).tests;
        expect(app.explicitTests).toContain(suite);
      }
    }
  });

  it('runs viewport motion checks when the workspace or its geometry changes', () => {
    const suite =
      'packages/ui/src/components/media-workspace/__tests__/use-workspace-viewport.test.tsx';
    for (const file of [
      'packages/ui/src/components/media-workspace/index.tsx',
      'packages/ui/src/components/media-workspace/use-workspace-viewport.ts',
      'packages/ui/src/layout/keyboard-movement/index.tsx',
      'src/app/_layout.tsx',
      'packages/ui/src/components/composer/utils/composer-dock-layout.ts',
      suite,
    ]) {
      expect(plan(file).tests.app.explicitTests).toContain(suite);
    }
  });

  it('skips unrelated native sources in the same Android module', () => {
    expect(
      plan(
        'modules/system-integration/android/src/main/java/expo/modules/systemintegration/Other.kt',
      ).outputs.run_test,
    ).toBe(false);
  });

  it.each([
    [
      'packages/ui/src/components/composer/components/composer-editor/index.tsx',
      [
        'packages/ui/src/components/composer/__tests__/composer-dock.test.tsx',
        'packages/ui/src/components/composer/__tests__/composer-editor.test.tsx',
        'packages/ui/src/components/composer/__tests__/composer-expansion.test.tsx',
        'packages/ui/src/components/composer/__tests__/composer-glass.ios.test.tsx',
        'packages/ui/src/components/composer/__tests__/composer.test.tsx',
        'packages/ui/src/layout/__tests__/keyboard-spacer.test.tsx',
        'scripts/__tests__/reactCompilerHotPaths.test.ts',
        'scripts/oxlint/__tests__/motionExemptions.test.ts',
        'src/frontend/components/Message/list/__tests__/MessageList.test.tsx',
        'src/frontend/components/Message/list/__tests__/chatComposerInset.test.ts',
      ],
    ],
    [
      'packages/ui/src/components/composer/components/composer/index.tsx',
      [
        'packages/ui/src/components/composer/__tests__/composer-dock.test.tsx',
        'packages/ui/src/components/composer/__tests__/composer-editor.test.tsx',
        'packages/ui/src/components/composer/__tests__/composer-expansion.test.tsx',
        'packages/ui/src/components/composer/__tests__/composer-glass.ios.test.tsx',
        'packages/ui/src/components/composer/__tests__/composer.test.tsx',
        'packages/ui/src/layout/__tests__/keyboard-spacer.test.tsx',
        'scripts/__tests__/reactCompilerHotPaths.test.ts',
        'src/frontend/components/Message/list/__tests__/MessageList.test.tsx',
        'src/frontend/components/Message/list/__tests__/chatComposerInset.test.ts',
      ],
    ],
    [
      'packages/ui/src/components/docked-panel/index.tsx',
      ['packages/ui/src/components/docked-panel/__tests__/docked-panel.test.tsx'],
    ],
    [
      'packages/ui/src/components/docked-panel/use-panel-clip.ts',
      [
        'packages/ui/src/components/docked-panel/__tests__/docked-panel.test.tsx',
        'scripts/oxlint/__tests__/motionExemptions.test.ts',
      ],
    ],
    [
      'packages/ui/src/components/disclosure/disclosure-content/index.tsx',
      ['scripts/oxlint/__tests__/motionExemptions.test.ts'],
    ],
    [
      'packages/ui/src/materials/glass-capability.ts',
      ['packages/ui/src/materials/__tests__/glass-capability.test.ts'],
    ],
    [
      'src/frontend/appShell/navigationShell/NavigationShellProvider/index.tsx',
      [
        'src/frontend/appShell/navigationShell/__tests__/FloatingNavDock.test.tsx',
        'src/frontend/appShell/navigationShell/__tests__/NavigationShellLayoutIsolation.test.tsx',
      ],
    ],
    [
      'src/frontend/appShell/navigationShell/state.ts',
      [
        'src/frontend/appShell/navigationShell/__tests__/FloatingNavDock.test.tsx',
        'src/frontend/appShell/navigationShell/__tests__/NavigationShellLayoutIsolation.test.tsx',
      ],
    ],
    ['app.json', ['scripts/__tests__/reactCompilerHotPaths.test.ts']],
    [
      'packages/ui/src/components/drawer/frame/index.tsx',
      [
        'packages/ui/src/components/drawer/__tests__/frame.test.tsx',
        'packages/ui/src/components/drawer/__tests__/panel.test.tsx',
        'src/frontend/appShell/sidebar/components/__tests__/SidebarFooter.test.tsx',
      ],
    ],
    [
      'src/frontend/appShell/sidebar/components/SidebarFooter/index.tsx',
      [
        'packages/ui/src/components/drawer/__tests__/frame.test.tsx',
        'packages/ui/src/components/drawer/__tests__/panel.test.tsx',
        'scripts/__tests__/reactCompilerHotPaths.test.ts',
        'src/frontend/appShell/sidebar/components/__tests__/SidebarFooter.test.tsx',
      ],
    ],
    [
      'src/frontend/features/drawings/index.tsx',
      [
        'scripts/__tests__/reactCompilerHotPaths.test.ts',
        'src/frontend/features/drawings/components/__tests__/PaintingBoardList.test.tsx',
      ],
    ],
    [
      'src/frontend/appShell/navigationShell/FloatingNavDock/index.tsx',
      [
        'scripts/__tests__/reactCompilerHotPaths.test.ts',
        'src/frontend/appShell/navigationShell/__tests__/FloatingNavDock.test.tsx',
        'src/frontend/appShell/navigationShell/__tests__/NavigationShellLayoutIsolation.test.tsx',
      ],
    ],
    [
      'src/frontend/data/providers/catalogChanges.ts',
      ['src/frontend/data/providers/__tests__/catalogChanges.test.ts'],
    ],
    [
      'src/frontend/data/DataApiProvider/index.tsx',
      ['src/frontend/data/__tests__/fileQueryInvalidation.test.tsx'],
    ],
    [
      'modules/liquid-material/android/src/main/java/expo/modules/liquidmaterial/LiquidGlassSurfaceView.kt',
      [
        'packages/ui/src/components/surface/surface-frame/__tests__/androidLiquidMaterialContract.test.ts',
      ],
    ],
    [
      'modules/liquid-material/android/src/main/java/expo/modules/liquidmaterial/LiquidMaterialShaders.kt',
      [
        'packages/ui/src/components/surface/surface-frame/__tests__/androidLiquidMaterialContract.test.ts',
      ],
    ],
    [
      'src/frontend/appShell/sidebar/components/SidebarRecents/index.tsx',
      [
        'scripts/__tests__/reactCompilerHotPaths.test.ts',
        'src/frontend/appShell/sidebar/__tests__/sidebarKeepAliveContract.test.ts',
      ],
    ],
    [
      'src/frontend/appShell/sidebar/components/SidebarDesktopSource/index.tsx',
      ['src/frontend/appShell/sidebar/__tests__/sidebarKeepAliveContract.test.ts'],
    ],
  ])('selects performance contracts on ordinary PRs for %s', (file, expectedTests) => {
    expect(plan(file).tests.app.explicitTests).toEqual(expectedTests);
  });

  it('auto-includes changed or added app Jest and ai-runtime Vitest suites under --contracts-only', () => {
    const appSuite = 'src/frontend/features/unregistered/__tests__/NewRegression.test.tsx';
    const aiSuite = 'packages/ai-runtime/src/provider/__tests__/endpoint.test.ts';
    const harness = 'src/frontend/components/Composer/components/__tests__/_sharedValueMock.ts';
    const deletedSuite = 'src/frontend/features/removed/__tests__/Old.test.tsx';

    const selection = planChangedChecks(
      [
        { path: appSuite, exists: true },
        { path: aiSuite, exists: true },
        { path: harness, exists: true },
        { path: deletedSuite, exists: false },
      ],
      { contractsOnly: true },
    );

    expect(selection.outputs.run_test).toBe(true);
    expect(selection.tests.app.explicitTests).toEqual([appSuite]);
    expect(selection.tests.aiRuntime.explicitTests).toEqual([aiSuite]);
    expect(buildExecutionCommands(selection).test.map(({ args }) => args)).toEqual([
      [
        '--filter',
        '@cherrystudio/ai-runtime',
        'exec',
        'vitest',
        'run',
        'src/provider/__tests__/endpoint.test.ts',
      ],
      ['exec', 'jest', '--runTestsByPath', appSuite],
    ]);
  });

  it('runs drawerNativePatch and ai-runtime patch contracts under --contracts-only', () => {
    const drawerPatch = plan('patches/react-native-drawer-layout@4.2.1.patch');
    expect(drawerPatch.tests.app.explicitTests).toContain(
      'src/frontend/appShell/sidebar/__tests__/drawerNativePatch.test.ts',
    );

    const openaiPatch = plan('patches/@ai-sdk__openai@3.0.137.patch');
    expect(openaiPatch.tests.aiRuntime.explicitTests).toEqual([
      'packages/ai-runtime/src/provider/__tests__/openaiImageUrlPatch.test.ts',
    ]);
    expect(buildExecutionCommands(openaiPatch).test).toContainEqual({
      label: 'Explicit @cherrystudio/ai-runtime Vitest (1 suite(s))',
      command: 'pnpm',
      args: [
        '--filter',
        '@cherrystudio/ai-runtime',
        'exec',
        'vitest',
        'run',
        'src/provider/__tests__/openaiImageUrlPatch.test.ts',
      ],
    });
  });

  it.each([
    [
      'src/frontend/features/chat/components/FileWorkspaceSheet/index.tsx',
      'src/frontend/features/chat/components/__tests__/FileWorkspaceSheet.test.tsx',
    ],
    [
      'scripts/oxlint/plugins/cherry-navigation.cjs',
      'scripts/oxlint/__tests__/cherryNavigationPlugin.test.ts',
    ],
    [
      'packages/ui/src/layout/route-transitions.ts',
      'packages/ui/src/layout/__tests__/stack-appearance.test.ts',
    ],
    [
      'src/frontend/appShell/navigationShell/index.ts',
      'src/frontend/appShell/navigationShell/__tests__/mainTabStackLayouts.test.tsx',
    ],
    [
      'src/frontend/appShell/navigationShell/MainTabsNavigator/index.ts',
      'src/frontend/appShell/navigationShell/__tests__/mainTabStackLayouts.test.tsx',
    ],
    [
      'src/frontend/features/chat/index.tsx',
      'src/frontend/features/chat/__tests__/ChatScreen.test.tsx',
    ],
    [
      'src/frontend/features/chat/remote/RemoteConversationBody/index.tsx',
      'src/frontend/features/chat/remote/__tests__/RemoteConversationBody.test.tsx',
    ],
    [
      'src/frontend/components/FileEntryPreview/hooks/useOpenFileEntry.ts',
      'src/frontend/components/FileEntryPreview/hooks/__tests__/useOpenFileEntry.test.tsx',
    ],
    [
      'src/frontend/components/FileFolderPicker/FileWorkspaceFolderSheet/index.tsx',
      'src/frontend/components/FileFolderPicker/__tests__/FileWorkspaceFolderSheet.test.tsx',
    ],
    [
      'src/frontend/features/chat/components/ChatWorkspace/index.tsx',
      'src/frontend/features/chat/components/ChatWorkspace/__tests__/ChatWorkspace.test.tsx',
    ],
    [
      'src/frontend/features/deviceConnections/index.tsx',
      'src/frontend/features/deviceConnections/__tests__/usePairingNavigation.test.tsx',
    ],
    [
      'packages/ui/src/layout/keyboard-form/index.tsx',
      'src/frontend/appShell/layout/__tests__/FormPage.test.tsx',
    ],
    [
      'packages/ui/src/components/bottom-sheet/index.tsx',
      'packages/ui/src/components/bottom-sheet/__tests__/bottom-sheet.test.tsx',
    ],
    [
      'packages/ui/src/components/media-workspace/index.tsx',
      'packages/ui/src/components/image-viewport/__tests__/image-coordinates.test.ts',
    ],
    [
      'src/frontend/components/MermaidDiagram/utils/mermaidRenderer.ts',
      'src/frontend/components/MermaidDiagram/__tests__/mermaidRenderer.test.ts',
    ],
    [
      'src/frontend/features/files/hooks/useDocumentPreviewPage.ts',
      'src/frontend/features/files/components/__tests__/FileDocumentViewer.test.tsx',
    ],
    ['packages/file-preview-webview/vite.config.ts', 'scripts/__tests__/webviewBuildCache.test.ts'],
    [
      'packages/ui/src/components/transcript-list/list-metrics.ts',
      'packages/ui/src/components/transcript-list/__tests__/list-metrics.test.ts',
    ],
    [
      'src/frontend/features/files/components/FileDocumentViewer/index.tsx',
      'src/frontend/features/files/components/__tests__/FileDocumentViewer.test.tsx',
    ],
    [
      'src/frontend/components/MermaidDiagram/utils/mermaidDocument.ts',
      'src/frontend/components/MermaidDiagram/__tests__/mermaidPage.test.ts',
    ],
    [
      'packages/mermaid-webview/src/protocol.ts',
      'src/frontend/components/MermaidDiagram/__tests__/mermaidPage.test.ts',
    ],
    [
      'packages/ui/src/layout/stack-appearance.ts',
      'packages/ui/src/layout/__tests__/stack-appearance.test.ts',
    ],
    [
      'packages/ui/src/layout/keyboard-geometry.ts',
      'packages/ui/src/layout/__tests__/keyboard-geometry.test.ts',
    ],
    [
      'packages/ui/src/components/image-viewport/zoomable-image/index.tsx',
      'packages/ui/src/components/image-viewport/__tests__/zoomable-image.test.tsx',
    ],
    [
      'src/frontend/features/paintings/hooks/usePaintingAnnotationDraft.ts',
      'src/frontend/features/paintings/hooks/__tests__/usePaintingAnnotationDraft.test.tsx',
    ],
    [
      'src/frontend/appShell/feedback/FeedbackHintProvider/index.tsx',
      'src/frontend/appShell/feedback/__tests__/FeedbackHintProvider.test.tsx',
    ],
    [
      'src/frontend/features/chat/components/DesktopTaskQuickBar/index.tsx',
      'src/frontend/features/chat/components/__tests__/DesktopTaskQuickBar.test.tsx',
    ],
    [
      'src/frontend/features/chat/components/ChatWorkspace/components/ChatArtifactsDrawer/index.tsx',
      'src/frontend/features/chat/components/ChatWorkspace/components/ChatArtifactsDrawer/__tests__/ChatArtifactsDrawer.test.tsx',
    ],
    [
      'src/frontend/features/chat/utils/sessionDesktopDispatches.ts',
      'src/frontend/features/chat/components/ChatWorkspace/components/ChatArtifactsDrawer/__tests__/chatArtifactsDrawerModel.test.ts',
    ],
    [
      'src/frontend/features/chat/utils/sessionDesktopDispatches.ts',
      'src/frontend/features/chat/components/__tests__/DesktopTaskQuickBar.test.tsx',
    ],
    [
      'src/frontend/features/chat/utils/sessionDesktopDispatches.ts',
      'src/frontend/features/chat/components/ChatWorkspace/components/ChatArtifactsDrawer/__tests__/ChatArtifactsDrawer.test.tsx',
    ],
    [
      'src/frontend/features/deviceConnections/pairingCancelDestination.ts',
      'src/frontend/features/deviceConnections/__tests__/usePairingNavigation.test.tsx',
    ],
    [
      'src/frontend/features/deviceConnections/pairingCancelDestination.ts',
      'src/frontend/features/deviceConnections/__tests__/useDesktopPairing.test.tsx',
    ],
    [
      'src/frontend/features/deviceConnections/useDesktopPairing.ts',
      'src/frontend/features/deviceConnections/__tests__/useDesktopPairing.test.tsx',
    ],
    [
      'src/frontend/features/paintings/utils/paintingAnnotations.ts',
      'src/frontend/features/paintings/utils/__tests__/paintingAnnotations.test.ts',
    ],
    [
      'src/frontend/features/paintings/utils/paintingAnnotations.ts',
      'src/frontend/features/paintings/hooks/__tests__/usePaintingAnnotationDraft.test.tsx',
    ],
    [
      'src/frontend/components/MermaidDiagram/utils/mermaidViewerHandoff.ts',
      'src/frontend/components/MermaidDiagram/__tests__/MermaidBlock.test.tsx',
    ],
    [
      'packages/file-preview-webview/src/protocol.ts',
      'src/frontend/appShell/filePreview/__tests__/filePreviewBridge.test.ts',
    ],
    [
      'packages/file-preview-webview/src/protocol.ts',
      'src/frontend/features/files/utils/__tests__/documentPreviewNavigation.test.ts',
    ],
    [
      'src/frontend/features/files/utils/documentPreviewNavigation.ts',
      'src/frontend/features/files/utils/__tests__/documentPreviewNavigation.test.ts',
    ],
    [
      'src/frontend/features/files/utils/htmlNavigation.ts',
      'src/frontend/features/files/utils/__tests__/htmlNavigation.test.ts',
    ],
    [
      'src/frontend/features/files/utils/htmlNavigation.ts',
      'src/frontend/features/files/utils/__tests__/documentPreviewNavigation.test.ts',
    ],
    [
      'packages/ui/src/components/transcript-list/scroll-anchor.ts',
      'packages/ui/src/components/transcript-list/__tests__/scroll-anchor.test.ts',
    ],
    [
      'packages/ui/src/components/transcript-list/scroll-anchor.ts',
      'src/frontend/components/Message/list/__tests__/MessageList.test.tsx',
    ],
    ['packages/file-preview-webview/package.json', 'scripts/__tests__/webviewBuildCache.test.ts'],
    ['packages/mermaid-webview/package.json', 'scripts/__tests__/webviewBuildCache.test.ts'],
    ['packages/file-preview-webview/tsconfig.json', 'scripts/__tests__/webviewBuildCache.test.ts'],
    ['packages/mermaid-webview/tsconfig.json', 'scripts/__tests__/webviewBuildCache.test.ts'],
    [
      'packages/file-preview-webview/src/PageBridge.ts',
      'scripts/__tests__/webviewBuildCache.test.ts',
    ],
    [
      'packages/file-preview-webview/src/protocol.ts',
      'scripts/__tests__/webviewBuildCache.test.ts',
    ],
    ['packages/mermaid-webview/src/protocol.ts', 'scripts/__tests__/webviewBuildCache.test.ts'],
    ['packages/file-preview-webview/src/page.css', 'scripts/__tests__/webviewBuildCache.test.ts'],
    ['packages/file-preview-webview/src/env.d.ts', 'scripts/__tests__/webviewBuildCache.test.ts'],
    ['oxlint.config.mts', 'scripts/oxlint/__tests__/cherryNavigationPlugin.test.ts'],
  ])('edits and removal of %s select %s', (file, suite) => {
    for (const exists of [true, false]) {
      const selection = planChangedChecks([{ path: file, exists }], { contractsOnly: true });
      expect(selection.tests.app.explicitTests).toContain(suite);
      expect(selection.outputs.run_test).toBe(true);
      const commands = buildExecutionCommands(selection, { rootDir: REPO_ROOT });
      expect(commands.test.map((step) => step.args)).toEqual([
        ['exec', 'jest', '--runTestsByPath', ...selection.tests.app.explicitTests],
      ]);
    }
    expect(plan(suite).tests.app.explicitTests).toContain(suite);
  });

  it('keeps each WebView protocol isolated from the other viewer', () => {
    expect(plan('packages/file-preview-webview/src/protocol.ts').tests.app.explicitTests).toEqual([
      'scripts/__tests__/webviewBuildCache.test.ts',
      'src/frontend/appShell/filePreview/__tests__/filePreviewBridge.test.ts',
      'src/frontend/features/files/utils/__tests__/documentPreviewNavigation.test.ts',
    ]);
    expect(
      plan('packages/mermaid-webview/src/protocol.ts').tests.app.explicitTests.some((suite) =>
        /\/filePreview\/|\/features\/files\//.test(suite),
      ),
    ).toBe(false);
  });

  it('triggers organization drift checks when a registered test or contract source is deleted', () => {
    const deletedTest = planChangedChecks(
      [{ path: 'scripts/__tests__/uniwindAssetRegistry.test.ts', exists: false }],
      { contractsOnly: true },
    );
    expect(deletedTest.specialized.organization).toBe(true);
    expect(deletedTest.outputs.run_node_lint).toBe(true);
  });

  it('leaves adjacent copy and documentation outside the rendering checks', () => {
    expect(
      plan(
        'packages/file-preview-webview/README.md',
        'packages/mermaid-webview/src/README.md',
        'packages/mcp-app-webview/package.json',
        'src/frontend/components/MermaidDiagram/README.md',
        'src/frontend/features/chat/README.md',
        'src/frontend/i18n/locales/zh-cn.json',
      ).outputs.run_test,
    ).toBe(false);
    expect(
      plan(
        'packages/mermaid-webview/src/__tests__/protocol.test.ts',
        'packages/file-preview-webview/src/PageBridge.test.ts',
      ).tests.app.explicitTests,
    ).not.toContain('scripts/__tests__/webviewBuildCache.test.ts');
  });

  it('rejects an absent required suite and contradictory switches', () => {
    expect(() =>
      planChangedChecks([{ path: 'scripts/changedChecks.ts', exists: true }], {
        rootDir: makeTempRepo(),
        contractsOnly: true,
      }),
    ).toThrow('Missing required contract suite');
    for (const flag of ['--no-tests', '--full']) {
      expect(() => parseCliArgs(['plan', '--contracts-only', flag])).toThrow('--contracts-only');
    }
  });
});

describe('collectChangedFiles', () => {
  it('collects committed, staged, unstaged, and untracked changes while ignoring .context', () => {
    const dir = makeTempRepo();
    execFileSync('git', ['checkout', '-q', '-b', 'feature/test'], { cwd: dir });
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    mkdirSync(path.join(dir, '.context'), { recursive: true });
    writeFileSync(path.join(dir, 'src/committed.ts'), 'export const a = 1;\n');
    execFileSync('git', ['add', 'src/committed.ts'], { cwd: dir });
    execFileSync('git', ['commit', '-q', '-m', 'add committed'], { cwd: dir });

    writeFileSync(path.join(dir, 'src/staged.ts'), 'export const b = 2;\n');
    execFileSync('git', ['add', 'src/staged.ts'], { cwd: dir });
    writeFileSync(path.join(dir, 'src/untracked.ts'), 'export const c = 3;\n');
    writeFileSync(path.join(dir, '.context/ignored.ts'), 'ignored\n');

    const local = collectChangedFiles({ rootDir: dir });
    expect(local.fallbackFull).toBe(false);
    expect(local.files).toEqual([
      { path: 'src/committed.ts', exists: true },
      { path: 'src/staged.ts', exists: true },
      { path: 'src/untracked.ts', exists: true },
    ]);

    const range = collectChangedFiles({ rootDir: dir, base: 'HEAD^1', head: 'HEAD' });
    expect(range.fallbackFull).toBe(false);
    expect(range.files).toEqual([{ path: 'src/committed.ts', exists: true }]);
  });

  it('falls back to full mode when git range refs cannot be resolved', () => {
    const dir = makeTempRepo();
    const result = collectChangedFiles({ rootDir: dir, base: 'HEAD^1', head: 'HEAD' });
    expect(result.fallbackFull).toBe(true);
    expect(result.fallbackReasons.length).toBeGreaterThan(0);
  });
});
