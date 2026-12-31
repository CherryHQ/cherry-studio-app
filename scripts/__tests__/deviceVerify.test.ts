import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import {
  assertSafeDeviceTarget,
  buildAgentDeviceBatchCommand,
  buildCleanupPlan,
  buildMaestroCommand,
  checkFeatureMap,
  initEvidenceRun,
  inspectAgentDeviceBatchSafety,
  inspectMaestroFlowSafety,
  isVersionAtLeast,
  parseAdbReverseMappings,
  planAdbReverse,
  redactSecrets,
  renderEvidenceMarkdown,
  resolveMetroDevClientUrl,
  runCli,
} from '../deviceVerify';

jest.mock('node:child_process', () => ({ spawnSync: jest.fn() }));

describe('deviceVerify CLI helpers', () => {
  const tempDirs: string[] = [];

  function makeTempDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cherry-device-verify-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    jest.restoreAllMocks();
    jest.mocked(spawnSync).mockReset();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('compares semver strings accurately for agent-device minimum version checks', () => {
    expect(isVersionAtLeast('agent-device 0.21.27', '0.21.27')).toBe(true);
    expect(isVersionAtLeast('0.22.0', '0.21.27')).toBe(true);
    expect(isVersionAtLeast('1.0.0', '0.21.27')).toBe(true);
    expect(isVersionAtLeast('0.21.26', '0.21.27')).toBe(false);
    expect(isVersionAtLeast('unknown', '0.21.27')).toBe(false);
  });

  it('reports a slow Maestro version probe as a timeout', () => {
    jest.mocked(spawnSync).mockReturnValue({
      status: null,
      signal: 'SIGTERM',
      pid: 1,
      output: [],
      stdout: '',
      stderr: '',
      error: Object.assign(new Error('Timed out'), { code: 'ETIMEDOUT' }),
    });
    const output = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      expect(runCli(['doctor', '--platform', 'ios', '--json'])).toBe(0);
      expect(JSON.parse(output.mock.calls[0][0]).checks).toContainEqual(
        expect.objectContaining({ name: 'maestro', ok: false, detail: 'version check timed out' }),
      );
    } finally {
      output.mockRestore();
    }
  });

  it('redacts API keys, bearer tokens, and secret assignments before recording evidence', () => {
    const raw =
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload key=sk-1234567890abcdef apiKey=supersecretvalue';
    const redacted = redactSecrets(raw);
    expect(redacted).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(redacted).not.toContain('sk-1234567890abcdef');
    expect(redacted).not.toContain('supersecretvalue');
    expect(redacted).toContain('[REDACTED_TOKEN]');
    expect(redacted).toContain('[REDACTED_API_KEY]');
    expect(redacted).toContain('[REDACTED]');
  });

  it('requires explicit device and Metro dev-client URL when building Maestro commands', () => {
    expect(() =>
      buildMaestroCommand({
        flowPath: '.maestro/flows/onboarding-skip.yaml',
        platform: 'ios',
        deviceId: '',
        devClientUrl: 'exp+cherry://...',
      }),
    ).toThrow(/--device/);

    expect(() =>
      buildMaestroCommand({
        flowPath: '.maestro/flows/onboarding-skip.yaml',
        platform: 'android',
        deviceId: 'emulator-5554',
        devClientUrl: '',
      }),
    ).toThrow(/--dev-client-url/);

    const built = buildMaestroCommand({
      flowPath: '.maestro/flows/onboarding-skip.yaml',
      platform: 'ios',
      deviceId: 'UDID-123',
      devClientUrl: 'cherrystudio-dev://expo-development-client/?url=http://127.0.0.1:41000',
    });
    expect(built.appId).toBe('com.cherryai.cherrystudio-app.dev');
    expect(built.command).toBe('maestro');
    expect(built.args).toContain('UDID-123');
    expect(built.args).toContain('APP_ID=com.cherryai.cherrystudio-app.dev');
  });

  it('refuses destructive cleanup targeting resident test devices', () => {
    expect(() => assertSafeDeviceTarget('Cherry Test')).toThrow(/resident test device/);
    expect(() => assertSafeDeviceTarget('Cherry_Test')).toThrow(/resident test device/);
    expect(() => assertSafeDeviceTarget('Cherry Temp (ws-1)')).not.toThrow();

    const steps = buildCleanupPlan({
      platform: 'ios',
      workspace: 'rapid-gliding-ember',
      stateDir: '/tmp/state',
      deleteTempDevice: true,
    });
    expect(steps).toHaveLength(2);
    expect(steps[0].args).toContain('--session');
    expect(steps[0].args).toContain('rapid-gliding-ember');
    expect(steps[1].command).toBe('xcrun');
    expect(steps[1].args).toEqual(['simctl', 'delete', 'Cherry Temp (rapid-gliding-ember)']);
  });

  it('creates an inconclusive receipt and renders redacted Markdown summary', () => {
    const root = makeTempDir();
    const options = {
      rootDir: root,
      scenario: 'Onboarding Skip',
      platform: 'ios',
      baseline: 'first-run',
      workspace: 'ws-alpha',
      device: 'UDID-1',
      metroPort: 42000,
      runId: 'test-run',
    } as const;
    const run = initEvidenceRun(options);

    expect(fs.existsSync(run.receiptPath)).toBe(true);
    expect(fs.existsSync(run.markdownPath)).toBe(true);
    expect(run.receipt.status).toBe('inconclusive');
    expect(() => initEvidenceRun(options)).toThrow(/EEXIST/);

    const md = renderEvidenceMarkdown({
      ...run.receipt,
      status: 'pass',
      observed: ['Token Bearer secret-token-123456 never leaked'],
      durationsMs: { onboarding: 1240 },
    });
    expect(md).toContain('Status: **pass**');
    expect(md).toContain('[REDACTED_TOKEN]');
    expect(md).not.toContain('secret-token-123456');
    expect(md).toContain('onboarding=1240ms');
  });

  const success = { status: 0, signal: null, pid: 1, output: [], stdout: 'ok', stderr: '' };

  function setupEvidence() {
    const root = makeTempDir();
    const run = initEvidenceRun({
      rootDir: root,
      scenario: 'Onboarding',
      platform: 'unknown',
      baseline: 'first-run',
      workspace: 'ws-alpha',
      device: null,
      metroPort: null,
    });
    const env: NodeJS.ProcessEnv = { NODE_ENV: 'test', CONDUCTOR_WORKSPACE_NAME: 'ws-alpha' };
    const output = jest.spyOn(console, 'log').mockImplementation(() => {});
    const readReceipt = () => JSON.parse(fs.readFileSync(run.receiptPath, 'utf8'));
    const readSummary = () => fs.readFileSync(run.markdownPath, 'utf8');
    function execute(
      flow: string,
      options: { flags?: string[]; evidence?: string[]; device?: string } = {},
    ) {
      const file = path.join(root, flow);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '');
      return runCli(
        [
          'run',
          '--flow',
          file,
          '--platform',
          'android',
          '--device',
          options.device ?? 'emulator-5554',
          '--dev-client-url',
          'exp+cherry-studio://?__expo_url=http%3A%2F%2F127.0.0.1%3A42000',
          ...(options.evidence ?? ['--evidence-dir', run.dir]),
          ...(options.flags ?? []),
        ],
        env,
      );
    }
    return { root, run, execute, output, readReceipt, readSummary };
  }

  it('validates the receipt before launch and records the actual target on a pass', () => {
    const { root, execute, readReceipt } = setupEvidence();
    expect(() => execute('onboarding.yaml', { evidence: [`--evidence-dir=${root}`] })).toThrow(
      /receipt.json/,
    );
    expect(spawnSync).not.toHaveBeenCalled();

    jest.mocked(spawnSync).mockReturnValue(success);
    expect(execute('onboarding.yaml')).toBe(0);
    expect(readReceipt()).toMatchObject({
      status: 'pass',
      platform: 'android',
      device: 'emulator-5554',
      appId: 'com.cherryai.cherrystudio_app.dev',
      metroPort: 42000,
    });
    expect(() => execute('onboarding.yaml', { device: 'emulator-5556' })).toThrow(/identity/);
    expect(spawnSync).toHaveBeenCalledTimes(1);
  });

  it('stops malformed dry runs and missing evidence paths before writing or launching', () => {
    const { run, execute, readReceipt } = setupEvidence();
    const before = fs.readdirSync(run.dir);
    expect(() => execute('chat.yaml', { flags: ['--dry-run=true'] })).toThrow(/dry-run/);
    expect(() => execute('chat.yaml', { flags: ['--dry-run', 'true'] })).toThrow(/positional/);
    expect(() => execute('chat.yaml', { flags: ['--dryrun'] })).toThrow(/dryrun/);
    expect(() => execute('chat.yaml', { evidence: ['--evidence-dir'] })).toThrow(/evidence-dir/);
    expect(() => execute('chat.yaml', { evidence: ['--evidence-dir='] })).toThrow(/evidence-dir/);
    expect(() => execute('chat.yaml', { evidence: ['--dir', run.dir] })).toThrow(/evidence-dir/);
    expect(() => runCli(['evidence', 'summary', '--dir', run.dir, '--dry-run'])).toThrow(/dry-run/);
    expect(fs.readdirSync(run.dir)).toEqual(before);
    expect(readReceipt()).toEqual(run.receipt);
    expect(spawnSync).not.toHaveBeenCalled();
  });

  it('retains same-named flows and their retry logs, resolving only the retried flow', () => {
    const { run, execute, output, readReceipt, readSummary } = setupEvidence();
    jest
      .mocked(spawnSync)
      .mockReturnValueOnce({ ...success, status: 1, stderr: 'failed sk-1234567890abcdef' })
      .mockReturnValue(success);

    expect(execute('onboarding.yaml')).toBe(1);
    expect(execute('other/onboarding.yaml', { flags: ['--json'] })).toBe(0);
    expect(JSON.parse(output.mock.calls.at(-1)?.[0])).toMatchObject({
      status: 'pass',
      evidenceStatus: 'fail',
    });
    expect(readReceipt().status).toBe('fail');
    expect(readSummary()).toContain('Status: **fail**');

    expect(execute('onboarding.yaml')).toBe(0);
    const receipt = readReceipt();
    expect(receipt.status).toBe('pass');
    expect(receipt.attempts).toMatchObject([
      { status: 'fail', durationMs: expect.any(Number) },
      { status: 'pass', durationMs: expect.any(Number) },
      { status: 'pass', durationMs: expect.any(Number) },
    ]);
    const [first, second, retry] = receipt.attempts;
    expect(first.flow).not.toBe(second.flow);
    expect(first.flow).toBe(retry.flow);
    expect(new Set([first.log, second.log, retry.log]).size).toBe(3);
    expect(fs.readFileSync(path.join(run.dir, first.log), 'utf8')).toContain(
      'failed [REDACTED_API_KEY]',
    );
    expect(fs.readFileSync(path.join(run.dir, retry.log), 'utf8').trim()).toBe('ok');
    const summary = readSummary();
    expect(summary).toContain('Status: **pass**');
    expect(summary).toContain(first.log);
    expect(summary).toContain(retry.log);
    expect(summary).toContain('fail');
  });

  it('keeps a blocked flow inconclusive when another flow passes and preserves dry runs', () => {
    const { run, execute, readReceipt, readSummary } = setupEvidence();
    jest
      .mocked(spawnSync)
      .mockReturnValueOnce({
        ...success,
        status: null,
        error: Object.assign(new Error('missing'), { code: 'ENOENT' }),
      })
      .mockReturnValue(success);
    expect(execute('onboarding.yaml')).toBe(1);
    expect(execute('appearance.yaml')).toBe(0);
    const before = readReceipt();
    expect(before.status).toBe('inconclusive');
    expect(readSummary()).toContain('maestro CLI not found');
    const files = fs.readdirSync(run.dir);
    expect(execute('onboarding.yaml', { flags: ['--dry-run'] })).toBe(0);
    expect(fs.readdirSync(run.dir)).toEqual(files);
    expect(readReceipt()).toEqual(before);
    expect(spawnSync).toHaveBeenCalledTimes(2);
  });

  it('withdraws a previous pass before launch and refuses to overwrite an unfinished attempt', () => {
    const { execute, readReceipt, readSummary } = setupEvidence();
    jest
      .mocked(spawnSync)
      .mockReturnValueOnce(success)
      .mockImplementationOnce(() => {
        throw new Error('interrupted');
      });
    expect(execute('chat.yaml')).toBe(0);
    expect(() => execute('chat.yaml')).toThrow('interrupted');
    expect(readReceipt()).toMatchObject({
      status: 'inconclusive',
      attempts: [{ status: 'pass' }, { status: 'inconclusive', durationMs: null }],
    });
    expect(readSummary()).toContain('Status: **inconclusive**');
    expect(() => execute('chat.yaml')).toThrow(/unfinished/);
    expect(spawnSync).toHaveBeenCalledTimes(2);
  });

  it('reports a terminated process as inconclusive and keeps other flow failures visible', () => {
    const { execute, readReceipt } = setupEvidence();
    jest
      .mocked(spawnSync)
      .mockReturnValueOnce({ ...success, status: 1 })
      .mockReturnValueOnce({ ...success, status: null, signal: 'SIGTERM' });
    expect(execute('onboarding.yaml')).toBe(1);
    expect(execute('appearance.yaml')).toBe(1);
    expect(readReceipt()).toMatchObject({
      status: 'fail',
      attempts: [
        { status: 'fail' },
        { status: 'inconclusive', blocker: expect.stringContaining('SIGTERM') },
      ],
    });
  });

  it('renders legacy receipts without attributing their results to a new flow', () => {
    const { run, execute, readSummary } = setupEvidence();
    const legacy = { ...run.receipt, attempts: undefined, status: 'fail', artifacts: ['old.log'] };
    fs.writeFileSync(run.receiptPath, JSON.stringify(legacy));
    expect(runCli(['evidence', 'summary', '--dir', run.dir])).toBe(0);
    expect(readSummary()).toContain('Status: **fail**');
    expect(readSummary()).toContain('old.log');
    expect(() => execute('chat.yaml')).toThrow(/evidence init/);
    expect(spawnSync).not.toHaveBeenCalled();
  });

  it('refuses other workspaces and stops before deleting when close fails', () => {
    const env: NodeJS.ProcessEnv = { NODE_ENV: 'test', CONDUCTOR_WORKSPACE_NAME: 'ws-alpha' };
    const args = ['cleanup', '--platform', 'ios', '--delete-temp-device'];
    expect(() => runCli([...args, '--workspace', 'ws-beta'], env)).toThrow(/current workspace/);
    expect(spawnSync).not.toHaveBeenCalled();

    jest.mocked(spawnSync).mockReturnValue({
      status: 1,
      signal: null,
      pid: 1,
      output: [],
      stdout: '',
      stderr: 'Session close failed',
    });
    expect(runCli(args, env)).toBe(1);
    expect(spawnSync).toHaveBeenCalledTimes(1);
    expect(spawnSync).toHaveBeenCalledWith('agent-device', expect.any(Array), { encoding: 'utf8' });
  });

  it('checks finite selector suffixes in feature pages and Maestro flows', () => {
    const root = makeTempDir();
    const source = path.join(root, 'src/frontend');
    const docs = path.join(root, 'docs/features');
    const flows = path.join(root, '.maestro/flows');
    for (const dir of [source, docs, flows]) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(source, 'Controls.tsx'),
      [
        '<View testID={`theme-preview-${theme}`} />',
        '<View testID="theme-preview-section-item" />',
        '<View testID={`wide-rail-tab-${dest}`} />',
        '<View testID={`more-module-card-${id}`} />',
      ].join('\n'),
    );
    fs.writeFileSync(
      path.join(source, 'Editor.tsx'),
      [
        'export function Editor({ testID }) { return <>',
        '  <Input onChangeText={edit} testID={`${testID}-input`} />',
        '  <Button onPress={save} testID={`${testID}-save`} />',
        '</>; }',
      ].join('\n'),
    );
    fs.writeFileSync(
      path.join(source, 'Page.tsx'),
      [
        '<><Section.Item testID="open" onPress={show} />',
        '  <Section.Item testID="display" onPress={undefined} />',
        '  <SearchRow testID="query" onChangeText={setQuery} />',
        '  <FormPage.TextArea testID="prompt" onChangeText={edit} />',
        '  <FormPage.TextArea testID="preview" />',
        '  <SearchRow testID="readonly" onChangeText={undefined} />',
        '  <Editor testID="url" /><Other testID="name" /></>',
      ].join('\n'),
    );
    fs.writeFileSync(path.join(docs, 'README.md'), '[Controls](./controls.md)');
    fs.writeFileSync(
      path.join(docs, 'controls.md'),
      [
        '## User Entry',
        '`testID:theme-preview-dark` `testID:theme-preview-section-item`',
        '`testID:wide-rail-tab-chat` `testID:more-module-card-files`',
        '`testID:wide-rail-tab-unknown` `testID:more-module-card-chat`',
        '`tap testID:open` `fill testID:url-input` `tap testID:url-save`',
        '`fill testID:query` `fill testID:readonly`',
        '`fill testID:prompt` `fill testID:preview`',
        '`fill testID:open` `fill testID:url-save` `tap testID:url-input` `tap testID:display`',
        '`fill testID:name-input` `tap testID:url-missing`',
        '## Verification Driver',
        '## Observable Acceptance',
        '## Known Pitfalls',
      ].join('\n'),
    );
    fs.writeFileSync(
      path.join(flows, 'theme.yaml'),
      '- tapOn:\n    id: theme-preview-light\n- tapOn:\n    id: theme-preview-dakr\n',
    );

    const { issues } = checkFeatureMap(root);
    expect(issues).toMatchObject([
      { kind: 'missing-testid', detail: expect.stringContaining('wide-rail-tab-unknown') },
      { kind: 'missing-testid', detail: expect.stringContaining('more-module-card-chat') },
      { kind: 'unsupported-action', detail: expect.stringContaining('readonly') },
      { kind: 'unsupported-action', detail: expect.stringContaining('preview') },
      { kind: 'unsupported-action', detail: expect.stringContaining('open') },
      { kind: 'unsupported-action', detail: expect.stringContaining('url-save') },
      { kind: 'unsupported-action', detail: expect.stringContaining('url-input') },
      { kind: 'unsupported-action', detail: expect.stringContaining('display') },
      { kind: 'missing-testid', detail: expect.stringContaining('name-input') },
      { kind: 'missing-testid', detail: expect.stringContaining('url-missing') },
      { kind: 'missing-maestro-testid', detail: expect.stringContaining('theme-preview-dakr') },
    ]);
  });

  it('validates feature map pages, testIDs, Maestro flow paths, and index links', () => {
    const root = makeTempDir();
    fs.mkdirSync(path.join(root, 'src', 'frontend', 'features', 'chat'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'src', 'frontend', 'features', 'chat', 'ChatScreen.tsx'),
      'export const a = <View testID="chat-send-button" />; export const b = <View testID={`row-${id}`} />; export const c = <View headerTestID="account-menu-profile" testID={ok ? \'chat-stop\' : \'chat-send\'} />;',
      'utf8',
    );
    fs.mkdirSync(path.join(root, '.maestro', 'flows'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.maestro', 'flows', 'chat.yaml'),
      'appId: test\n---\n- tapOn:\n    id: chat-send-button\n',
      'utf8',
    );
    fs.mkdirSync(path.join(root, 'docs', 'features'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'docs', 'features', 'README.md'),
      '# Feature Map\n- [Chat](./chat.md)\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(root, 'docs', 'features', 'chat.md'),
      [
        '# Chat',
        '## User Entry',
        '- Tap `testID:chat-send-button`, `testID:row-42`, `testID:chat-stop`, or `testID:account-menu-profile`',
        '## Verification Driver',
        '- `.maestro/flows/chat.yaml`',
        '## Observable Acceptance',
        '- Reply streams cleanly.',
        '## Known Pitfalls',
        '- Keyboard overlap.',
      ].join('\n'),
      'utf8',
    );

    const passing = checkFeatureMap(root);
    expect(passing.issues).toEqual([]);
    expect(passing.checkedPages).toBe(1);
    expect(passing.checkedTestIds).toBe(4);
    expect(passing.checkedFlows).toBe(1);
    expect(passing.checkedMaestroIds).toBe(1);

    // Introduce drift: stale testID, missing flow, stale Maestro selector, missing section, unindexed file.
    fs.writeFileSync(
      path.join(root, '.maestro', 'flows', 'drifted.yaml'),
      'appId: test\n---\n- tapOn:\n    id: retired-button-id\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(root, 'docs', 'features', 'broken.md'),
      '# Broken\n## User Entry\n- `testID:does-not-exist`\n- `.maestro/flows/missing.yaml`\n',
      'utf8',
    );
    const failing = checkFeatureMap(root);
    expect(failing.issues.map((i) => i.kind)).toEqual(
      expect.arrayContaining([
        'unindexed-page',
        'missing-section',
        'missing-testid',
        'missing-flow',
        'missing-maestro-testid',
      ]),
    );
  });

  it('preserves existing state by default across YAML/batch flows and requires --allow-clear-data on disposable simulators', () => {
    const root = makeTempDir();

    // YAML AST scanner catches clearState, launchApp.clearState, missing subflows, and globs.
    const subflow = path.join(root, '_reset.yaml');
    const parentFlow = path.join(root, 'parent.yaml');
    const launchClearFlow = path.join(root, 'launch-clear.yaml');
    const missingSubflow = path.join(root, 'missing-subflow.yaml');
    const safeFlow = path.join(root, 'safe.yaml');
    fs.writeFileSync(subflow, 'appId: test\n---\n- clearState\n');
    fs.writeFileSync(parentFlow, 'appId: test\n---\n- runFlow: _reset.yaml\n');
    fs.writeFileSync(launchClearFlow, 'appId: test\n---\n- launchApp:\n    clearState: true\n');
    fs.writeFileSync(missingSubflow, 'appId: test\n---\n- runFlow: _missing.yaml\n');
    fs.writeFileSync(safeFlow, 'appId: test\n---\n- tapOn:\n    id: chat-composer\n');

    expect(inspectMaestroFlowSafety(parentFlow)).toMatchObject({
      safe: false,
      violations: [{ file: subflow, command: 'clearState' }],
    });
    expect(inspectMaestroFlowSafety(launchClearFlow)).toMatchObject({
      safe: false,
      violations: [{ file: launchClearFlow, command: 'launchApp.clearState' }],
    });
    expect(inspectMaestroFlowSafety(missingSubflow)).toMatchObject({
      safe: false,
      violations: [{ command: 'missing-subflow' }],
    });
    expect(inspectMaestroFlowSafety(safeFlow).safe).toBe(true);

    // Even when --target-kind is omitted, destructive flows are refused unless --allow-clear-data is passed.
    const env: NodeJS.ProcessEnv = { NODE_ENV: 'test', CONDUCTOR_WORKSPACE_NAME: 'ws-phys' };
    expect(() =>
      runCli(
        [
          'run',
          '--flow',
          launchClearFlow,
          '--platform',
          'android',
          '--device',
          'emulator-5554',
          '--dev-client-url',
          'exp+cherry-studio://?__expo_url=http%3A%2F%2F127.0.0.1%3A42000',
        ],
        env,
      ),
    ).toThrow(/Refusing destructive maestro flow/);

    // --allow-clear-data works on a disposable simulator but is refused on physical devices and resident simulators.
    expect(() =>
      runCli(
        [
          'run',
          '--flow',
          parentFlow,
          '--platform',
          'android',
          '--target-kind',
          'physical',
          '--allow-clear-data',
          '--device',
          'ANDROID-TEST-1',
          '--dev-client-url',
          'exp+cherry-studio://?__expo_url=http%3A%2F%2F127.0.0.1%3A42000',
        ],
        env,
      ),
    ).toThrow(/physical device/);

    expect(() =>
      runCli(
        [
          'run',
          '--flow',
          parentFlow,
          '--platform',
          'ios',
          '--allow-clear-data',
          '--device',
          'Cherry Test',
          '--dev-client-url',
          'exp+cherry-studio://?__expo_url=http%3A%2F%2F127.0.0.1%3A42000',
        ],
        env,
      ),
    ).toThrow(/resident test device/);

    // Physical iOS refuses Maestro.
    expect(() =>
      runCli(
        [
          'run',
          '--flow',
          safeFlow,
          '--platform',
          'ios',
          '--target-kind',
          'physical',
          '--device',
          'IOS-TEST-1',
          '--dev-client-url',
          'exp+cherry-studio://?__expo_url=http%3A%2F%2F192.168.1.5%3A42000',
        ],
        env,
      ),
    ).toThrow(/does not officially support local iOS physical devices/);

    // agent-device batch scanner normalizes case and catches close.shutdown.
    const badBatch = path.join(root, 'bad-batch.json');
    const closeShutdownBatch = path.join(root, 'close-shutdown.json');
    const safeBatch = path.join(root, 'safe-batch.json');
    fs.writeFileSync(badBatch, JSON.stringify([{ command: 'REINSTALL', input: {} }]));
    fs.writeFileSync(
      closeShutdownBatch,
      JSON.stringify([{ command: 'close', input: { shutdown: true } }]),
    );
    fs.writeFileSync(
      safeBatch,
      JSON.stringify([{ command: 'snapshot', input: { interactiveOnly: true } }]),
    );
    expect(inspectAgentDeviceBatchSafety(badBatch).safe).toBe(false);
    expect(inspectAgentDeviceBatchSafety(closeShutdownBatch)).toMatchObject({
      safe: false,
      violations: [{ command: 'close.shutdown' }],
    });
    expect(inspectAgentDeviceBatchSafety(safeBatch).safe).toBe(true);

    // Rejects conflicting --dev-client-url and --metro-port.
    expect(() =>
      runCli(
        [
          'run',
          '--flow',
          safeFlow,
          '--platform',
          'ios',
          '--device',
          'UDID-1',
          '--dev-client-url',
          'exp+cherry-studio://?__expo_url=http%3A%2F%2F127.0.0.1%3A42000',
          '--metro-port',
          '42000',
        ],
        env,
      ),
    ).toThrow(/not both/);

    const output = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      expect(
        runCli(
          [
            'run',
            '--engine',
            'agent-device',
            '--flow',
            safeBatch,
            '--platform',
            'ios',
            '--target-kind',
            'physical',
            '--device',
            'IOS-TEST-1',
            '--dry-run',
            '--json',
          ],
          env,
        ),
      ).toBe(0);
      expect(JSON.parse(output.mock.calls.at(-1)?.[0])).toMatchObject({
        dryRun: true,
        engine: 'agent-device',
        targetKind: 'physical',
        command: 'agent-device',
      });
    } finally {
      output.mockRestore();
    }
  });

  it('validates .maestro/batches/*.json selectors in checkFeatureMap', () => {
    const root = makeTempDir();
    fs.mkdirSync(path.join(root, 'src', 'frontend'), { recursive: true });
    fs.mkdirSync(path.join(root, 'docs', 'features'), { recursive: true });
    fs.mkdirSync(path.join(root, '.maestro', 'batches'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'src', 'frontend', 'Chat.tsx'),
      'export function Composer({ testID }) { return <Field testID={`${testID}-input`} />; }\nexport const view = <Composer testID="chat-composer" />;',
    );
    fs.writeFileSync(path.join(root, 'docs', 'features', 'README.md'), '[Chat](./chat.md)');
    fs.writeFileSync(
      path.join(root, 'docs', 'features', 'chat.md'),
      [
        '## User Entry',
        '`testID:chat-composer-input`',
        '## Verification Driver',
        '`.maestro/batches/warm.json`',
        '## Observable Acceptance',
        '## Known Pitfalls',
      ].join('\n'),
    );
    fs.writeFileSync(
      path.join(root, '.maestro', 'batches', 'warm.json'),
      JSON.stringify([
        { command: 'wait', input: { selector: 'id="chat-composer-input"' } },
        { command: 'press', input: { target: { selector: 'id="stale-batch-control"' } } },
      ]),
    );
    const result = checkFeatureMap(root);
    expect(result.issues).toMatchObject([
      {
        kind: 'missing-maestro-testid',
        file: path.join('.maestro', 'batches', 'warm.json'),
        detail: expect.stringContaining('stale-batch-control'),
      },
    ]);
  });

  it('scopes physical cleanup and Android adb-reverse with --no-rebind and no remove-all', () => {
    expect(() =>
      buildCleanupPlan({
        platform: 'ios',
        workspace: 'ws-phys',
        stateDir: '/tmp/state',
        deleteTempDevice: true,
        targetKind: 'physical',
      }),
    ).toThrow(/physical device/);

    const physicalSteps = buildCleanupPlan({
      platform: 'android',
      workspace: 'ws-phys',
      stateDir: '/tmp/state',
      deleteTempDevice: false,
      targetKind: 'physical',
      deviceId: 'PIXEL-1',
      reversePort: 43210,
    });
    expect(physicalSteps).toHaveLength(2);
    expect(physicalSteps[0].args).not.toContain('--shutdown');
    expect(physicalSteps[1].command).toBe('adb');
    expect(physicalSteps[1].args).toEqual(['-s', 'PIXEL-1', 'reverse', '--remove', 'tcp:43210']);

    expect(parseAdbReverseMappings('UsbFfs tcp:43210 tcp:43210\n').get(43210)).toBe('tcp:43210');
    expect(planAdbReverse({ deviceId: 'PIXEL-1', port: 43210 })).toMatchObject({
      action: 'create',
      args: ['-s', 'PIXEL-1', 'reverse', '--no-rebind', 'tcp:43210', 'tcp:43210'],
    });
    expect(
      planAdbReverse({
        deviceId: 'PIXEL-1',
        port: 43210,
        existingOutput: 'UsbFfs tcp:43210 tcp:43210\n',
      }).action,
    ).toBe('reuse');
    expect(() =>
      planAdbReverse({
        deviceId: 'PIXEL-1',
        port: 43210,
        existingOutput: 'UsbFfs tcp:43210 tcp:9999\n',
      }),
    ).toThrow(/Refusing to overwrite/);
  });

  it('resolves Metro dev-client URLs via Expo SDK /_expo/open, decodes URI root, and requires root header', () => {
    const root = path.join(makeTempDir(), 'work tree');
    fs.mkdirSync(root, { recursive: true });
    jest
      .mocked(spawnSync)
      .mockReturnValueOnce({
        ...success,
        stdout: `HTTP/1.1 200 OK\r\nX-React-Native-Project-Root: ${encodeURI(root)}\r\n\r\npackager-status:running`,
      })
      .mockReturnValueOnce({
        ...success,
        stdout: JSON.stringify({
          url: 'exp+cherry-studio://?__expo_url=http%3A%2F%2F192.168.1.10%3A43210',
          appId: 'com.cherryai.cherrystudio_app.dev',
        }),
      })
      .mockReturnValueOnce({ ...success, stdout: '200' });

    const resolved = resolveMetroDevClientUrl({
      metroPort: 43210,
      platform: 'android',
      rootDir: root,
      hostOverride: '127.0.0.1',
      prewarm: true,
    });
    expect(resolved.appId).toBe('com.cherryai.cherrystudio_app.dev');
    expect(resolved.devClientUrl).toContain('127.0.0.1%3A43210');
    expect(resolved.devClientUrl).toContain('__expo_disable_onboarding=1');
    expect(resolved.prewarmMs).toEqual(expect.any(Number));

    // Rejects a Metro server missing X-React-Native-Project-Root.
    jest.mocked(spawnSync).mockReturnValueOnce({
      ...success,
      stdout: 'HTTP/1.1 200 OK\r\n\r\npackager-status:running',
    });
    expect(() =>
      resolveMetroDevClientUrl({ metroPort: 43210, platform: 'ios', rootDir: root }),
    ).toThrow(/X-React-Native-Project-Root/);
  });

  it('skips Maestro probe in agent-device doctor mode and checks exact fingerprint filenames under --strict', () => {
    const root = makeTempDir();
    const cacheDir = path.join(root, '.local', 'dev-clients');
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(path.join(cacheDir, 'ios-abc123.tar.gz'), '');

    jest.mocked(spawnSync).mockReturnValue({ ...success, stdout: '0.21.36' });
    const output = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const env: NodeJS.ProcessEnv = {
        NODE_ENV: 'test',
        CONDUCTOR_ROOT_PATH: root,
        CONDUCTOR_PORT: '43210',
      };
      expect(
        runCli(
          [
            'doctor',
            '--platform',
            'ios',
            '--engine',
            'agent-device',
            '--fingerprint',
            'abc123',
            '--strict',
            '--json',
          ],
          env,
        ),
      ).toBe(0);
      const report = JSON.parse(output.mock.calls.at(-1)?.[0]);
      expect(report.ok).toBe(true);
      expect(report.checks.some((c: { name: string }) => c.name === 'maestro')).toBe(false);

      // Substring-only fingerprint collision fails under exact filename matching.
      expect(
        runCli(
          [
            'doctor',
            '--platform',
            'ios',
            '--engine',
            'agent-device',
            '--fingerprint',
            'abc',
            '--strict',
            '--json',
          ],
          env,
        ),
      ).toBe(1);
    } finally {
      output.mockRestore();
    }

    const batchCmd = buildAgentDeviceBatchCommand({
      stepsFilePath: '/tmp/steps.json',
      platform: 'ios',
      deviceId: 'UDID-9',
      workspace: 'ws-1',
      stateDir: '/tmp/state',
    });
    expect(batchCmd.command).toBe('agent-device');
    expect(batchCmd.args).toEqual(
      expect.arrayContaining(['batch', '--steps-file', '/tmp/steps.json', '--udid', 'UDID-9']),
    );
  });
});
