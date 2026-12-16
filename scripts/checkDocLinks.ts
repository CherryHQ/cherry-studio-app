import * as fs from 'fs';
import * as path from 'path';

import { AGENTS_SKILLS_DIR, listSkillNames } from './skillsCommon';

const ROOT = path.resolve(__dirname, '..');
const SCAN_ROOTS = ['docs', 'src', 'packages', 'scripts', 'migrations'];
const SKIPPED_DIRECTORIES = new Set(['node_modules', '.git', 'build', 'coverage', 'dist', 'out']);

// Public skills are versioned project guidance; ignored personal skills are not scanned.
const MARKDOWN_LINK_RE = /!?\[[^\]]*\]\(([^)]+)\)/g;
// Project guides also name concrete app files as repository-relative code spans.
const APP_SOURCE_RE =
  /`(src\/(?:app|backend|bootstrap|frontend|shared)\/[\w./+()[\]-]+\.[cm]?[jt]sx?)`/gu;

// Preserve this optional upstream reference verbatim. This Expo app uses upgrading-expo instead;
// required dependencies are declared in .agents/skills/README.md and are never exempted.
const OPTIONAL_UPSTREAM_LINKS = [
  {
    file: '.agents/skills/react-native-best-practices/references/native-platform-setup.md',
    target: '../../upgrading-react-native/references/upgrading-react-native.md',
  },
];

interface BrokenLink {
  file: string;
  line: number;
  link: string;
  resolvedPath: string;
}

function findMarkdownFiles(directory: string): string[] {
  const files: string[] = [];

  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORIES.has(entry.name)) {
        files.push(...findMarkdownFiles(fullPath));
      }
      continue;
    }

    if (entry.isFile() && entry.name.endsWith('.md')) {
      files.push(fullPath);
    }
  }

  return files;
}

function parseRelativeTarget(rawLink: string): string | null {
  const trimmed = rawLink.trim();
  const target = trimmed.startsWith('<')
    ? trimmed.slice(1, trimmed.indexOf('>'))
    : trimmed.split(/\s+/u, 1)[0];

  if (
    !target ||
    target.startsWith('#') ||
    target.startsWith('/') ||
    target.startsWith('//') ||
    /^[a-z][a-z\d+.-]*:/iu.test(target)
  ) {
    return null;
  }

  const pathOnly = target.split(/[?#]/u, 1)[0];
  if (!pathOnly) {
    return null;
  }

  try {
    return decodeURIComponent(pathOnly);
  } catch {
    return pathOnly;
  }
}

function checkFile(filePath: string): BrokenLink[] {
  const brokenLinks: BrokenLink[] = [];
  const relativeFile = path.relative(ROOT, filePath);
  const checkAppSources =
    relativeFile.startsWith(`docs${path.sep}`) || path.dirname(filePath) === ROOT;
  const lines = fs.readFileSync(filePath, 'utf8').split('\n');

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (checkAppSources) {
      for (const [, source] of line.matchAll(APP_SOURCE_RE)) {
        if (!fs.statSync(path.join(ROOT, source), { throwIfNoEntry: false })?.isFile()) {
          brokenLinks.push({
            file: relativeFile,
            line: index + 1,
            link: source,
            resolvedPath: source,
          });
        }
      }
    }
    MARKDOWN_LINK_RE.lastIndex = 0;

    let match = MARKDOWN_LINK_RE.exec(line);
    while (match !== null) {
      const rawLink = match[1];
      const relativeTarget = parseRelativeTarget(rawLink);
      if (relativeTarget) {
        const resolvedPath = path.resolve(path.dirname(filePath), relativeTarget);
        const isOptionalUpstreamLink = OPTIONAL_UPSTREAM_LINKS.some(
          (entry) => entry.file === relativeFile && entry.target === relativeTarget,
        );
        if (!fs.existsSync(resolvedPath) && !isOptionalUpstreamLink) {
          brokenLinks.push({
            file: relativeFile,
            line: index + 1,
            link: rawLink,
            resolvedPath: path.relative(ROOT, resolvedPath),
          });
        }
      }

      match = MARKDOWN_LINK_RE.exec(line);
    }
  }

  return brokenLinks;
}

function collectMarkdownFiles(): string[] {
  const files = SCAN_ROOTS.flatMap((directory) => {
    const absolutePath = path.join(ROOT, directory);
    return fs.existsSync(absolutePath) ? findMarkdownFiles(absolutePath) : [];
  });

  const skillsReadme = path.join(AGENTS_SKILLS_DIR, 'README.md');
  if (fs.existsSync(skillsReadme)) {
    files.push(skillsReadme);
  }

  for (const skillName of listSkillNames()) {
    const skillDirectory = path.join(AGENTS_SKILLS_DIR, skillName);
    if (fs.existsSync(skillDirectory)) {
      files.push(...findMarkdownFiles(skillDirectory));
    }
  }

  for (const entry of fs.readdirSync(ROOT, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.md')) {
      files.push(path.join(ROOT, entry.name));
    }
  }

  return [...new Set(files)].sort();
}

function main() {
  const files = collectMarkdownFiles();
  const brokenLinks = files.flatMap(checkFile);

  if (brokenLinks.length === 0) {
    console.log(`Documentation link check passed (${files.length} Markdown files).`);
    return;
  }

  console.error(`Documentation link check failed (${brokenLinks.length} broken links):`);
  for (const brokenLink of brokenLinks) {
    console.error(`\n${brokenLink.file}:${brokenLink.line}`);
    console.error(`  Link: ${brokenLink.link}`);
    console.error(`  Resolved to: ${brokenLink.resolvedPath}`);
  }
  process.exitCode = 1;
}

main();
