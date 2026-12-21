import { zipSync } from 'fflate';

import { sha256Hex } from '@/shared/utils/sha256';

import { inspectMiniAppBytes } from '../miniAppArchive';

const enc = new TextEncoder();

describe('miniAppArchive', () => {
  it('unpacks a Desktop .miniapp archive with a single wrapper folder and verifies icon sha256', async () => {
    const iconBytes = enc.encode(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="20" fill="#4f46e5"/></svg>',
    );
    const manifest = {
      id: 'com.example.six-hats',
      name: { en: 'Six Hats', 'zh-CN': '六顶思考帽' },
      description: 'Multi-perspective AI council',
      version: '1.0.0',
      entry: 'index.html',
      icon: { path: 'icon.svg', sha256: sha256Hex(iconBytes) },
      permissions: ['ai.chat', 'storage.*'],
    };

    const zipBytes = zipSync({
      'six-hats-council/manifest.json': enc.encode(JSON.stringify(manifest)),
      'six-hats-council/index.html': enc.encode('<html><body>Hello</body></html>'),
      'six-hats-council/app.js': enc.encode('window.ready = true;'),
      'six-hats-council/icon.svg': iconBytes,
    });

    const inspected = await inspectMiniAppBytes(zipBytes);
    expect(inspected.manifest.id).toBe('com.example.six-hats');
    expect(inspected.files.has('index.html')).toBe(true);
    expect(inspected.files.has('app.js')).toBe(true);
    expect(inspected.iconDataUrl).toContain('data:image/svg+xml;base64,');
  });

  it('rejects mismatched icon sha256 and unsafe traversal paths', async () => {
    const iconBytes = enc.encode('<svg></svg>');
    const badIconZip = zipSync({
      'manifest.json': enc.encode(
        JSON.stringify({
          id: 'com.example.badicon',
          name: 'Bad Icon',
          description: 'Invalid hash',
          version: '1.0.0',
          entry: 'index.html',
          icon: { path: 'icon.svg', sha256: '0'.repeat(64) },
        }),
      ),
      'index.html': enc.encode('<html></html>'),
      'icon.svg': iconBytes,
    });
    await expect(inspectMiniAppBytes(badIconZip)).rejects.toThrow(/SHA-256/i);

    const traversalZip = zipSync({
      'manifest.json': enc.encode(
        JSON.stringify({
          id: 'com.example.evil',
          name: 'Evil',
          description: 'Traversal test',
          version: '1.0.0',
          entry: 'index.html',
        }),
      ),
      'index.html': enc.encode('<html></html>'),
      '../escape.txt': enc.encode('oops'),
    });
    await expect(inspectMiniAppBytes(traversalZip)).rejects.toThrow(/unsafe/i);
  });

  it('rejects unsafe or non-static SVG icons even when sha256 matches', async () => {
    const unsafeSvg = enc.encode(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><script>alert(1)</script></svg>',
    );
    const unsafeZip = zipSync({
      'manifest.json': enc.encode(
        JSON.stringify({
          id: 'com.example.unsafesvg',
          name: 'Unsafe SVG',
          description: 'Has script tag',
          version: '1.0.0',
          entry: 'index.html',
          icon: { path: 'icon.svg', sha256: sha256Hex(unsafeSvg) },
        }),
      ),
      'index.html': enc.encode('<html></html>'),
      'icon.svg': unsafeSvg,
    });
    await expect(inspectMiniAppBytes(unsafeZip)).rejects.toThrow(/static SVG/i);

    const noXmlnsSvg = enc.encode(
      '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="10"/></svg>',
    );
    const noXmlnsZip = zipSync({
      'manifest.json': enc.encode(
        JSON.stringify({
          id: 'com.example.noxmlns',
          name: 'No Xmlns',
          description: 'Missing xmlns',
          version: '1.0.0',
          entry: 'index.html',
          icon: { path: 'icon.svg', sha256: sha256Hex(noXmlnsSvg) },
        }),
      ),
      'index.html': enc.encode('<html></html>'),
      'icon.svg': noXmlnsSvg,
    });
    await expect(inspectMiniAppBytes(noXmlnsZip)).rejects.toThrow(/static SVG/i);
  });
});
