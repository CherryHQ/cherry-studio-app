import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import services from '../../../src/frontend/appShell/observability/reportingServices.json';

const androidDirectory = join(__dirname, '../android/src/main');
const kotlinDirectory = join(androidDirectory, 'java/expo/modules/crashreporting');
const android = readFileSync(join(kotlinDirectory, 'CrashReportingModule.kt'), 'utf8');
const androidLaunch = readFileSync(join(kotlinDirectory, 'CrashReportingPackage.kt'), 'utf8');
const androidEvent = readFileSync(join(kotlinDirectory, 'crashEvent.kt'), 'utf8');
const ios = readFileSync(join(__dirname, '../ios/CrashReportingModule.swift'), 'utf8');

// The app-owned native gate cannot be enabled by JS in a non-production binary.
describe('production binary reporting gates', () => {
  test('Sentry configuration from JS remains constrained by the installed binary', () => {
    expect(ios).toContain('canCapture = isCrashReportingAllowed && isProduction && !dsn.isEmpty');
    expect(android).toContain('applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE == 0');
    expect(android).toContain(`metadata?.getBoolean("${services.sentry.nativeFlag}") == true`);
  });

  test('only classifies consented Android ANRs and keeps exit descriptions out of the event', () => {
    expect(android).toMatch(
      /if \(active && granted && event\.timestamp\.time >= captureStartedAt\) \{\s*sanitizeCrashEvent\(event, context\)/,
    );
    const lookup = androidEvent
      .split('private fun anrKind(')[1]
      ?.split('internal fun sanitizeCrashEvent')[0];
    expect(lookup).toContain('Looper.myLooper() == Looper.getMainLooper()');
    expect(lookup).toContain('getHistoricalProcessExitReasons(context.packageName, 0, 0)');
    expect(lookup).toContain(
      'singleOrNull { it.timestamp == timestamp && it.reason == ApplicationExitInfo.REASON_ANR }',
    );
    expect(lookup).not.toMatch(/\b(?:Log|Sentry|event)\./);
    const branches = lookup
      ?.split('return when {')[1]
      ?.trim()
      .split('\n')
      .filter((line) => line.includes('->'));
    expect(branches).toContainEqual(expect.stringContaining('else -> null'));
    for (const line of branches ?? []) expect(line).toMatch(/-> (?:"anr_[a-z_]+"|null)$/);
    expect(androidEvent).toContain('it.type == "ApplicationNotResponding"');
    expect(androidEvent).toContain(
      'anrKind(context, event.timestamp.time)?.let { event.setTag("error.kind", it) }',
    );
  });
});

describe('native crash reporting startup', () => {
  test('keeps consent-gated Sentry initialization in the synchronous launch hooks', () => {
    expect(androidLaunch).toMatch(
      /override fun onCreate\(application: Application\) \{\s*(?:\/\/[^\n]*\n\s*)?runCatching \{[^{}]*CrashReportingState\.configure\(/,
    );
    expect(androidLaunch + android).not.toMatch(
      /\b(?:Thread|Executors|Handler|CoroutineScope)\b|\blaunch\s*\{/,
    );
    expect(android).toContain('if (granted && canCapture) start()');
    expect(android).toMatch(/private fun start\(\) \{[^{}]*SentryAndroid\.init\(context\)/);
    expect(android).toContain('options.isEnableNdk = true');

    expect(ios).toMatch(
      /willFinishLaunchingWithOptions[^{}]*\{[^{}]*try\? CrashReportingState\.shared\.configure\(/,
    );
    expect(ios).not.toMatch(
      /\b(?:DispatchQueue|OperationQueue|Thread)\b|\bTask\s*(?:\{|\.detached)/,
    );
    expect(ios).toMatch(/if isGranted && canCapture \{\s*start\(\)/);
    expect(ios).toMatch(/private func start\(\) \{[^{}]*SentrySDK\.start/);
  });

  test('shares one launch metadata lookup and removes unused Android Sentry providers', () => {
    expect(androidLaunch.match(/\.getApplicationInfo\(/g)).toHaveLength(1);
    expect(androidLaunch).toContain('applicationInfo = applicationInfo');
    expect(android).toContain(
      'configureOwner(context, dsn, isProduction, version, applicationInfo)',
    );
    expect(android).toContain(
      'startupApplicationInfo ?: context.packageManager.getApplicationInfo',
    );

    const manifest = readFileSync(join(androidDirectory, 'AndroidManifest.xml'), 'utf8');
    expect(manifest).toContain('xmlns:tools="http://schemas.android.com/tools"');
    expect(manifest).toContain('android:name="io.sentry.auto-init" android:value="false"');
    for (const provider of ['SentryInitProvider', 'SentryPerformanceProvider']) {
      const entry = manifest.match(
        new RegExp(`<provider[^>]*io\\.sentry\\.android\\.core\\.${provider}"[^>]*/>`),
      )?.[0];
      expect(entry).toContain(`android:authorities="${'${applicationId}'}.${provider}"`);
      expect(entry).toContain('tools:node="remove"');
    }
  });

  test('prepares the iOS consent directory only on writes', () => {
    expect(ios).toMatch(
      /private var consentFile: URL \{\s*FileManager\.default\.urls\(for: \.applicationSupportDirectory, in: \.userDomainMask\)\[0\]\s*\.appendingPathComponent\("cherry-crash-reporting", isDirectory: true\)\s*\.appendingPathComponent\("consent"\)\s*\}/,
    );
    expect(ios).toMatch(
      /if !version\.isEmpty && !FileManager\.default\.fileExists\(atPath: file\.path\) \{\s*try cleanCaches\(\)\s*try persistConsent\(version\)\s*\}/,
    );
    expect(ios).toContain('String(contentsOf: file, encoding: .utf8)');
    expect(ios).toContain('try persistConsent(consentVersion)');
    expect(ios).toContain('try persistConsent("disabled")');
    expect(ios).toMatch(
      /private func persistConsent\(_ value: String\) throws \{[^{}]*createDirectory\([^{}]*isExcludedFromBackup = true[^{}]*setResourceValues\(values\)[^{}]*value\.write\(to: file, atomically: true, encoding: \.utf8\)/,
    );
  });
});
