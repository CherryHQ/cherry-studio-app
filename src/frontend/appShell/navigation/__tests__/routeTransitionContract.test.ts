import fs from 'node:fs';
import path from 'node:path';

const repoRoot = path.resolve(__dirname, '../../../../..');
const appDir = path.join(repoRoot, 'src/app');

function walkFiles(dir: string, predicate: (filePath: string) => boolean, out: string[] = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue;
      walkFiles(fullPath, predicate, out);
    } else if (predicate(fullPath)) {
      out.push(fullPath);
    }
  }
  return out;
}

describe('route transition repository contract', () => {
  it('ensures every _layout.tsx rendering <Stack uses useStackAppearance from @cherrystudio/ui/layout', () => {
    const layouts = walkFiles(appDir, (file) => path.basename(file) === '_layout.tsx');
    expect(layouts.length).toBeGreaterThanOrEqual(20);

    for (const layoutPath of layouts) {
      const source = fs.readFileSync(layoutPath, 'utf8');
      if (!source.includes('<Stack')) continue;
      expect(source).toContain('useStackAppearance');
      expect(source).toContain("'@cherrystudio/ui/layout'");
      expect(source).not.toMatch(/screenOptions=\{\{\s*headerShown:/);
      expect(source).not.toContain('fullScreenGestureEnabled');
    }
  });

  it('registers every callback route with appearance.instant in its owning _layout.tsx', () => {
    const callbacks = walkFiles(appDir, (file) => {
      const rel = path.relative(appDir, file).replaceAll(path.sep, '/');
      return /callback/i.test(rel) && rel.endsWith('.tsx');
    });
    expect(callbacks.length).toBeGreaterThanOrEqual(6);

    for (const callbackPath of callbacks) {
      const rel = path.relative(appDir, callbackPath).replaceAll(path.sep, '/');
      let dir = path.dirname(callbackPath);
      let registered = false;

      while (dir.startsWith(appDir)) {
        const layoutPath = path.join(dir, '_layout.tsx');
        if (fs.existsSync(layoutPath)) {
          const routeName = path
            .relative(dir, callbackPath)
            .replaceAll(path.sep, '/')
            .replace(/\.tsx$/, '');
          const source = fs.readFileSync(layoutPath, 'utf8');
          const escaped = routeName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const pattern = new RegExp(`name="${escaped}"[^>]*options=\\{appearance\\.instant\\}`);
          if (pattern.test(source)) {
            registered = true;
            break;
          }
        }
        if (dir === appDir) break;
        dir = path.dirname(dir);
      }

      if (!registered) {
        throw new Error(
          `Callback route "${rel}" must be registered with options={appearance.instant}.`,
        );
      }
    }
  });

  it('registers every pure <Redirect> route with appearance.instant in its owning _layout.tsx', () => {
    const expectedInstantRoutes: readonly (readonly [string, string])[] = [
      ['src/app/onboarding/_layout.tsx', 'provider-sync'],
      ['src/app/onboarding/_layout.tsx', 'subscription'],
      ['src/app/onboarding/_layout.tsx', 'device-connections/index'],
      ['src/app/onboarding/_layout.tsx', 'device-connections/pair'],
      ['src/app/onboarding/_layout.tsx', 'device-connections/scan'],
      ['src/app/(drawer)/(content)/(main)/_layout.tsx', 'paintings/[paintingId]'],
      ['src/app/(drawer)/(content)/(main)/_layout.tsx', 'paintings/[paintingId]/conversation'],
    ];

    for (const [layoutRel, routeName] of expectedInstantRoutes) {
      const source = fs.readFileSync(path.join(repoRoot, layoutRel), 'utf8');
      const escaped = routeName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = new RegExp(`name="${escaped}"[^>]*options=\\{appearance\\.instant\\}`);
      expect(pattern.test(source)).toBe(true);
    }
  });
});
