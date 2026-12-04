import { copyFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface GradleProfileTask {
  path: string;
  durationMs: number;
  result: string;
}

export interface GradleProfileSummary {
  reportFile: string | null;
  summaryMetrics: Record<string, number>;
  totalIndividualTaskMs: number;
  executedTasks: number;
  cachedTasks: number;
  upToDateTasks: number;
  skippedTasks: number;
  slowTasksOver60s: number;
  topTasks: GradleProfileTask[];
  topModules: GradleProfileTask[];
}

const DURATION_PART_RE =
  /^(?:(\d+)h)?\s*(?:(\d+)m(?!s))?\s*(?:(\d+(?:\.\d+)?)s)?\s*(?:(\d+(?:\.\d+)?)ms)?$/i;

/**
 * Parses Gradle HTML profile duration strings including sub-second, multi-minute (`1m12.34s`),
 * and multi-hour (`1h2m3.45s`) formats. Unlike `@expo/build-tools`, durations >= 60s are preserved.
 */
export function parseGradleDurationMs(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const match = DURATION_PART_RE.exec(trimmed);
  if (!match || (!match[1] && !match[2] && !match[3] && !match[4])) {
    return 0;
  }
  const hours = match[1] ? Number.parseInt(match[1], 10) : 0;
  const minutes = match[2] ? Number.parseInt(match[2], 10) : 0;
  const seconds = match[3] ? Number.parseFloat(match[3]) : 0;
  const millis = match[4] ? Number.parseFloat(match[4]) : 0;
  return Math.round(((hours * 60 + minutes) * 60 + seconds) * 1000 + millis);
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSeconds = ms / 1000;
  if (totalSeconds < 60) return `${totalSeconds.toFixed(1)}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const remainingSeconds = totalSeconds - minutes * 60;
  return `${minutes}m${remainingSeconds.toFixed(1).padStart(4, '0')}s`;
}

function stripHtmlTags(cellHtml: string): string {
  return cellHtml
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .trim();
}

function extractSectionTableRows(html: string, headingText: string): string[][] {
  const headingPattern = new RegExp(`<h2[^>]*>\\s*${headingText}\\s*</h2>`, 'i');
  const headingMatch = headingPattern.exec(html);
  if (!headingMatch) return [];

  const sectionStart = headingMatch.index + headingMatch[0].length;
  const tableStart = html.indexOf('<table', sectionStart);
  if (tableStart === -1) return [];
  const tableEnd = html.indexOf('</table>', tableStart);
  if (tableEnd === -1) return [];

  const tableHtml = html.slice(tableStart, tableEnd);
  const rows: string[][] = [];
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  const cellRe = /<td\b[^>]*>([\s\S]*?)<\/td>/gi;

  for (const rowMatch of tableHtml.matchAll(rowRe)) {
    const rowContent = rowMatch[1] ?? '';
    const cells: string[] = [];
    for (const cellMatch of rowContent.matchAll(cellRe)) {
      cells.push(stripHtmlTags(cellMatch[1] ?? ''));
    }
    if (cells.length > 0) {
      rows.push(cells);
    }
  }
  return rows;
}

export function parseGradleProfileHtml(
  html: string,
  {
    reportFile = null,
    topLimit = 15,
  }: {
    reportFile?: string | null;
    topLimit?: number;
  } = {},
): GradleProfileSummary {
  const summaryRows = extractSectionTableRows(html, 'Summary');
  const summaryMetrics: Record<string, number> = {};
  for (const row of summaryRows) {
    if (row.length < 2) continue;
    const label = row[0]!;
    const durationMs = parseGradleDurationMs(row[1]!);
    if (label && durationMs > 0) {
      summaryMetrics[label] = durationMs;
    }
  }

  const taskRows = extractSectionTableRows(html, 'Task Execution');
  const individualTasks: GradleProfileTask[] = [];
  const moduleTotals: GradleProfileTask[] = [];
  let executedTasks = 0;
  let cachedTasks = 0;
  let upToDateTasks = 0;
  let skippedTasks = 0;

  for (const row of taskRows) {
    if (row.length < 2) continue;
    const taskPath = row[0]!;
    if (!taskPath || !taskPath.startsWith(':')) continue;
    const durationMs = parseGradleDurationMs(row[1]!);
    const rawResult = (row[2] ?? '').trim();
    const normalizedResult = rawResult.toLowerCase();

    if (normalizedResult === '(total)' || normalizedResult === 'total') {
      moduleTotals.push({ path: taskPath, durationMs, result: 'total' });
      continue;
    }

    const result = normalizedResult || 'executed';
    if (result === 'from-cache') cachedTasks++;
    else if (result === 'up-to-date') upToDateTasks++;
    else if (result === 'skipped' || result === 'no-source') skippedTasks++;
    else executedTasks++;

    individualTasks.push({ path: taskPath, durationMs, result });
  }

  const totalIndividualTaskMs = individualTasks.reduce((sum, task) => sum + task.durationMs, 0);
  const slowTasksOver60s = individualTasks.filter((task) => task.durationMs >= 60_000).length;
  const topTasks = [...individualTasks]
    .sort((a, b) => b.durationMs - a.durationMs)
    .slice(0, topLimit);
  const topModules = [...moduleTotals]
    .sort((a, b) => b.durationMs - a.durationMs)
    .slice(0, topLimit);

  return {
    reportFile,
    summaryMetrics,
    totalIndividualTaskMs,
    executedTasks,
    cachedTasks,
    upToDateTasks,
    skippedTasks,
    slowTasksOver60s,
    topTasks,
    topModules,
  };
}

export function findLatestGradleProfileHtml(androidDir: string): string | null {
  const profileDir = join(androidDir, 'build', 'reports', 'profile');
  if (!existsSync(profileDir) || !statSync(profileDir).isDirectory()) {
    return null;
  }
  const files = readdirSync(profileDir)
    .filter((name) => name.startsWith('profile-') && name.endsWith('.html'))
    .map((name) => {
      const fullPath = join(profileDir, name);
      return { fullPath, name, mtimeMs: statSync(fullPath).mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
  return files[0]?.fullPath ?? null;
}

export function preserveAndParseGradleProfile({
  androidDir,
  destinationHtmlPath,
  topLimit = 15,
}: {
  androidDir: string;
  destinationHtmlPath: string;
  topLimit?: number;
}): GradleProfileSummary | null {
  const sourceHtml = findLatestGradleProfileHtml(androidDir);
  if (!sourceHtml) return null;
  copyFileSync(sourceHtml, destinationHtmlPath);
  const html = readFileSync(sourceHtml, 'utf8');
  return parseGradleProfileHtml(html, { reportFile: 'gradle-profile.html', topLimit });
}

export function formatGradleProfileMarkdown(
  targetId: string,
  summary: GradleProfileSummary,
): string {
  const lines: string[] = [
    `#### Gradle Task Profile (\`${targetId}\`)`,
    '',
    `- Executed: \`${summary.executedTasks}\`, \`FROM-CACHE\`: \`${summary.cachedTasks}\`, \`UP-TO-DATE\`: \`${summary.upToDateTasks}\`, skipped: \`${summary.skippedTasks}\`, tasks >= 60s: \`${summary.slowTasksOver60s}\``,
    `- Sum of individual task durations: \`${formatDuration(summary.totalIndividualTaskMs)}\``,
  ];
  const totalBuildMs = summary.summaryMetrics['Total Build Time'];
  if (totalBuildMs !== undefined) {
    lines.push(`- Gradle reported wall time: \`${formatDuration(totalBuildMs)}\``);
  }
  if (summary.topTasks.length > 0) {
    lines.push('', '| Task | Duration | Outcome |', '| --- | ---: | --- |');
    for (const task of summary.topTasks) {
      lines.push(`| \`${task.path}\` | ${formatDuration(task.durationMs)} | ${task.result} |`);
    }
  }
  return `${lines.join('\n')}\n`;
}
