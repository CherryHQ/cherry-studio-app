import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  formatDuration,
  formatGradleProfileMarkdown,
  parseGradleDurationMs,
  parseGradleProfileHtml,
  preserveAndParseGradleProfile,
} from '../release/gradleProfile';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cherry-gradle-profile-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('gradleProfile', () => {
  it('parses sub-second, multi-minute, and multi-hour Gradle durations without dropping >= 60s tasks', () => {
    expect(parseGradleDurationMs('0.045s')).toBe(45);
    expect(parseGradleDurationMs('32.0s')).toBe(32_000);
    expect(parseGradleDurationMs('1m12.34s')).toBe(72_340);
    expect(parseGradleDurationMs('2m57.5s')).toBe(177_500);
    expect(parseGradleDurationMs('1h2m3.45s')).toBe(3_723_450);
    expect(parseGradleDurationMs('250ms')).toBe(250);
    expect(parseGradleDurationMs('')).toBe(0);
    expect(parseGradleDurationMs('invalid')).toBe(0);

    expect(formatDuration(450)).toBe('450ms');
    expect(formatDuration(12_340)).toBe('12.3s');
    expect(formatDuration(177_500)).toBe('2m57.5s');
  });

  it('extracts summary metrics, tasks >= 60s, and FROM-CACHE counts from raw Gradle HTML', () => {
    const html = `
      <html><body>
      <h2>Summary</h2>
      <table>
        <tr><td>Total Build Time</td><td class="numeric">9m48.12s</td></tr>
        <tr><td>Task Execution</td><td class="numeric">9m12.00s</td></tr>
      </table>
      <h2>Task Execution</h2>
      <table>
        <thead><tr><th>Task</th><th>Duration</th><th>Result</th></tr></thead>
        <tbody>
          <tr><td>:app</td><td class="numeric">6m15.00s</td><td>(total)</td></tr>
          <tr><td>:app:uploadSentryNativeSymbolsForRelease</td><td class="numeric">2m57.00s</td><td></td></tr>
          <tr><td>:app:minifyReleaseWithR8</td><td class="numeric">1m42.50s</td><td></td></tr>
          <tr><td>:app:createBundleReleaseJsAndAssets</td><td class="numeric">1m05.20s</td><td></td></tr>
          <tr><td>:expo-modules-core</td><td class="numeric">29.60s</td><td>(total)</td></tr>
          <tr><td>:expo-modules-core:compileReleaseKotlin</td><td class="numeric">12.60s</td><td>FROM-CACHE</td></tr>
          <tr><td>:app:compileReleaseJavaWithJavac</td><td class="numeric">0.20s</td><td>UP-TO-DATE</td></tr>
          <tr><td>:app:lintVitalAnalyzeRelease</td><td class="numeric">0.01s</td><td>SKIPPED</td></tr>
        </tbody>
      </table>
      </body></html>
    `;

    const summary = parseGradleProfileHtml(html, { reportFile: 'gradle-profile.html' });
    expect(summary.summaryMetrics['Total Build Time']).toBe(588_120);
    expect(summary.executedTasks).toBe(3);
    expect(summary.cachedTasks).toBe(1);
    expect(summary.upToDateTasks).toBe(1);
    expect(summary.skippedTasks).toBe(1);
    expect(summary.slowTasksOver60s).toBe(3);
    expect(summary.topTasks.slice(0, 3).map((t) => t.path)).toEqual([
      ':app:uploadSentryNativeSymbolsForRelease',
      ':app:minifyReleaseWithR8',
      ':app:createBundleReleaseJsAndAssets',
    ]);
    expect(summary.topModules.map((m) => m.path)).toEqual([':app', ':expo-modules-core']);

    const md = formatGradleProfileMarkdown('android-google-play', summary);
    expect(md).toContain('`:app:uploadSentryNativeSymbolsForRelease` | 2m57.0s');
    expect(md).toContain('`FROM-CACHE`: `1`');
    expect(md).toContain('tasks >= 60s: `3`');
  });

  it('copies the latest profile-*.html report out of android build reports and parses it', () => {
    const root = makeTempDir();
    const profileDir = join(root, 'android', 'build', 'reports', 'profile');
    mkdirSync(profileDir, { recursive: true });
    writeFileSync(
      join(profileDir, 'profile-2026-12-03-10-00-00.html'),
      '<h2>Task Execution</h2><table><tr><td>:old:task</td><td>5.0s</td><td></td></tr></table>',
    );
    const latestHtml =
      '<h2>Task Execution</h2><table><tr><td>:app:minifyReleaseWithR8</td><td>1m10.0s</td><td></td></tr></table>';
    writeFileSync(join(profileDir, 'profile-2026-12-03-20-24-14.html'), latestHtml);

    const dest = join(root, 'archived-profile.html');
    const summary = preserveAndParseGradleProfile({
      androidDir: join(root, 'android'),
      destinationHtmlPath: dest,
    });
    expect(existsSync(dest)).toBe(true);
    expect(readFileSync(dest, 'utf8')).toBe(latestHtml);
    expect(summary?.topTasks[0]).toEqual({
      path: ':app:minifyReleaseWithR8',
      durationMs: 70_000,
      result: 'executed',
    });
  });
});
