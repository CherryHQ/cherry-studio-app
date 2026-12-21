import { zipSync } from 'fflate';

import { sha256Hex } from '@/shared/utils/sha256';

import { inspectMiniAppBytes } from '../miniAppArchive';

const enc = new TextEncoder();

describe('miniAppArchive', () => {
  it('unpacks a Desktop .miniapp archive with a single wrapper folder and verifies icon sha256', async () => {
    const iconBytes = enc.encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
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
});
